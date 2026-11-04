import { Prisma } from '../../../generated/prisma-client/client.js';
import type { InventoryService } from '../../inventory/stock/inventory.service.js';
import type { ProductDeleteRow } from './product-audit.js';

// 商品删除内核（2026-11-04 商品域审查 F1/F2/F3）：单删与批删共用一份实现，两条入口只在
// 「拒绝原因」与「审计形状」上各带一层壳。三条约束都落在这里，改一处两条入口同时生效：
//  ① 锁序：inventories → products（与 lockStockRows / 编辑换单位同向）。此前批删是 products → inventories、
//     单删是 inventories → products，并发下能构出环：批删持有 products 行锁，POS 开单持有 inventories 行锁
//     且其明细 INSERT 要等 products 的 FK 检查 → 40P01 翻成「数据正被其他操作修改」，出错的是收银台。
//  ② 锁强度：products 用 FOR NO KEY UPDATE。这里只为读审计真值、不改任何 key，用 FOR UPDATE 会挡住
//     单据明细 INSERT 时外键请求的 FOR KEY SHARE —— 一条只读锁把开单卡住，属于把锁用过头。
//  ③ 同一事务：调用方在同一 tx 里写 operation_logs（见 product.service / product-batch.service 的日志段），
//     提交之前崩溃不会留下「商品没了、审计也没有」的窗口。

export type ProductDeleteTx = Prisma.TransactionClient;

export interface ProductDeleteOutcome {
  // 事务内锁读到的行 = 本次真被删掉的行（审计真值，不是预检时看到的样子）
  rows: ProductDeleteRow[];
  // 入参里锁不到的行：预检与进事务之间被另一路删掉了。调用方必须逐行回报，
  // 否则 deleted + skipped 小于入参数量，用户与前端都无法解释「少掉的那一个去哪了」
  vanished: bigint[];
  // 清掉的零库存档案行数（铁律 7：inventories 的写只走库存服务）
  purged: number;
  // deleteMany 的 count —— 返回值与审计的唯一口径（不用「锁到几行」推断删了几行）
  deleted: number;
}

// 锁读的列集：审计快照要的整行（productDeleteSnapshot 的 12 字段 + 进货价 + 主键）。
// 金额/数量列在 SQL 里 cast 成 text（numeric 直传要经驱动往返一次文本，仓库既有锁读同样显式 cast），
// 回到 TS 后统一归一成 Decimal —— 与建档/编辑快照的 Decimal.toString() 逐字可比
interface LockedProductRow {
  id: bigint;
  code: string;
  name: string;
  spec: string | null;
  aliases: string | null;
  categoryId: bigint | null;
  brandId: bigint | null;
  unitId: bigint;
  minStock: string | null;
  maxStock: string | null;
  salePrice: string;
  purchasePrice: string | null;
  status: string;
  remark: string | null;
}

// 删除内核：锁库存行 → 锁商品行取快照 → 清零库存 → 删行。返回真删了哪些、错过了哪些。
// 调用方必须先做「事务外预检」给出可读的拒绝原因（本内核不做业务判定，只做并发下的确定性收尾）
export async function deleteProductsCore(
  tx: ProductDeleteTx,
  inventory: Pick<InventoryService, 'lockStockRows' | 'purgeZeroStock'>,
  ids: readonly bigint[],
): Promise<ProductDeleteOutcome> {
  // 去重 + 升序：锁的出现顺序只由 id 决定，不随入参顺序漂移（坑 123/125 的同一口径）
  const targets = [...new Set(ids)].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  if (targets.length === 0) return { rows: [], vanished: [], purged: 0, deleted: 0 };

  // ① 先锁库存行：与盘点确认 lockStockRows 同一条 SQL（WHERE product_id IN (...) ORDER BY product_id FOR UPDATE），
  // 并发出入库只会在锁后排队；顺带保证后面的 purge 不会插到别人未提交的库存行中间
  await inventory.lockStockRows(tx, targets.map(Number));

  // ② 再锁商品行并取审计列：锁到手的行在事务内不会被改名/改价，快照即删除瞬间的真值
  //    （此前单删的快照取自事务外的读，并发编辑会让 detail.before 记成别的内容）
  const idList = Prisma.join(targets.map((id) => Prisma.sql`${id}::bigint`));
  const locked = await tx.$queryRaw<LockedProductRow[]>`
    SELECT id, code, name, spec, aliases,
           category_id AS "categoryId",
           brand_id AS "brandId",
           unit_id AS "unitId",
           min_stock::text AS "minStock",
           max_stock::text AS "maxStock",
           sale_price::text AS "salePrice",
           purchase_price::text AS "purchasePrice",
           status::text AS "status",
           remark
    FROM products
    WHERE id IN (${idList})
    ORDER BY id
    FOR NO KEY UPDATE
  `;

  const alive = new Set(locked.map((r) => r.id.toString()));
  const vanished = targets.filter((id) => !alive.has(id.toString()));
  const rows = locked.map(toDeleteRow);
  if (rows.length === 0) return { rows, vanished, purged: 0, deleted: 0 };

  const targetIds = locked.map((r) => r.id);
  // ③ 清零库存档案行（只删 qty <= 0；库存转正的行会被跳过，随即商品删除撞 FK 被兜成 409）
  const purged = await inventory.purgeZeroStock(tx, targetIds);
  // ④ 删行：锁都在手上，这 N 行必全中；万一 FK 被并发引用挂上，整笔抛 P2003 由 guardDb 兜成 409
  const result = await tx.product.deleteMany({ where: { id: { in: targetIds } } });
  return { rows, vanished, purged, deleted: result.count };
}

function toDeleteRow(r: LockedProductRow): ProductDeleteRow {
  return {
    id: r.id,
    code: r.code,
    name: r.name,
    spec: r.spec,
    aliases: r.aliases,
    categoryId: r.categoryId,
    brandId: r.brandId,
    unitId: r.unitId,
    minStock: decOrNull(r.minStock),
    maxStock: decOrNull(r.maxStock),
    salePrice: decOf(r.salePrice),
    purchasePrice: decOrNull(r.purchasePrice),
    status: r.status,
    remark: r.remark,
  };
}

// 只收窄不放大：Decimal 的 toString 去尾零（"12.50" → "12.5"），与 DB 直读的 Decimal 同形
function decOf(v: string): Prisma.Decimal {
  return new Prisma.Decimal(v);
}

function decOrNull(v: string | null): Prisma.Decimal | null {
  return v == null ? null : new Prisma.Decimal(v);
}
