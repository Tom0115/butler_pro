import { Injectable } from '@nestjs/common';
import { BRAND_STATUS, ERR, PRODUCT_STATUS } from '@butler/api-contracts';
import type { ProductStatus } from '@butler/api-contracts';
import type { Prisma } from '../../../generated/prisma-client/client.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import { guardDb, type DbGuardMap } from '../../../common/prisma/guard-db.js';
import type { PrismaService } from '../../prisma/prisma.service.js';
import { dec } from '../../../common/utils/money.js';
import type { JwtUserPayload } from '../../auth/auth.decorators.js';
import { InventoryService } from '../../inventory/stock/inventory.service.js';
import { lockBrandReference, type BrandLockDb } from '../brand/brand-reference.js';
import { lockUnitReference, assertUnitUsable, type UnitLockDb } from '../master-data/unit-reference.js';
import { disabledMessage } from '../master-data/master-data-name.js';
import type { ProductAuditRow } from './product-audit.js';
import { purchasePriceInput, toProductData } from './product-data.js';
import { assertCodeShape } from './product-code.js';
import { recordPriceHistory } from './product-price-history.js';

// 商品建档命令（3.1 / 5.4）：手工建档与 Excel 导入共用同一条事务内链路——品牌/单位 FOR SHARE 锁读 → 建行 → 期初库存（走库存服务）→ 价格历史首行。
// 唯一性（2026-11-02 起）：名称+规格+品牌 由 products.dup_key 上的唯一索引兜住，撞了就把 P2002 翻译成「已存在同名同规格商品：编码 X」。不再有「疑似重复 → 弹窗确认 → confirmed 重发」这套提示链路——
// 提示型防重是 check-then-act（违反铁律 13），且随目录线性变慢、提示疲劳后形同虚设；现在的逻辑只有一句「数据库不让两条一样的档案存在」。
// 两条纪律：①事务由调用方提供（命令自身不开事务，导入靠它做行级独立事务）；②进货价收口只做一次，写库与价格历史吃同一个值。

export interface InsertProductInput {
  code: string;
  name: string;
  aliases: string[];
  spec: string | null;
  categoryId: number | bigint | null;
  brandId: number | bigint | null;
  unitId: number | bigint;
  salePrice: string;
  purchasePrice?: string | null;
  minStock: string | null;
  maxStock: string | null;
  status: ProductStatus;
  remark: string | null;
  initialQty?: string | null;
  creatorId: bigint;
}

export interface InsertProductOptions {
  // 编码是不是系统自动分配的（true 跳过 P+数字保留段判定）：自动号本身就是保留段形态，判它等于废掉自动分配
  codeGenerated?: boolean;
}

// 建档返回：id + 审计快照所需字段（调用方的 create 日志直接吃这份行，不额外查库）
export interface InsertProductResult extends ProductAuditRow {
  id: bigint;
}

// 唯一冲突按约束分档（商品表有两个唯一索引，撞的是两回事）：dup_key = 同名称同规格同品牌；code = 编码重复。
// 文案里的「商品编码"X"」由调用方拼（唯一冲突不走这里时也一样），dup_key 分支的真实文案在下面补成「编码 X 的哪一条」。
// details.uniqueField 把「确认撞的是哪条约束」带出去（2026-11-03）：自动号自愈（product-code.writeWithAutoCode）只许对确认的 code 冲突重试——
// P2002 拿不到 target 时这里会回落成 CODE_EXISTS，若调用方靠错误码判因，一次真 dup_key 冲突会被当成「计数器水位落后」：多烧一个号，重试后再抛出「编码已存在」的假原因。
export function productUniqueGuard(code: string): Pick<DbGuardMap, 'uniqueByField'> {
  return {
    uniqueByField: (target) => {
      if (target.includes('dup_key')) {
        return {
          code: ERR.PRODUCT.NAME_DUPLICATED,
          message: '已存在同名同规格的商品，请改规格或品牌以区分',
          details: { uniqueField: 'dup_key' },
        };
      }
      if (target.includes('code')) {
        return {
          code: ERR.PRODUCT.CODE_EXISTS,
          message: `商品编码"${code}"已存在`,
          details: { uniqueField: 'code' },
        };
      }
      // 认不出约束（meta 没给 target）：不带标签 = 「不可确认」，调用方不得据此重试，文案也不能说死是哪条约束
      return {
        code: ERR.PRODUCT.CODE_EXISTS,
        message: '商品编码或「名称+规格+品牌」与已有商品冲突，请核对后再提交',
      };
    },
  };
}

