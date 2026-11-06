import { Injectable } from '@nestjs/common';
import {
  AUTO_CODE_RESERVED_MESSAGE,
  ERR,
  LOG_ACTIONS,
  LOG_MODULES,
  isReservedAutoCode,
} from '@butler/api-contracts';
import type {
  ProductCreateDto,
  ProductDeleteDto,
  ProductDto,
  ProductUpdateDto,
  ProductUpdatePriceDto,
} from '@butler/api-contracts';
import { PrismaService } from '../../prisma/prisma.service.js';
import { InventoryService } from '../../inventory/stock/inventory.service.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import { dec, moneyText, qtyText } from '../../../common/utils/money.js';
import { toProductData, purchasePriceInput, splitAliasColumn } from './product-data.js';
import {
  PRODUCT_FK_GUARD,
  ProductInsertService,
  dupConflictError,
  lockProductBrand,
  lockProductUnit,
  productUniqueGuard,
} from './product-insert.service.js';
import { assertUnitUsable } from '../master-data/unit-reference.js';
import { productAuditSnapshot, productDeleteSnapshot } from './product-audit.js';
import { deleteProductsCore } from './product-delete-core.js';
import { recordPriceHistory, type PriceChange } from './product-price-history.js';
import { nextAutoCode, writeWithAutoCode } from './product-code.js';
import { toProductDto } from './product-dto.js';
import { loadProductDetailRow } from './product-detail-row.js';
import { findReferencedProductIds } from './product-reference.js';
import { OperationLogService } from '../../system/operation-log.service.js';
import type { JwtUserPayload } from '../../auth/auth.decorators.js';
import {
  applyStatementBudget,
  businessTxOptions,
} from '../../../common/db/statement-budget.js';
import { withWriteTx } from '../../../common/crud/write-tx.js';
import { finishWrite } from '../../../common/crud/complete.js';
import { requireCasRow, throwVersionConflict } from '../../../common/crud/cas.js';

// 商品写侧用例（3.1 / 5.4）：唯一性（名称+规格+品牌）由 products.dup_key 唯一索引兜住，写语句撞 P2002 后翻译成「已存在同名同规格商品：编码 X」（2026-11-02 起，不再有强/弱两级提示与 confirmed 放行）；建档链路与 Excel 导入共用 ProductInsertService；编码留空自动分配 P+顺序号（计数器只增不退），编码唯一性同样由 DB unique + guardDb 兜底（B7）；进货价三态写入（undefined 不改 / null 清空 / 数值收口两位）；期初库存随建档走库存服务（B1）；有库存/流水不可删只能停用（D2），并发引用由 FK 兜成 409。

