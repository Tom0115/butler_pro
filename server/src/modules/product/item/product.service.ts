import { Injectable } from '@nestjs/common';
import { AUTO_CODE_RESERVED_MESSAGE, BRAND_STATUS, ERR, LOG_ACTIONS, LOG_MODULES, UNIT_STATUS, isReservedAutoCode } from '@butler/api-contracts';
import type { ProductCreateDto, ProductDto, ProductUpdateDto, ProductUpdatePriceDto } from '@butler/api-contracts';
import { PrismaService } from '../../prisma/prisma.service.js';
import { InventoryService } from '../../inventory/stock/inventory.service.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import { guardDb } from '../../../common/prisma/guard-db.js';
import { dec, moneyText } from '../../../common/utils/money.js';
import { dupKeyOf } from './product-duplicate.js';
import { toProductData, purchasePriceInput, splitAliasColumn } from './product-data.js';
import { lockBrandReference, type BrandLockDb } from '../brand/brand-reference.js';
import { disabledMessage } from '../master-data/master-data-name.js';
import { recordPriceHistory } from './product-price-history.js';
import { nextAutoCode } from './product-code.js';
import { ProductQueryService } from './product-query.service.js';
import { OperationLogService } from '../../system/operation-log.service.js';
import { hasPermission, type JwtUserPayload } from '../../auth/auth.decorators.js';

/**
 * 商品写侧用例（REQUIREMENTS 3.1 / 5.4）：
 * - 建档防重两级提示（强=名称+规格+品牌全同 / 弱=仅同名），confirmed=false 时拦截（读侧 ProductQueryService）
 * - 编辑时查重（2026-10-25，REQUIREMENTS 3.1）：身份键变更才比对 + 排除自身 + confirmed 重发（防重逻辑与建档同源）
 * - 编码任意字符组合；留空自动分配 P + 顺序号（P1001 起，计数器只增不退），唯一性由 DB unique + guardDb 兜底（规则 B7）
 * - 进货价写侧只认 product.cost（铁律 12，过滤在 product-data.ts）；期初库存随建档事务走库存服务（规则 B1）
 * - 删除保护：有库存/有流水不可删，只能停用（规则 D2）；检查后的并发引用由 FK 兜成 409
 */