// 撞唯一键后把「已存在」说清楚：带上那条的编码/名称/规格/品牌，前端可直接跳去编辑它；占用者是停用时单独提一句（停用商品同样占名）。
// **必须在事务外调用**：PG 里一条语句失败后整个事务进入 aborted 状态，再查库只会拿到 25P02（current transaction is aborted）；
// 所以命令内只把 dupKey 抛出去，调用方等 $transaction 回滚完再补这一次查询。只在错误路径查一次，正常写入零成本。
export async function dupConflictError(
  db: Prisma.TransactionClient | PrismaService,
  dupKey: string,
): Promise<BizException> {
  const conflict = await db.product.findUnique({
    where: { dupKey },
    select: {
      id: true,
      code: true,
      name: true,
      spec: true,
      status: true,
      brand: { select: { name: true } },
    },
  });
  if (!conflict) {
    // 撞键那一刻它还在、回滚后已被别人删掉（并发删除）：给不出是哪一条，但 uniqueField 必须照带——
    // 调用方靠它区分「撞的是 dup_key」还是「撞的是编码」，缺了这个字段只能一律按通用冲突处理（前端跳不过去、自愈逻辑也判不了因）
    return new BizException(
      ERR.PRODUCT.NAME_DUPLICATED,
      '已存在同名同规格的商品，但那条记录刚被删除，请刷新后重试',
      { uniqueField: 'dup_key' },
    );
  }
  const parts = [conflict.name, conflict.spec, conflict.brand?.name].filter(
    (p): p is string => typeof p === 'string' && p.length > 0,
  );
  const disabledNote =
    conflict.status === PRODUCT_STATUS.DISABLED
      ? '（该商品已停用，请先启用它，或改名以区分）'
      : '，如果是同一件货请直接编辑它';
  return new BizException(
    ERR.PRODUCT.NAME_DUPLICATED,
    `已存在同名同规格商品：编码 ${conflict.code}「${parts.join(' / ')}」${disabledNote}`,
    {
      id: Number(conflict.id),
      code: conflict.code,
      name: conflict.name,
      spec: conflict.spec,
      brandName: conflict.brand?.name ?? null,
      status: conflict.status,
      // 与 productUniqueGuard 的 details 同形（2026-11-03）：这条错误也是「撞了 dup_key」，缺字段会让按 uniqueField 分档的调用方把它当未知冲突
      uniqueField: 'dup_key',
    },
  );
}

// 品牌锁读（建档/编辑共用一份）：事务内 FOR SHARE 与改名/停用互斥，返回的规范化名做引用校验；retained = 沿用商品原品牌，停用放行（只拦新引用）
export async function lockProductBrand(
  db: BrandLockDb,
  brandId: number | bigint,
  retained = false,
): Promise<string | null> {
  const brand = await lockBrandReference(db, BigInt(brandId));
  if (!brand) throw new BizException(ERR.PRODUCT.BRAND_NOT_FOUND, '所选品牌不存在');
  if (brand.status === BRAND_STATUS.DISABLED && !retained) {
    throw new BizException(ERR.PRODUCT.BRAND_DISABLED, disabledMessage('品牌', brand.name));
  }
  return brand.name;
}

// 单位锁读（与 lockProductBrand 同构）：事务内 FOR SHARE 关掉「读到启用 → 单位被停用 → 商品仍挂停用单位」的窗口；
// retained = 沿用商品原单位，停用放行（只拦新引用）。「存在 + 未停用」的判定与文案全交 assertUnitUsable（与事务外预检同一份）。
export async function lockProductUnit(
  db: UnitLockDb,
  unitId: number | bigint,
  retained = false,
): Promise<string> {
  const unit = await lockUnitReference(db, BigInt(unitId));
  return assertUnitUsable(unit, { retained }).name;
}

// 商品写语句的外键兜底（建档与编辑共用一份，避免两处各写一套分档文案，改文案漏一处就成了"两个分类报错"）：
// P2003 的约束名里带 category / brand / unit 就报对应「不存在或已被删除」，其余列回落通用文案。
// 单位仍保留服务层预检——它多判「已停用」，FK 管不了；分类是纯存在性判断，预检已删（2026-11-02）。
export const PRODUCT_FK_GUARD = {
  fkByField: (field: string) => {
    if (field.includes('category')) {
      return { code: ERR.PRODUCT.CATEGORY_NOT_FOUND, message: '所选分类不存在或已被删除，请重新选择' };
    }
    if (field.includes('brand')) {
      return { code: ERR.PRODUCT.BRAND_NOT_FOUND, message: '所选品牌不存在或已被删除，请重新选择' };
    }
    if (field.includes('unit')) {
      return { code: ERR.PRODUCT.UNIT_NOT_FOUND, message: '所选单位不存在或已被删除，请重新选择' };
    }
    return undefined;
  },
  fk: {
    code: ERR.PRODUCT.UNIT_NOT_FOUND,
    message: '所选单位/分类/品牌不存在或已被删除，请刷新后重试',
  },
} satisfies Pick<DbGuardMap, 'fk' | 'fkByField'>;

