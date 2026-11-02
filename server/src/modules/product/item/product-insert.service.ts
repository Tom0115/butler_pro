import { Injectable } from '@nestjs/common';
import { BRAND_STATUS, ERR } from '@butler/api-contracts';
import type { ProductStatus } from '@butler/api-contracts';
import type { Prisma } from '../../../generated/prisma-client/client.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import { guardDb, type DbGuardMap } from '../../../common/prisma/guard-db.js';
import { dec } from '../../../common/utils/money.js';
import type { JwtUserPayload } from '../../auth/auth.decorators.js';
import { InventoryService } from '../../inventory/stock/inventory.service.js';
import { lockBrandReference, type BrandLockDb } from '../brand/brand-reference.js';
import { disabledMessage } from '../master-data/master-data-name.js';
import { purchasePriceInput, toProductData } from './product-data.js';
import { assertCodeShape } from './product-code.js';
import { recordPriceHistory } from './product-price-history.js';
import {
  findDuplicates,
  loadDuplicateCandidates,
  type DuplicateCandidate,
  type DuplicateCheckOutcome,
} from './product-duplicate.js';

// 商品建档命令（3.1 / 5.4）：手工建档与 Excel 导入共用同一条事务内链路——品牌 FOR SHARE 锁读 → 防重判定 → 建行 → 期初库存（走库存服务）→ 价格历史首行。
// 收口动机（2026-11-02）：两份实现已漂移（导入只做强匹配、进货价权限过滤漏到价格历史），共用一份后新增建档入口结构上不会再漏掉某一步，口径改动只改这一处。
// 三条纪律：①事务由调用方提供（命令自身不开事务，导入靠它做行级独立事务）；②候选集可由调用方预载（导入一批只读一次，避免逐行全表扫）；③confirmed 只跳过「拦截」不跳过「判定」，命中照常回给调用方写审计。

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
  // true = 防重弹窗确认后重发：仍照查，命中只记录不拦截（留痕）；缺省 false = 命中即拦
  confirmed?: boolean;
  // 编辑场景排除自身（建档不传）
  excludeId?: number;
  // 调用方已预载的候选集（导入逐批复用）；缺省则在本事务内查一次
  candidates?: DuplicateCandidate[];
  // 弱匹配（仅同名）是否拦截：建档/编辑拦，导入不拦——批量里「同名不同规格」是常态，且导入结果表的确认出口只认强提示
  weakBlocks?: boolean;
  // 编码是不是系统自动分配的（true 跳过 P+数字保留段判定）：自动号本身就是保留段形态，判它等于废掉自动分配
  codeGenerated?: boolean;
}

export interface InsertProductResult {
  id: bigint;
  code: string;
  name: string;
  brandName: string | null;
  // 命中明细（level = none 时为空集），供调用方写审计
  duplicate: DuplicateCheckOutcome;
  // 命中且已确认放行 = 这次建档留过「疑似重复已确认」的痕
  confirmedHit: boolean;
}

// 两级防重文案按调用场景分口：建档/编辑的「仍要保存」措辞不同，判定逻辑不分叉
export const DUPLICATE_MESSAGES = {
  create: { strong: '已存在高度疑似重复的商品，请确认', weak: '已存在同名商品，请确认是否重复建档' },
  update: {
    strong: '已存在高度疑似重复的商品，请确认是否仍要保存',
    weak: '已存在同名商品，请确认是否仍要这样保存',
  },
} as const;

// 防重闸门（唯一实现）：returns 命中且被放行（需写审计）——confirmed 不跳过判定，所以「确认了什么」始终可追溯，而不是只留一个裸布尔
export function gateDuplicate(
  duplicate: DuplicateCheckOutcome,
  opts: { confirmed?: boolean; weakBlocks?: boolean },
  messages: { strong: string; weak: string },
): boolean {
  if (duplicate.level === 'none') return false;
  // 弱匹配只提示不拦（不抛错也不记为「已确认」）
  if (duplicate.level === 'weak' && opts.weakBlocks === false) return false;
  if (opts.confirmed) return true;
  throw new BizException(
    ERR.PRODUCT.DUPLICATE_SUSPECT,
    duplicate.level === 'strong' ? messages.strong : messages.weak,
    duplicate,
  );
}

// 审计留证：命中明细上限 5 条（同名商品可能成百，日志不跟着涨），另记总数与级别
export function duplicateHitsForLog(duplicate: DuplicateCheckOutcome) {
  return {
    duplicateLevel: duplicate.level,
    duplicateHitCount: duplicate.items.length,
    duplicateHits: duplicate.items.slice(0, 5).map((i) => ({ id: i.id, code: i.code, name: i.name })),
  };
}

// 品牌锁读（建档/编辑共用一份）：事务内 FOR SHARE 与改名/停用互斥，返回的规范化名既做引用校验也做防重键；retained = 沿用商品原品牌，停用放行（只拦新引用）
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

    // 品牌先锁：防重键要用规范化品牌名，且「读到启用 → 品牌被停用」的窗口由 FOR SHARE 关掉
    const brandName = input.brandId != null ? await lockProductBrand(tx, input.brandId) : null;

    const candidates = opts.candidates ?? (await loadDuplicateCandidates(tx, opts.excludeId));
    const duplicate = findDuplicates(candidates, {
      name: input.name,
      spec: input.spec ?? '',
      brandName: brandName ?? '',
    });
    const confirmedHit = gateDuplicate(duplicate, opts, DUPLICATE_MESSAGES.create);

    // 进货价收口只做一次：写库与价格历史吃同一个值——分开取会让历史行与档案分叉（价历史记的和落库的不一致）
    const purchase = purchasePriceInput(input.purchasePrice);

    const created = await guardDb(
      () =>
        tx.product.create({
          data: {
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
          },
          select: { id: true, code: true, name: true },
        }),
      {
        unique: { code: ERR.PRODUCT.CODE_EXISTS, message: `商品编码"${input.code}"已存在` },
        ...PRODUCT_FK_GUARD,
      },
    );

    if (input.initialQty != null && dec(input.initialQty).gt(0)) {
      await this.inventory.initStock(tx, {
        productId: Number(created.id),
        qty: input.initialQty,
        operatorId: Number(operator.sub),
      });
    }

    // 价格历史首行（from = null 表建档；进货价无权限/未填不落行，与写库同源）
    await recordPriceHistory(tx, created.id, operator.username, [
      { target: 'sale', from: null, to: input.salePrice },
      { target: 'purchase', from: null, to: purchase.purchasePrice ?? null },
    ]);

    return { ...created, brandName, duplicate, confirmedHit };
  }
}