@Injectable()
export class ProductService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly inventory: InventoryService,
    private readonly opLog: OperationLogService,
    private readonly query: ProductQueryService,
  ) {}

  // ---------------- 建档 ----------------

  async create(dto: ProductCreateDto, operator: JwtUserPayload, ip: string): Promise<ProductDto> {
    // unit/category 先行校验：给出比 FK 兜底更精准的字段级报错
    await this.assertUnitExists(dto.unitId);
    if (dto.categoryId != null) await this.assertCategoryExists(dto.categoryId);

    // 编码"留空即自动"（2026-10-31，REQUIREMENTS 5.4）：留空 = 计数器原子取号，产出
    // `P` + 顺序号（P1001、P10000…）。取号在**业务事务之外**：放进事务会让计数器行锁
    // 持有到 commit，并发建档被串行化（order-no.ts 文件头有实测口径）。代价是允许跳号
    // ——编码不承载连续性语义。
    //
    // 不再有"撞号重跑整笔事务"这条路径（同日删除）：`P`+数字是保留段、手填被契约拒，
    // 自动号与手填码结构上撞不到；剩下的 CODE_EXISTS 只可能来自绕过契约直接写库的脏数据，
    // 那种情况下重试只会把号白白烧掉，直接报错更诚实。
    const assignCode = dto.code == null;
    const code = assignCode ? await nextAutoCode(this.prisma) : dto.code!;
    const row = await this.insertProduct(dto, operator, code);
    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.PRODUCT,
      action: LOG_ACTIONS.PRODUCT_CREATE,
      targetId: row.id,
      targetDesc: `商品 ${row.name}（${row.code}）`,
      // confirmed=true = 建档防重弹窗确认后放行（3.1 要求留痕）
      detail: {
        ...(dto.confirmed ? { duplicateConfirmed: true } : {}),
        ...(dto.initialQty != null ? { initialQty: dto.initialQty } : {}),
        // 自动分配的编码进审计：前缀 P 只证明"当前是占位号"，用户后来改成手填码
        // 就看不出当初是系统给的了，这条日志是"创建时系统分配"的唯一痕迹
        ...(assignCode ? { codeAutoAssigned: true } : {}),
      },
      ip,
    });
    return this.query.detail(Number(row.id), operator);
  }

  // 建档事务本身（create 负责取号，这里只管一次建档事务）
  private async insertProduct(dto: ProductCreateDto, operator: JwtUserPayload, code: string) {
    return this.prisma.$transaction(async (tx) => {

      // 品牌存在性/停用校验（事务内 FOR SHARE 锁读，与改名/停用互斥）。单次读取：返回的
      // 规范化名直接用于下面防重比对，避免事务外再读一次（P2 收口，消除 check-then-act 窗口）
      const brandName = dto.brandId ? await this.brandNameOf(tx, dto.brandId) : null;

      // 防重后端兜底（事务内判定，brandName 复用上面同一次锁读结果；details 供前端复用确认弹窗）
      if (!dto.confirmed) {
        const dup = await this.query.duplicateCheck({
          name: dto.name,
          spec: dto.spec ?? '',
          brandName: brandName ?? '',
        });
        if (dup.level !== 'none') {
          throw new BizException(
            ERR.PRODUCT.DUPLICATE_SUSPECT,
            dup.level === 'strong'
              ? '已存在高度疑似重复的商品，请确认'
              : '已存在同名商品，请确认是否重复建档',
            dup,
          );
        }
      }

      const created = await guardDb(
        () =>
          tx.product.create({
            data: {
              ...toProductData({
                code,
                name: dto.name,
                aliases: dto.aliases,
                spec: dto.spec,
                categoryId: dto.categoryId ?? null,
                brandId: dto.brandId ?? null,
                unitId: dto.unitId,
                salePrice: dto.salePrice,
                minStock: dto.minStock ?? null,
                maxStock: dto.maxStock ?? null,
                status: dto.status,
                remark: dto.remark,
              }),
              ...purchasePriceInput(dto.purchasePrice, operator),
              creatorId: BigInt(operator.sub),
            },
          }),
        {
          unique: { code: ERR.PRODUCT.CODE_EXISTS, message: '商品编码已存在，请刷新编码后重试' },
          fk: { code: ERR.PRODUCT.UNIT_NOT_FOUND, message: '所选单位/分类/品牌不存在或已被删除，请刷新后重试' },
        },
      );
      if (dto.initialQty != null && dec(dto.initialQty).gt(0)) {
        await this.inventory.initStock(tx, {
          productId: Number(created.id),
          qty: dto.initialQty,
          operatorId: Number(operator.sub),
        });
      }
      // 价格历史首行（from = null 表建档；进货价无权限/未填不落行）
      await recordPriceHistory(tx, created.id, operator.username, [
        { target: 'sale', from: null, to: dto.salePrice },
        { target: 'purchase', from: null, to: dto.purchasePrice ?? null },
      ]);
      return created;
    });
  }

  // ---------------- 编辑 ----------------

  // 只收 dto（2026-10-29）：id 在 `ProductUpdateSchema` 里（必填五件之一），签名再单列一个 id
  // 就是同一个值两个来源——改一处漏一处编译器也不报（结构化类型允许对象多带字段）。
  async update(dto: ProductUpdateDto, operator: JwtUserPayload, ip: string): Promise<ProductDto> {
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
    // 编辑的保留段语义（2026-11-01）：编辑契约不拦保留段（自动分配的商品编码就是 P+数字，
    // 回传原码必须放行），但「把编码改成另一个 P+数字」要拒——否则等于让用户伪造一条
    // 长得像系统号的码。dto.code 已被契约 transform 归一（剥不可见 + trim），与 before.code
    // 直接比较即可判"是否改了"。
    if (dto.code !== before.code && isReservedAutoCode(dto.code)) {
      throw new BizException(ERR.VALIDATION.FAILED, AUTO_CODE_RESERVED_MESSAGE);
    }
    // 差量语义（2026-10-24 契约收敛）：undefined = 不改动，显式 null/[] = 清空。
    // 先把 dto 与库内现值合并成全量终态，再走 toProductData（与手工建档/导入同一映射），
    // searchText 随终态重建；undefined 字段不参与覆盖。
    const brandIdFinal =
      dto.brandId !== undefined ? dto.brandId : before.brandId != null ? Number(before.brandId) : null;
    // 品牌/单位引用只拦"换绑到停用档案"（沿用原值放行）；分类无启停态，仅存在性校验。
    // 品牌名不再在事务外预读：换绑时在事务内 FOR SHARE 锁读一次，同一名字既做引用校验
    // 又做编辑查重（下方 identityKeyChanged），消除"事务外查快照 + 事务内再查一次"的双读窗口
    const unitChanged = BigInt(dto.unitId) !== before.unitId;
    await this.assertUnitExists(dto.unitId, !unitChanged);
    // 单位是库存度量衡（2026-10-08 定稿）：有库存或流水的商品换单位 = 存量数量语义
    // 静默漂移，拦截；需要换单位请先清零库存走调整，或新建商品
    if (unitChanged) {
      const [stock, records] = await Promise.all([
        this.prisma.inventory.count({ where: { productId: BigInt(dto.id), qty: { not: 0 } } }),
        this.prisma.inventoryRecord.count({ where: { productId: BigInt(dto.id) }, take: 1 }),
      ]);
      if (stock > 0 || records > 0) {
        throw new BizException(
          ERR.PRODUCT.HAS_STOCK,
          '商品已有库存或出入库流水，单位不可修改；请先清零库存走调整，或新建商品',
        );
      }
    }
    if (dto.categoryId != null) await this.assertCategoryExists(dto.categoryId);

    // 合并终态（dto 覆盖非 undefined 项，其余取库内现值；类型还原：bigint→number、
    // Decimal→string、逗号串→别名数组）——差量契约下 toProductData 必须吃终态而非 dto
    const aliasesFinal = dto.aliases !== undefined ? dto.aliases : splitAliasColumn(before.aliases);
    const minStockFinal = dto.minStock !== undefined ? dto.minStock : before.minStock != null ? before.minStock.toString() : null;
    const maxStockFinal = dto.maxStock !== undefined ? dto.maxStock : before.maxStock != null ? before.maxStock.toString() : null;
    if (
      minStockFinal != null &&
      maxStockFinal != null &&
      dec(minStockFinal).gt(dec(maxStockFinal))
    ) {
      // 契约 refine 只看得见 dto 内的两值；差量下「传一半 + 库里另一半」要在此复检
      throw new BizException(ERR.VALIDATION.FAILED, '库存下限不能大于上限');
    }

    // 编辑时查重（REQUIREMENTS 3.1，2026-10-25）：身份键（名称|规格|品牌，与建档同一
    // dupKey 规范化口径）任一变化才比对——身份键未变的编辑（如仅改价）不触发，避免
    // 历史遗留的重复品每次编辑都被骚扰；候选排除自身；confirmed=true = 弹窗确认后重发。
    // 判定在此处（事务外、无需读品牌名）：换绑到别的品牌（含清空）必然变化——品牌名全局
    // 唯一，不同 id 名字必不同；否则按 name+spec+当前品牌名比对。真正的查重挪进事务内
    // （见下 $transaction），复用同一次 FOR SHARE 锁读出的品牌名，避免品牌双读。
    const specFinal = dto.spec !== undefined ? dto.spec : before.spec;
    const brandChanging =
      dto.brandId !== undefined &&
      (dto.brandId === null ? before.brandId != null : BigInt(dto.brandId) !== before.brandId);
    const identityKeyChanged =
      brandChanging ||
      dupKeyOf(dto.name, specFinal, before.brand?.name ?? null) !==
        dupKeyOf(before.name, before.spec, before.brand?.name ?? null);

    const row = await guardDb(
      () =>
        this.prisma.$transaction(async (tx) => {
          // 品牌单次 FOR SHARE 锁读（换绑/沿用都在此）：名字既做引用合法性校验，也用于
          // 下面编辑查重（identityKeyChanged 时）。方案 A 后品牌名不再进 search_text，
          // 沿用原品牌 retained 放行停用；改名与建档/编辑无 searchText 交叉
          const brandNameFinal =
            brandIdFinal != null
              ? await this.brandNameOf(tx, brandIdFinal, BigInt(brandIdFinal) === before.brandId)
              : null;
          if (!dto.confirmed && identityKeyChanged) {
            const dup = await this.query.duplicateCheck(
              { name: dto.name, spec: specFinal ?? '', brandName: brandNameFinal ?? '' },
              dto.id,
            );
            if (dup.level !== 'none') {
              throw new BizException(
                ERR.PRODUCT.DUPLICATE_SUSPECT,
                dup.level === 'strong'
                  ? '已存在高度疑似重复的商品，请确认是否仍要保存'
                  : '已存在同名商品，请确认是否仍要这样保存',
                dup,
              );
            }
          }
          // 乐观锁 CAS（2026-10-31，与品牌/单位/分类同口径）：复合 where {id, version} 命中
          // 才写且 version 自增，并在同一语句里把改后的行带回（PG RETURNING）——"写+再查"的
          // 回读窗口会把审计 after 记成别人写进去的值。空数组二义：行已删（NOT_FOUND）或
          // version 陈旧（并发改动），随后回查区分。
          const rows = await tx.product.updateManyAndReturn({
            where: { id: BigInt(dto.id), version: dto.version },
            data: {
              ...toProductData({
                code: dto.code,
                name: dto.name,
                aliases: aliasesFinal,
                spec: specFinal,
                categoryId:
                  dto.categoryId !== undefined
                    ? dto.categoryId
                    : before.categoryId != null
                      ? Number(before.categoryId)
                      : null,
                brandId: brandIdFinal,
                unitId: dto.unitId,
                salePrice: dto.salePrice,
                minStock: minStockFinal,
                maxStock: maxStockFinal,
                status: dto.status !== undefined ? dto.status : before.status,
                remark: dto.remark !== undefined ? dto.remark : before.remark,
              }),
              ...purchasePriceInput(dto.purchasePrice, operator),
              version: { increment: 1 },
            },
          });
          const updated = rows[0];
          if (!updated) {
            const exists = await tx.product.findUnique({
              where: { id: BigInt(dto.id) },
              select: { id: true },
            });
            if (!exists) {
              throw new BizException(ERR.PRODUCT.NOT_FOUND, '商品不存在或已被删除');
            }
            throw new BizException(
              ERR.PRODUCT.VERSION_CONFLICT,
              '该商品已被他人修改，请刷新后重试',
            );
          }
          // 价格历史：表单改价与行内改价同口径收口（数值未变不落行；清空不落行见收口注释）
          await recordPriceHistory(tx, updated.id, operator.username, [
            { target: 'sale', from: before.salePrice.toString(), to: dto.salePrice },
            {
              target: 'purchase',
              from: before.purchasePrice != null ? before.purchasePrice.toString() : null,
              to: dto.purchasePrice ?? null,
            },
          ]);
          return updated;
        }),
      {
        unique: { code: ERR.PRODUCT.CODE_EXISTS, message: '商品编码已存在' },
        // 不再映射 notFound（P2025）：写语句改成 updateManyAndReturn 后"行不存在"不抛错而是
        // 返回空数组，二义已在上面的回查里分派成 NOT_FOUND / VERSION_CONFLICT
        fk: { code: ERR.PRODUCT.UNIT_NOT_FOUND, message: '所选单位/分类/品牌不存在或已被删除，请刷新后重试' },
      },
    );

    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.PRODUCT,
      action: LOG_ACTIONS.PRODUCT_UPDATE,
      targetId: row.id,
      targetDesc: `商品 ${row.name}（${row.code}）`,
      detail: {
        // confirmed=true = 编辑防重弹窗确认后放行（3.1 要求留痕，同建档）
        ...(dto.confirmed ? { duplicateConfirmed: true } : {}),
        // 全字段审计（2026-11-01）：此前只记 code/name/salePrice/status，改规格/别名/分类/
        // 单位/品牌/库存上下限/备注在日志里完全无痕——历史单据行的快照对不上却查不出何时改的。
        // purchasePrice 不进这里：进货价是字段级权限字段（铁律 12），其变更已由
        // recordPriceHistory 单独落价格历史，避免把成本价漏进通用审计的读侧。
        before: {
          code: before.code,
          name: before.name,
          spec: before.spec,
          aliases: before.aliases,
          categoryId: before.categoryId != null ? Number(before.categoryId) : null,
          brandId: before.brandId != null ? Number(before.brandId) : null,
          unitId: Number(before.unitId),
          minStock: before.minStock != null ? before.minStock.toString() : null,
          maxStock: before.maxStock != null ? before.maxStock.toString() : null,
          salePrice: before.salePrice.toString(),
          status: before.status,
          remark: before.remark,
        },
        after: {
          code: row.code,
          name: row.name,
          spec: row.spec,
          aliases: row.aliases,
          categoryId: row.categoryId != null ? Number(row.categoryId) : null,
          brandId: row.brandId != null ? Number(row.brandId) : null,
          unitId: Number(row.unitId),
          minStock: row.minStock != null ? row.minStock.toString() : null,
          maxStock: row.maxStock != null ? row.maxStock.toString() : null,
          salePrice: row.salePrice.toString(),
          status: row.status,
          remark: row.remark,
        },
      },
      ip,
    });
    return this.query.detail(Number(row.id), operator);
  }

  // ---------------- 单品快速改价（列表行内） ----------------

  /**
   * 零售店主路径（REQUIREMENTS 3.1，2026-09-24）：售价/进货价至少一项，值未变的字段不写；
   * 契约已锁形态与 > 0，moneyText 收口 canonical 两位后落库。进货价为字段级权限
   * （路由 Guard 只挂 product.manage，含进货价目标在此二次校验 product.cost，铁律 12）。
   * 成本四件套为流水推导结果（铁律 9），改价永不触碰。
   */
  async updatePrice(
    dto: ProductUpdatePriceDto,
    operator: JwtUserPayload,
    ip: string,
  ): Promise<ProductDto> {
    if (dto.purchasePrice != null && !hasPermission(operator, 'product.cost')) {
      throw new BizException(ERR.AUTH.FORBIDDEN, '无进货价管理权限，不能修改进货价');
    }
    const before = await this.prisma.product.findUnique({
      where: { id: BigInt(dto.id) },
      select: { code: true, name: true, salePrice: true, purchasePrice: true },
    });
    if (!before) {
      throw new BizException(ERR.PRODUCT.NOT_FOUND, '商品不存在或已被删除');
    }

    const saleFrom = moneyText(before.salePrice.toString());
    const purchaseFrom =
      before.purchasePrice != null ? moneyText(before.purchasePrice.toString()) : null;
    const data: { salePrice?: string; purchasePrice?: string } = {};
    if (dto.salePrice != null && dto.salePrice !== saleFrom) data.salePrice = moneyText(dto.salePrice);
    if (dto.purchasePrice != null && dto.purchasePrice !== purchaseFrom) {
      data.purchasePrice = moneyText(dto.purchasePrice);
    }
    if (data.salePrice != null || data.purchasePrice != null) {
      const row = await guardDb(
        () =>
          this.prisma.$transaction(async (tx) => {
            // version 只自增、不做 CAS（2026-10-31）：行内改价拿的列表行可能已经很久，
            // 用它当锁会把"刚被别人改过名字"变成"你的改价保存不了"。自增的意义在于：
            // 谁在这一刻开着编辑表单，保存时必然撞 PRODUCT_VERSION_CONFLICT，不会把这次
            // 改价连同价格历史一起静默盖掉。
            const updated = await tx.product.update({
              where: { id: BigInt(dto.id) },
              data: { ...data, version: { increment: 1 } },
            });
            await recordPriceHistory(tx, updated.id, operator.username, [
              { target: 'sale', from: saleFrom, to: dto.salePrice ?? null },
              { target: 'purchase', from: purchaseFrom, to: dto.purchasePrice ?? null },
            ]);
            return updated;
          }),
        {
          notFound: { code: ERR.PRODUCT.NOT_FOUND, message: '商品不存在或已被删除' },
        },
      );
      // 改价留痕（REQUIREMENTS 178）：before/after 全量可追溯
      await this.opLog.log({
        userId: BigInt(operator.sub),
        username: operator.username,
        module: LOG_MODULES.PRODUCT,
        action: LOG_ACTIONS.PRODUCT_UPDATE_PRICE,
        targetId: row.id,
        targetDesc: `商品改价 ${row.name}（${row.code}）`,
        detail: {
          before: { salePrice: saleFrom, purchasePrice: purchaseFrom },
          after: {
            salePrice: moneyText(row.salePrice.toString()),
            purchasePrice: row.purchasePrice != null ? moneyText(row.purchasePrice.toString()) : null,
          },
        },
        ip,
      });
    }
    return this.query.detail(dto.id, operator);
  }

  // ---------------- 删除 ----------------

  async delete(id: number, operator: JwtUserPayload, ip: string) {
    const [row, recordCount, inv] = await Promise.all([
      this.prisma.product.findUnique({
        where: { id: BigInt(id) },
        select: { name: true, code: true },
      }),
      this.prisma.inventoryRecord.count({
        where: { productId: BigInt(id) },
      }),
      this.prisma.inventory.findUnique({
        where: { productId: BigInt(id) },
        select: { qty: true },
      }),
    ]);
    if (!row) {
      throw new BizException(ERR.PRODUCT.NOT_FOUND, '商品不存在或已被删除');
    }
    if (recordCount > 0) {
      throw new BizException(
        ERR.PRODUCT.IN_USE,
        '商品已有出入库流水或单据记录，不可删除；可停用',
      );
    }
    if (inv && dec(inv.qty).gt(0)) {
      throw new BizException(ERR.PRODUCT.HAS_STOCK, '商品仍有库存，不可删除；可停用');
    }

    await this.prisma.$transaction(async (tx) => {
      await this.inventory.purgeZeroStock(tx, [BigInt(id)]);
      await guardDb(
        () => tx.product.delete({ where: { id: BigInt(id) } }),
        {
          notFound: { code: ERR.PRODUCT.NOT_FOUND, message: '商品不存在或已被删除' },
          // 检查与删除之间并发出入库/开单：FK RESTRICT 在此兜成 409（B7：引用性交给 DB）
          fk: { code: ERR.PRODUCT.IN_USE, message: '商品已被单据引用，无法删除；可停用' },
        },
      );
    });

    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.PRODUCT,
      action: LOG_ACTIONS.PRODUCT_DELETE,
      targetId: BigInt(id),
      targetDesc: `商品 ${row.name}（${row.code}）`,
      ip,
    });
    return { success: true as const };
  }

  // ---------------- 私有 ----------------

  /**
   * unitId 存在性校验：拦截"单位刚被删除/停用、表单仍持旧值"的提交（字段级报错；FK 兜底为泛化 409）。
   * retained = 沿用商品现值：停用单位的历史引用不受影响，仅拦新引用（5.6 同构规则）
   */
  private async assertUnitExists(unitId: number, retained = false): Promise<void> {
    const unit = await this.prisma.unit.findUnique({
      where: { id: BigInt(unitId) },
      select: { id: true, name: true, status: true },
    });
    if (!unit) {
      throw new BizException(ERR.PRODUCT.UNIT_NOT_FOUND, '所选单位不存在或已被删除，请重新选择');
    }
    if (unit.status === UNIT_STATUS.DISABLED && !retained) {
      // 文案单源（2026-10-26）：与品牌停用/导入行级反馈同一份 disabledMessage
      throw new BizException(ERR.PRODUCT.UNIT_DISABLED, disabledMessage('单位', unit.name));
    }
  }

  // categoryId 存在性校验：拦截"分类刚被删除、表单仍持旧 id"的提交（未分类 = null 不校验）
  private async assertCategoryExists(categoryId: number): Promise<void> {
    const category = await this.prisma.category.findUnique({
      where: { id: BigInt(categoryId) },
      select: { id: true },
    });
    if (!category) {
      throw new BizException(ERR.PRODUCT.CATEGORY_NOT_FOUND, '所选分类不存在或已被删除，请重新选择');
    }
  }

  // 品牌名校验（存在性即校验，不存在直接 409；停用仅拦新引用）。事务内调用时经 FOR SHARE
  // 与改名事务的 FOR UPDATE 互斥（仅剩引用合法性/停用语义，方案 A 后名字不再进 searchText）；
  // 事务外调用（编辑查重比对）等价一次性读。返回值供建档/编辑查重的品牌名比对使用
  private async brandNameOf(
    db: BrandLockDb,
    brandId: number,
    retained = false,
  ): Promise<string | null> {
    const brand = await lockBrandReference(db, BigInt(brandId));
    if (!brand) throw new BizException(ERR.PRODUCT.BRAND_NOT_FOUND, '所选品牌不存在');
    if (brand.status === BRAND_STATUS.DISABLED && !retained) {
      throw new BizException(ERR.PRODUCT.BRAND_DISABLED, disabledMessage('品牌', brand.name));
    }
    return brand.name;
  }
}