@Injectable()
export class ProductInsertService {
  constructor(private readonly inventory: InventoryService) {}

  async insert(
    tx: Prisma.TransactionClient,
    input: InsertProductInput,
    opts: InsertProductOptions,
    operator: JwtUserPayload,
  ): Promise<InsertProductResult> {
    // 编码形态先判（在取连接/加锁之前失败）：契约层只守表单入参，导入逐行构造入参走不到 zod，闸门必须在命令里
    assertCodeShape(input.code, { generated: opts.codeGenerated });

    // 期初库存同样先判（在加锁/写库之前失败）：契约层（表单/导入）已拒负数，内部调用绕过契约时也不能静默忽略——
    // 否则「审计记了 -5、库存却是 0」是一条查不出来的脏账。0 仍然不建库存行/期初流水（本来就没有期初）。
    const initialQty = input.initialQty == null ? null : dec(input.initialQty);
    if (initialQty?.isNegative()) {
      throw new BizException(ERR.VALIDATION.FAILED, '期初库存不能为负');
    }

    // 品牌先锁：「读到启用 → 品牌被停用」的窗口由 FOR SHARE 关掉
    await (input.brandId != null ? lockProductBrand(tx, input.brandId) : Promise.resolve(null));
    // 单位同样在事务内锁读（2026-11-03）：此前只有事务外的普通 SELECT，而单位停用不查商品引用也不加锁，
    // 「读到启用 → 停用提交 → 商品仍挂停用单位」可达；锁序固定 品牌 → 单位，与编辑路径一致，避免与并发写互相死锁
    await lockProductUnit(tx, input.unitId);

    // 进货价收口只做一次：写库与价格历史吃同一个值——分开取会让历史行与档案分叉（价历史记的和落库的不一致）
    const purchase = purchasePriceInput(input.purchasePrice);

    const data = {
      ...toProductData({
        code: input.code,
        name: input.name,
        aliases: input.aliases,
        spec: input.spec,
        categoryId: input.categoryId ?? null,
        brandId: input.brandId ?? null,
        unitId: input.unitId,
        salePrice: input.salePrice,
        minStock: input.minStock ?? null,
        maxStock: input.maxStock ?? null,
        status: input.status,
        remark: input.remark,
      }),
      ...purchase,
      creatorId: input.creatorId,
    };

    let created: InsertProductResult;
    try {
      created = await guardDb(
        () =>
          // RETURNING 直接带回审计快照要的字段（建档日志的 after 不再跑一次查询；字段清单与编辑日志共用 productAuditSnapshot 的类型）
          tx.product.create({
            data,
            select: {
              id: true,
              code: true,
              name: true,
              spec: true,
              aliases: true,
              categoryId: true,
              brandId: true,
              unitId: true,
              minStock: true,
              maxStock: true,
              salePrice: true,
              status: true,
              remark: true,
            },
          }),
        { ...productUniqueGuard(input.code), ...PRODUCT_FK_GUARD },
      );
    } catch (e) {
      // 撞唯一键后**不能在这里查库**（事务已 aborted → 25P02）：把键带出去，由调用方在事务回滚后补「已有的是哪条」
      if (e instanceof BizException && e.bizCode === ERR.PRODUCT.NAME_DUPLICATED) {
        throw new BizException(ERR.PRODUCT.NAME_DUPLICATED, e.bizMessage, { dupKey: data.dupKey });
      }
      throw e;
    }

    // 期初库存：0 不建库存行/期初流水（本来就没有期初）；负数在加锁前已拒
    if (initialQty?.gt(0)) {
      await this.inventory.initStock(tx, {
        productId: Number(created.id),
        qty: initialQty.toString(),
        operatorId: Number(operator.sub),
      });
    }

    await recordPriceHistory(tx, created.id, operator.username, [
      { target: 'sale', from: null, to: input.salePrice },
      { target: 'purchase', from: null, to: purchase.purchasePrice ?? null },
    ]);

    return created;
  }
}