@Injectable()
export class ProductService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly inventory: InventoryService,
    private readonly opLog: OperationLogService,
    private readonly inserter: ProductInsertService,
  ) {}

  // ---------------- 建档 ----------------

  async create(
    dto: ProductCreateDto,
    operator: JwtUserPayload,
    ip: string,
  ): Promise<ProductDto> {
    // 编码留空即自动（5.4）：计数器原子取号产出 P+顺序号，取号在业务事务之外（否则锁持有到 commit、并发建档串行化），代价是允许跳号。
    // 唯一的重试场景是「计数器水位落后于已有 P 码」（2026-11-03，见 product-code.writeWithAutoCode）：自动号撞码时把水位抬回后重取一次；
    // 不重试的话会永久撞同一条数据——P+数字是保留段、手填被契约拒，用户既改不了号也没有别的出路。
    const assignCode = dto.code == null;

    // 单位先行校验：它多判「已停用」，FK 只能兜「不存在」；分类/品牌的存在性不预检（FK + guardDb 按约束名报字段，2026-11-02）。
    // 只在要取自动号时做（2026-11-03）：预检的全部意义是「别为一个明显无效的单位烧掉一个自动号」，手填编码本来就不取号，那次往返纯属白付；
    // 手填路径也不会漏拦——事务内 lockProductUnit 仍 FOR SHARE 锁读并报同一份文案
    if (assignCode) await this.assertUnitExists(dto.unitId);

    // 建档的审计与幂等回填都在 writeProduct 的同一个事务里（2026-11-06 对齐品牌/单位）：日志写不进去就整笔回滚，
    // 不留「商品建了、审计没有」的窗口；撞码自愈整笔重跑时，上一次尝试的日志随事务一起回滚，不会留双份。
    const { result: product } = await writeWithAutoCode(this.prisma, {
      generated: assignCode,
      take: () => (assignCode ? nextAutoCode(this.prisma) : Promise.resolve(dto.code!)),
      write: (code) => this.writeProduct(dto, code, assignCode, operator, ip),
    });
    return product;
  }

  // 单笔建档写入（品牌/单位锁 → 建行 → 期初 → 价格历史，与 Excel 导入共用 ProductInsertService）；拆出来只为让「撞号自愈」能整笔重跑一次
  private async writeProduct(
    dto: ProductCreateDto,
    code: string,
    codeGenerated: boolean,
    operator: JwtUserPayload,
    ip: string,
  ): Promise<ProductDto> {
    return this.prisma
      .$transaction(async (tx) => {
        // 预算下推给 PG（2026-11-03）：本请求还剩多久，这条事务里的语句就最多跑多久；
        // 否则应用侧 45s 已放弃、PG 仍按固定 30s 把连接占着跑完（见 statement-budget.ts）
        await applyStatementBudget(tx);
        const row = await this.inserter.insert(
          tx,
          {
            code,
            name: dto.name,
            aliases: dto.aliases,
            spec: dto.spec,
            categoryId: dto.categoryId ?? null,
            brandId: dto.brandId ?? null,
            unitId: dto.unitId,
            salePrice: dto.salePrice,
            purchasePrice: dto.purchasePrice,
            minStock: dto.minStock ?? null,
            maxStock: dto.maxStock ?? null,
            status: dto.status,
            remark: dto.remark,
            initialQty: dto.initialQty ?? null,
            creatorId: BigInt(operator.sub),
          },
          // 自动分配的号是 P+数字保留段，形态闸门按「系统发的」跳过保留段判定
          { codeGenerated },
          operator,
        );
        // 写后响应在同一事务里读全（2026-11-03）：期初库存与价格历史是 insert 内刚写的，提交后再回读会撞上并发删除窗口，
        // 把已经成功的建档报成「商品不存在」，用户重试又撞 dup_key 得到「已存在同名同规格」——两次提示互相矛盾
        const detail = await loadProductDetailRow(tx, row.id);
        // 建档审计与写同事务：detail 里 initialQty/codeAutoAssigned/after 快照与落库口径一致；
        // 日志走 opLog 的 tx 分支，写不进去就整笔回滚（留痕是硬要求）
        await this.opLog.log(
          {
            userId: BigInt(operator.sub),
            username: operator.username,
            module: LOG_MODULES.PRODUCT,
            action: LOG_ACTIONS.PRODUCT_CREATE,
            targetId: detail.id,
            targetDesc: `商品 ${detail.name}（${detail.code}）`,
            detail: {
              // 记落库口径的期初（2026-11-03 审查）：此前记原始入参串（"5"），而 INIT 流水与详情 DTO 都是 "5.00"，
              // 同一事实在审计和流水里两种写法，追溯时要人脑换算——审计取与写库同一个收口函数
              ...(dto.initialQty != null ? { initialQty: qtyText(dto.initialQty) } : {}),
              // 自动分配的编码必须进审计：前缀 P 只证明「当前是占位号」，用户改成手填码后就看不出当初是系统给的
              ...(codeGenerated ? { codeAutoAssigned: true } : {}),
              // 落库快照与编辑日志同形（2026-11-03）
              after: productAuditSnapshot(detail),
            },
            ip,
          },
          { tx },
        );
        return finishWrite(tx, toProductDto(detail));
      }, businessTxOptions())
      .catch(async (e: unknown) => {
        // 唯一性冲突的「已有的是哪条」在这里补：命令内不能查（事务已 aborted，25P02），此刻事务已回滚、读库是干净的
        if (e instanceof BizException && e.bizCode === ERR.PRODUCT.NAME_DUPLICATED) {
          const dupKey = (e.bizDetails as { dupKey?: string } | undefined)?.dupKey;
          if (dupKey != null) throw await dupConflictError(this.prisma, dupKey);
        }
        throw e;
      });
  }

  // ---------------- 编辑 ----------------

  // 只收 dto：id 已在 ProductUpdateSchema 里（必填五件之一），签名再单列一个 id 就是同一个值两个来源，改一处漏一处编译器也不报（结构化类型允许对象多带字段）
  async update(
    dto: ProductUpdateDto,
    operator: JwtUserPayload,
    ip: string,
  ): Promise<ProductDto> {
    const before = await this.prisma.product.findUnique({
      where: { id: BigInt(dto.id) },
      select: {
        code: true,
        name: true,
        salePrice: true,
        purchasePrice: true,
        status: true,
        unitId: true,
        brandId: true,
        spec: true,
        aliases: true,
        categoryId: true,
        minStock: true,
        maxStock: true,
        remark: true,
        // 乐观锁令牌比对值（CAS 在下面事务内写语句里，这里只取来区分 NOT_FOUND/CONFLICT 语义）
        version: true,
        brand: { select: { name: true } },
      },
    });
    if (!before) {
      throw new BizException(ERR.PRODUCT.NOT_FOUND, '商品不存在或已被删除');
    }
    // 编辑的保留段语义：编辑不拦保留段（自动分配的商品编码就是 P+数字，回传原码必须放行），但「把编码改成另一个 P+数字」要拒，否则等于让用户伪造一条长得像系统号的码；dto.code 已被契约 transform 归一（剥不可见 + trim），与 before.code 直接比即可判是否改了
    if (dto.code !== undefined && dto.code !== before.code && isReservedAutoCode(dto.code)) {
      throw new BizException(ERR.VALIDATION.FAILED, AUTO_CODE_RESERVED_MESSAGE);
    }
    // 差量语义：undefined = 不改动，显式 null/[] = 清空；先把 dto 与库内现值合并成全量终态，再走 toProductData（与手工建档/导入同一映射），searchText 随终态重建
    const brandIdFinal =
      dto.brandId !== undefined
        ? dto.brandId
        : before.brandId != null
          ? Number(before.brandId)
          : null;
    // 品牌/单位引用只拦「换绑到停用档案」（沿用原值放行）；分类无启停态，存在性交给 FK（下面的 fkByField 分档报字段）
    const unitChanged = dto.unitId !== undefined && BigInt(dto.unitId) !== before.unitId;
    if (dto.unitId !== undefined) {
      await this.assertUnitExists(dto.unitId, !unitChanged);
    }
    // 单位是库存度量衡：有库存或流水的商品换单位 = 存量数量语义静默漂移，拦截；要换请先清零库存走调整，或新建商品。
    // 判定不在这里做（2026-11-04）：事务外 count 是 check-then-act——检查通过到提交之间并发的出入库/开单照样能写进去，
    // 单位被换掉而数量语义已经漂移。真正的读 + 判定在下面事务内、且持有该商品库存行的锁（lockStockRow）。

    // 合并终态（dto 覆盖非 undefined 项，其余取库内现值；类型还原：bigint→number、Decimal→string、逗号串→别名数组）——差量契约下 toProductData 必须吃终态而非 dto
    const aliasesFinal =
      dto.aliases !== undefined ? dto.aliases : splitAliasColumn(before.aliases);
    const minStockFinal =
      dto.minStock !== undefined
        ? dto.minStock
        : before.minStock != null
          ? before.minStock.toString()
          : null;
    const maxStockFinal =
      dto.maxStock !== undefined
        ? dto.maxStock
        : before.maxStock != null
          ? before.maxStock.toString()
          : null;
    if (
      minStockFinal != null &&
      maxStockFinal != null &&
      dec(minStockFinal).gt(dec(maxStockFinal))
    ) {
      // 契约 refine 只看得见 dto 内的两值；差量下「传一半 + 库里另一半」要在此复检
      throw new BizException(ERR.VALIDATION.FAILED, '库存下限不能大于上限');
    }

    // 编辑不再做「身份键变了才查重」的判定（2026-11-02）：把行写成与别人相同的 dup_key 会被唯一索引直接拒；未变更的编辑天然不冲突，也就不存在「历史遗留重复品每次编辑都被骚扰」
    const specFinal = dto.spec !== undefined ? dto.spec : before.spec;

    // 进货价三态只解析一次：写库与价格历史吃同一个值（undefined=不改、null=清空、数值=写入）
    const purchase = purchasePriceInput(dto.purchasePrice);

    // 终态数据在事务外算好：撞唯一键时要用同一个 dupKey 回查冲突行（不在事务里重算一份，也避免与写入值分叉）
    const writeData = {
      ...toProductData({
        code: dto.code ?? before.code,
        name: dto.name ?? before.name,
        aliases: aliasesFinal,
        spec: specFinal,
        categoryId:
          dto.categoryId !== undefined
            ? dto.categoryId
            : before.categoryId != null
              ? Number(before.categoryId)
              : null,
        brandId: brandIdFinal,
        unitId: dto.unitId !== undefined ? dto.unitId : Number(before.unitId),
        salePrice: dto.salePrice !== undefined ? dto.salePrice : before.salePrice.toString(),
        minStock: minStockFinal,
        maxStock: maxStockFinal,
        status: dto.status !== undefined ? dto.status : before.status,
        remark: dto.remark !== undefined ? dto.remark : before.remark,
      }),
      ...purchase,
    };

    // 真差量：只把「值真的变了」的列写进 SQL。未提交的字段不进 data，别人并发改的字段就不会被
    // 我这份整份表单覆盖（crud.md §12.1）。writeData 是「终态合并」的结果，所以这里比的是
    // 终态 vs 库内现值——差量语义下与「dto 里有没有这个键」等价，还能顺手把「提交了但值没变」也滤掉。
    const norm = (v: unknown): string => {
      if (v === null || v === undefined) return '\u0000null';
      if (Array.isArray(v)) return JSON.stringify(v);
      if (v instanceof Date) return v.toISOString();
      if (typeof v === 'object') return String(v); // Decimal 等对象统一按字符串比
      return String(v);
    };
    const data: Record<string, unknown> = {};
    const changed: string[] = [];
    for (const [key, value] of Object.entries(writeData)) {
      if (norm(value) !== norm((before as Record<string, unknown>)[key])) {
        data[key] = value;
        changed.push(key);
      }
    }

    const row = await withWriteTx(
      this.prisma,
      {
        ...productUniqueGuard(dto.code ?? before.code),
        ...PRODUCT_FK_GUARD,
        context: 'productUpdate',
      },
      async (tx) => {
        // 提交的字段值恰好等于现值（例如只把备注写成原来的备注）：不写、不涨版本、不记审计。
        if (changed.length === 0) {
          const intact = await loadProductDetailRow(tx, BigInt(dto.id));
          return finishWrite(tx, toProductDto(intact));
        }
        // 同上：编辑路径的语句超时也跟随本请求的剩余预算
        await applyStatementBudget(tx);
        // 品牌单次 FOR SHARE 锁读（换绑/沿用都在此）做引用合法性校验；方案 A 后品牌名不再进 search_text，沿用原品牌 retained 放行停用
        if (brandIdFinal != null) {
          await lockProductBrand(tx, brandIdFinal, BigInt(brandIdFinal) === before.brandId);
        }
        // 单位换绑同样进事务内锁读（2026-11-03）：沿用原值不产生新引用（行还在，FK 已保证），只在真的换成别的单位时锁；
        // 锁序固定 品牌 → 单位，与建档命令一致
        if (unitChanged) {
          await lockProductUnit(tx, dto.unitId as number);
        }
        // 换单位的库存门槛：锁内读 qty、锁内判流水（流水只经 changeStock 写，而 changeStock 先取同一把行锁，所以此刻的读数是可信的）。
        if (unitChanged && dto.version === before.version) {
          const { qty } = await this.inventory.lockStockRow(tx, BigInt(dto.id));
          const records = await tx.inventoryRecord.count({
            where: { productId: BigInt(dto.id) },
          });
          if (!dec(qty).isZero() || records > 0) {
            throw new BizException(
              ERR.PRODUCT.HAS_STOCK,
              '商品已有库存或出入库流水，单位不可修改；请先清零库存走调整，或新建商品',
            );
          }
        }
        // 乐观锁 CAS：复合 where{id,version} 命中才写且 version 自增，同语句把改后行带回（PG RETURNING）
        const rows = await tx.product.updateManyAndReturn({
          where: { id: BigInt(dto.id), version: dto.version },
          data: { ...data, version: { increment: 1 } },
        });
        // 空数组二义（行已删 / 版本陈旧）交给内核回查分派，冲突同时计数并带 currentVersion
        const updated = await requireCasRow(
          rows,
          () =>
            tx.product.findUnique({
              where: { id: BigInt(dto.id) },
              select: { version: true },
            }),
          {
            domain: 'product',
            notFound: { code: ERR.PRODUCT.NOT_FOUND, message: '商品不存在或已被删除' },
            conflict: {
              code: ERR.PRODUCT.VERSION_CONFLICT,
              message: '该商品已被他人修改，请刷新后重试',
            },
            expectedVersion: dto.version,
          },
        );
        // 价格历史：只收本次真写了的字段——purchasePrice 省略是「不改」，折成 null 会落一条假变更；
        // salePrice 未变也不再落行（真差量后 before/after 相等的历史行本身就是噪声）
        const priceChanges: PriceChange[] = [];
        if ('salePrice' in data) {
          priceChanges.push({
            target: 'sale',
            from: before.salePrice.toString(),
            to: dto.salePrice as string,
          });
        }
        if ('purchasePrice' in data) {
          priceChanges.push({
            target: 'purchase',
            from: before.purchasePrice != null ? before.purchasePrice.toString() : null,
            to: dto.purchasePrice ?? null,
          });
        }
        if (priceChanges.length > 0) {
          await recordPriceHistory(tx, updated.id, operator.username, priceChanges);
        }
        // 响应在事务内读全（与建档一致）：提交后再读会把「已保存」报成「商品不存在」
        const detailRow = await loadProductDetailRow(tx, updated.id);
        // 审计与写同事务：日志写不进去就整笔回滚（留痕是硬要求）；detail 保留全字段快照 + changed 列表
        await this.opLog.log(
          {
            userId: BigInt(operator.sub),
            username: operator.username,
            module: LOG_MODULES.PRODUCT,
            action: LOG_ACTIONS.PRODUCT_UPDATE,
            targetId: updated.id,
            targetDesc: `商品 ${updated.name}（${updated.code}）`,
            detail: {
              before: productAuditSnapshot(before),
              after: productAuditSnapshot(updated),
              changed,
            },
            ip,
          },
          { tx },
        );
        return finishWrite(tx, toProductDto(detailRow));
      },
    ).catch(async (e: unknown) => {
      // 改名/改规格/换品牌撞上别人的同名同规格：补一句「已有的是哪条」（事务已回滚，此处读库是干净的）
      if (e instanceof BizException && e.bizCode === ERR.PRODUCT.NAME_DUPLICATED) {
        throw await dupConflictError(this.prisma, writeData.dupKey);
      }
      throw e;
    });
    return row;
  }

  // ---------------- 单品快速改价（列表行内） ----------------

  // 零售店主路径（REQUIREMENTS 3.1）：售价/进货价至少一项（契约下界 0），值未变的字段不写；moneyText 收口 canonical 两位后落库；成本四件套为流水推导结果（铁律 9），改价永不触碰
  async updatePrice(
    dto: ProductUpdatePriceDto,
    operator: JwtUserPayload,
    ip: string,
  ): Promise<ProductDto> {
    const id = BigInt(dto.id);
    // 期望值不符的统一文案（撤销路径）：细节（当前价）由 BizException.details 带出，前端据此刷新而不是盲目重试
    const priceChangedMessage = '价格已被他人修改，请刷新后重试';
    // 读改写全在同一事务里、且先对商品行 FOR UPDATE（2026-11-04）：此前 before 在事务外读、写又无 CAS，
    // 并发改价时两条价格历史会共用同一个陈旧 from（实际 10→12→15，时间线记成 10→15，12 那一步凭空消失）；
    // 拿锁后第二笔读到的是 12.00，历史才是 12→15。改价本身不回滚（行内改价是显式意图、后写者胜），
    // 锁只保证「from 是此刻库里的值」；「用户看到的旧值是否已过期」靠 version 自增让编辑表单保存时撞冲突。
    return withWriteTx(
      this.prisma,
      {
        notFound: { code: ERR.PRODUCT.NOT_FOUND, message: '商品不存在或已被删除' },
        context: 'productUpdatePrice',
      },
      async (tx) => {
        await applyStatementBudget(tx);
          const locked = await tx.$queryRaw<
            Array<{ sale_price: string; purchase_price: string | null }>
          >`
            SELECT sale_price::text AS sale_price, purchase_price::text AS purchase_price
            FROM products WHERE id = ${id} FOR UPDATE
          `;
          const current = locked[0];
          if (!current) {
            throw new BizException(ERR.PRODUCT.NOT_FOUND, '商品不存在或已被删除');
          }
          const saleFrom = moneyText(current.sale_price);
          const purchaseFrom =
            current.purchase_price != null ? moneyText(current.purchase_price) : null;
          // 期望值校验（2026-11-04）：只有「撤销」这类调用方会给。锁内比对，不符即拒——撤销是「再改一次」，
          // 中间若有人改过价，无条件重写会把别人的新价盖掉，而历史链里看起来只是一次「撤销」（F6）
          if (
            dto.expectedSalePrice !== undefined &&
            !dec(dto.expectedSalePrice).equals(dec(saleFrom))
          ) {
            throw new BizException(ERR.PRODUCT.PRICE_CHANGED, priceChangedMessage, {
              salePrice: saleFrom,
              purchasePrice: purchaseFrom,
            });
          }
          if (dto.expectedPurchasePrice !== undefined) {
            const expectedPurchase =
              dto.expectedPurchasePrice != null ? moneyText(dto.expectedPurchasePrice) : null;
            const expectedMismatch =
              expectedPurchase == null
                ? purchaseFrom != null
                : purchaseFrom == null || !dec(expectedPurchase).equals(dec(purchaseFrom));
            if (expectedMismatch) {
              throw new BizException(ERR.PRODUCT.PRICE_CHANGED, priceChangedMessage, {
                salePrice: saleFrom,
                purchasePrice: purchaseFrom,
              });
            }
          }
          // 数值比较而非字符串：契约只校形态、不补零，dto 传 '12' 与库里的 '12.00' 字符串不等，用 !== 会把「没改」
          // 写成一次 no-op 更新 + version 自增，别人正开着的编辑表单下次保存就撞 VERSION_CONFLICT（2026-11-04 修）
          // 进货价三态（2026-11-04，F3）：undefined = 不改、null = 清空、数值 = 首设/改值。判断必须用 === undefined——
          // 此刻 null 是一个**有意义的新值**，沿用 `dto.purchasePrice != null` 会把「清空」折成「不改」（坑 163 同族）
          const data: { salePrice?: string; purchasePrice?: string | null } = {};
          if (dto.salePrice != null && !dec(dto.salePrice).equals(dec(saleFrom))) {
            data.salePrice = moneyText(dto.salePrice);
          }
          if (dto.purchasePrice !== undefined) {
            const nextPurchase =
              dto.purchasePrice != null ? moneyText(dto.purchasePrice) : null;
            const purchaseChanged =
              nextPurchase == null
                ? purchaseFrom != null
                : purchaseFrom == null || !dec(nextPurchase).equals(dec(purchaseFrom));
            if (purchaseChanged) data.purchasePrice = nextPurchase;
          }
        if (data.salePrice === undefined && data.purchasePrice === undefined) {
          // 值未变：不写库、不涨 version（前端不该误以为被改过），但仍把当前状态读回去
          return finishWrite(tx, toProductDto(await loadProductDetailRow(tx, id)));
        }
        // version 只自增、不做 CAS：行内改价拿的列表行可能已经很久，用它当锁会把「刚被别人改过名字」变成「你的改价保存不了」；自增的意义是让此刻开着编辑表单的人保存时必然撞 PRODUCT_VERSION_CONFLICT
        const updated = await tx.product.update({
          where: { id },
          data: { ...data, version: { increment: 1 } },
        });
        // to 取「真正写进去的值」：没写的字段 from === to，由收口过滤，不会凭空造一条历史。
        // 这里同样不能用 `??`：清空进货价时 to 就是 null，`??` 会把它折回旧值 → 「清空」彻底无痕（坑 147）
        await recordPriceHistory(tx, updated.id, operator.username, [
          {
            target: 'sale',
            from: saleFrom,
            to: data.salePrice !== undefined ? data.salePrice : saleFrom,
          },
          {
            target: 'purchase',
            from: purchaseFrom,
            to: data.purchasePrice !== undefined ? data.purchasePrice : purchaseFrom,
          },
        ]);
        const row = await loadProductDetailRow(tx, updated.id);
        // 改价留痕与写同事务（REQUIREMENTS 178）：before 取锁内读到的值，after 取事务内读全的行；
        // 日志写不进去就整笔回滚，不留「价改了、账没记」
        await this.opLog.log(
          {
            userId: BigInt(operator.sub),
            username: operator.username,
            module: LOG_MODULES.PRODUCT,
            action: LOG_ACTIONS.PRODUCT_UPDATE_PRICE,
            targetId: updated.id,
            targetDesc: `商品改价 ${row.name}（${row.code}）`,
            detail: {
              before: { salePrice: saleFrom, purchasePrice: purchaseFrom },
              after: {
                salePrice: moneyText(row.salePrice.toString()),
                purchasePrice:
                  row.purchasePrice != null ? moneyText(row.purchasePrice.toString()) : null,
              },
            },
            ip,
          },
          { tx },
        );
        return finishWrite(tx, toProductDto(row));
      },
    );
  }

  // ---------------- 删除 ----------------

  // 删除（2026-11-04 商品域审查 F1/F2/F3 收口）：事务 options 跟请求预算走（默认 5s 等锁就抛 P2028 翻成
  // 「操作繁忙」，而同模块的 update/updatePrice 是 min(剩余预算,30s)+1s，坑 169）；guardDb 包整段事务
  //（只包内层语句时，事务包装本身的等锁/提交失败会直落全局兜底，文案变成无信息量的「操作繁忙」）。
  // 真正的删除动作全部收进 deleteProductsCore（与批删共用一份实现），这里只剩「预检 + 审计」两层壳。
  async delete(
    dto: ProductDeleteDto,
    operator: JwtUserPayload,
    ip: string,
  ): Promise<{ success: true }> {
    const productId = BigInt(dto.id);
    // 预检与删除同事务（2026-11-06 对齐品牌/单位/分类）：版本先判 → 流水数 → 单据引用 → 库存量，
    // 读与 deleteProductsCore 的锁读在同一事务里，杜绝「预检通过、删除时数据已变」的窗口。
    // 版本令牌先于一切重型预检：陈旧令牌说明用户在旧界面上点的删除，直接冲突（刷新重试即可），
    // 而不是先报「有流水/有库存」把人引到错误的处置上。
    return withWriteTx(
      this.prisma,
      {
        notFound: { code: ERR.PRODUCT.NOT_FOUND, message: '商品不存在或已被删除' },
        // 检查与删除之间并发出入库/开单：FK RESTRICT 在此兜成 409（B7：引用性交给 DB）。
        // 文案不写死「已被单据引用」——并发入库刚写出的 inventories 行同样会撞 FK
        fk: {
          code: ERR.PRODUCT.IN_USE,
          message:
            '删除瞬间有新的库存或单据挂上了该商品，本次未删除，请刷新后重试；长期不用可改为停用',
        },
        context: 'productDelete',
      },
      async (tx) => {
        const before = await tx.product.findUnique({
          where: { id: productId },
          select: { id: true, version: true },
        });
        if (!before) {
          throw new BizException(ERR.PRODUCT.NOT_FOUND, '商品不存在或已被删除');
        }
        if (before.version !== dto.version) {
          throwVersionConflict({
            domain: 'product',
            code: ERR.PRODUCT.VERSION_CONFLICT,
            message: '该商品已被他人修改，请刷新后重试',
            currentVersion: before.version,
            expectedVersion: dto.version,
          });
        }
        // 判序 = 流水数 → 单据明细引用 → 库存量；流水数放第一且短路（最常见的拒绝路径）
        const recordCount = await tx.inventoryRecord.count({ where: { productId } });
        if (recordCount > 0) {
          throw new BizException(
            ERR.PRODUCT.IN_USE,
            `商品已有 ${recordCount} 条出入库流水，不可删除；可停用`,
          );
        }
        const refCount =
          (await findReferencedProductIds(tx, [productId])).get(productId) ?? 0;
        if (refCount > 0) {
          throw new BizException(
            ERR.PRODUCT.IN_USE,
            `商品已被 ${refCount} 条单据明细引用（销售/进货/退货/盘点），不可删除；可停用`,
          );
        }
        const inv = await tx.inventory.findUnique({
          where: { productId },
          select: { qty: true },
        });
        // 负库存也算「仍有库存」：purgeZeroStock 只删 qty = 0 的行
        if (inv && !dec(inv.qty).isZero()) {
          throw new BizException(ERR.PRODUCT.HAS_STOCK, '商品仍有库存，不可删除；可停用');
        }

        // 锁读 + 清库存 + 删行 + 写审计，全在同一事务里：内核统一锁序 inventories → products、
        // 用 FOR NO KEY UPDATE 取审计真值；日志走 opLog 的 tx 分支，写不进去就整笔回滚
        const outcome = await deleteProductsCore(tx, this.inventory, [productId]);
        const locked = outcome.rows[0];
        if (!locked) {
          // 预检时还在、进事务时已被另一路删掉：按「不存在」回报，且不写日志（什么都没删）
          throw new BizException(ERR.PRODUCT.NOT_FOUND, '商品不存在或已被删除');
        }
        await this.opLog.log(
          {
            userId: BigInt(operator.sub),
            username: operator.username,
            module: LOG_MODULES.PRODUCT,
            action: LOG_ACTIONS.PRODUCT_DELETE,
            targetId: productId,
            // 名字/编码取锁读到的真值，不是预检时那份
            targetDesc: `商品 ${locked.name}（${locked.code}）`,
            detail: { before: productDeleteSnapshot(locked) },
            ip,
          },
          { tx },
        );
        return finishWrite(tx, { success: true as const });
      },
    );
  }

  // ---------------- 私有 ----------------

  // unitId 存在性校验：拦截「单位刚被删除/停用、表单仍持旧值」的提交（字段级报错，FK 兜底为泛化 409）；retained = 沿用商品现值——停用单位的历史引用不受影响，只拦新引用（5.6 同构规则）。
  // 判定与文案全交 assertUnitUsable（与事务内 lockProductUnit 同一份）。建档路径调它的收益是「别白烧一个自动号」；
  // 编辑路径（update）也调，但那里没有自动号可省——收益只剩「错误码与字段级文案提前」。正确性从不靠这次预检：
  // 事务内的 FOR SHARE 锁读才是权威（坑 151：事务外预检与锁读之间单位可能被停用）。
  private async assertUnitExists(unitId: number, retained = false): Promise<void> {
    const unit = await this.prisma.unit.findUnique({
      where: { id: BigInt(unitId) },
      select: { name: true, status: true },
    });
    assertUnitUsable(unit, { retained });
  }

  // 品牌名校验已收口到 ProductInsertService.lockProductBrand（建档/编辑共用一份锁读 + 停用文案）
}
