import { z } from 'zod';
import { dec } from '@butler/money-kernel';
import { defineEndpoint } from '../core/endpoint.js';
import { PageQuerySchema, PageResultSchema } from '../core/pagination.js';
import { moneyDtoSchema, moneyInputSchema, quantityDtoSchema, quantityInputSchema } from '../core/money-field.js';
import {
  foldFullwidth,
  hasSearchableChar,
  IDENTIFIER_CHARSET_MESSAGE,
  isIdentifierCharset,
  nullableTextAreaField,
  nullableTextField,
  requiredTextField,
  searchKeyword,
  stripInvisible,
} from '../core/text-field.js';
import { countField, idField, idListField, nullableIdField, optionalIdField, versionField } from '../core/number-field.js';
import { TEXT_LIMITS } from '../core/text-limits.js';
import {
  BatchStatusResultSchema,
  type BatchStatusResult,
} from '../core/batch-result.js';

// 商品管理契约（REQUIREMENTS 3.1 / 5.4）：搜索走 search_text 多关键词 AND 全命中（5.4）；进货价按角色过滤（铁律 12）；品牌联想/随手建与单位下拉的契约在 master-data/ 域（brand.ts / unit.ts）；文件内段序（backend.md 约定）：常量 → DTO（读）→ 查询 → 保存 → 端点；无移动加权成本体系（avgCost/lastCostPrice/lastPurchaseDate 等字段不存在），进货价为纯人工维护字段。

/** 商品状态（封闭小集合，DB 层 Prisma enum） */
export const PRODUCT_STATUS = {
  ENABLED: 'enabled',
  DISABLED: 'disabled',
} as const;

export type ProductStatus = (typeof PRODUCT_STATUS)[keyof typeof PRODUCT_STATUS];

/** 商品状态中文映射（跨端展示：前端标签/文案 + 服务端操作日志描述） */
export const PRODUCT_STATUS_NAMES: Record<ProductStatus, string> = {
  enabled: '启用',
  disabled: '停用',
};

// 单次批量操作的 id 上限：契约与服务端同源（zod 拦截），前端据此在提交前禁用并提示分批，
// 不让用户等到整批 400 才发现（跨页勾选很容易超过）。
export const PRODUCT_BATCH_IDS_MAX = 200;

// 状态 wire 枚举全包只此一份（导出供 inventory.ts 复用）：本文件五处引用同一实例
export const productStatusSchema = z.enum([PRODUCT_STATUS.ENABLED, PRODUCT_STATUS.DISABLED]);

// ---------------- DTO（读） ----------------

export const ProductDtoSchema = z.object({
  id: idField(),
  code: z.string(),
  name: z.string(),
  aliases: z.array(z.string()), // 别名数组（DB 逗号分隔存储，接口层拆分）
  categoryId: idField().nullable(),
  categoryName: z.string().nullable(),
  brandId: idField().nullable(),
  brandName: z.string().nullable(),
  spec: z.string().nullable(),
  unitId: idField(),
  unitName: z.string(),
  salePrice: moneyDtoSchema(),
  minStock: moneyDtoSchema().nullable(),
  maxStock: moneyDtoSchema().nullable(),
  status: productStatusSchema,
  // 乐观锁令牌：编辑表单装载时取走、保存时回传；与品牌/单位/分类同口径；CAS 未命中 → PRODUCT_VERSION_CONFLICT（「已被他人修改，请刷新后重试」）；行内改价/批量操作不用它做 CAS，但都会把它 +1，所以只读列表的旧行不能当锁用。
  version: versionField(),
  remark: z.string().nullable(),
  /** 档案进货价（人工维护的参考价；2026-11-02 起全员可见可写，不再按权限置空） */
  purchasePrice: moneyDtoSchema().nullable(),
  // 库存与成本可见性：实时库存可负（负库存放开后负数 = 待补录入库信号）——必须用带符号数量 DTO，非负 canonical 校验会让一条负库存品炸掉整个列表响应（坑 64）。
  qty: quantityDtoSchema().nullable(),
  createdAt: z.string(),
  // 期初归档（编辑页只读展示；列表不返回）
  /** 期初库存：来源 = INIT 流水（库存真相在流水，不在商品表）；详情端点恒返回（无流水即 0.00，建档填 0 与没填同义），列表端点不返回该字段 */
  initialQty: moneyDtoSchema().optional(),
});

export type ProductDto = z.infer<typeof ProductDtoSchema>;

export const ProductIdSchema = z.object({ id: idField() });

export type ProductIdDto = z.infer<typeof ProductIdSchema>;

/** 删除入参：与品牌/单位/分类同口径要带版本令牌——A 编辑、B 拿着旧版本删除时 B 拿到版本冲突（可刷新后重试），而不是把 A 刚保存的内容连同商品一起删掉 */
export const ProductDeleteSchema = z.object({ id: idField(), version: versionField() });
export type ProductDeleteDto = z.infer<typeof ProductDeleteSchema>;

// ---------------- 查询 ----------------

export const PRODUCT_STOCK_FILTER = {
  IN: 'in',
  ZERO: 'zero',
  NEGATIVE: 'negative',
} as const;

export type ProductStockFilter =
  (typeof PRODUCT_STOCK_FILTER)[keyof typeof PRODUCT_STOCK_FILTER];

export const ProductListQuerySchema = PageQuerySchema.extend({
  /** 多关键词，空格分隔（'zt nxb 63'），服务端分词后 AND 全命中 */
  keywords: searchKeyword(),
  categoryId: optionalIdField(),
  /** 未分类（category_id 为空）；与 categoryId 互斥，同时给时以 uncategorized 优先 */
  uncategorized: z.boolean().optional(),
  brandId: optionalIdField(),
  /** 库存过滤：in = 有库存（qty > 0）；zero = 零库存（无库存记录或 qty = 0，不含负库存）；negative = 负库存（qty < 0） */
  stock: z
    .enum([PRODUCT_STOCK_FILTER.IN, PRODUCT_STOCK_FILTER.ZERO, PRODUCT_STOCK_FILTER.NEGATIVE])
    .optional(),
  status: productStatusSchema.optional(),
});

export type ProductListQuery = z.infer<typeof ProductListQuerySchema>;

// 开单候选专用搜索：只取前 limit 条、不返回 total；字段只保留开单选商品需要的列
export const ProductSuggestQuerySchema = z.object({
  keywords: searchKeyword(50).refine((v) => (v ?? '').trim().length > 0, {
    message: '请输入商品关键字',
    path: ['keywords'],
  }),
  limit: z.coerce
    .number({ message: '候选条数须为数字' })
    .int('候选条数须为整数')
    .min(1, '候选条数至少 1 条')
    .max(50, '候选条数最多 50 条')
    .default(20),
});

export const ProductSuggestItemDtoSchema = z.object({
  id: idField(),
  code: z.string(),
  name: z.string(),
  spec: z.string().nullable(),
  brandName: z.string().nullable(),
  unitName: z.string(),
  salePrice: moneyDtoSchema(),
  purchasePrice: moneyDtoSchema().nullable(),
  qty: quantityDtoSchema().nullable(),
  status: productStatusSchema,
});

export const ProductSuggestResultSchema = z.object({
  list: z.array(ProductSuggestItemDtoSchema),
  hasMore: z.boolean(),
});

export type ProductSuggestQuery = z.infer<typeof ProductSuggestQuerySchema>;
export type ProductSuggestItemDto = z.infer<typeof ProductSuggestItemDtoSchema>;
export type ProductSuggestResult = z.infer<typeof ProductSuggestResultSchema>;

export const ProductPriceRefsQuerySchema = z.object({
  productIds: idListField({ max: PRODUCT_BATCH_IDS_MAX, emptyMessage: '至少传一个商品' }),
});

export const ProductPriceRefDtoSchema = z.object({
  productId: idField(),
  salePrice: moneyDtoSchema(),
  purchasePrice: moneyDtoSchema().nullable(),
});

export const ProductPriceRefsResultSchema = z.object({
  list: z.array(ProductPriceRefDtoSchema),
});

export type ProductPriceRefsQuery = z.infer<typeof ProductPriceRefsQuerySchema>;
export type ProductPriceRefDto = z.infer<typeof ProductPriceRefDtoSchema>;
export type ProductPriceRefsResult = z.infer<typeof ProductPriceRefsResultSchema>;

// ---------------- 防重两级提示（3.1 建档防重） ----------------
// 唯一性由数据库唯一索引兜住（products.dup_key = 名称+规格+品牌 的规范化拼接）：撞了返回 PRODUCT_NAME_DUPLICATED，
// details 里带占用该键的那条商品（id/code/name/spec/brandName/status），前端据此引导「去编辑已有商品」。
// 没有预检端点——/product/duplicate-check 已于 2026-11-02 删除，键的算法属服务端内部实现（product-duplicate.ts 的 dupKeyOf）。

// ---------------- 保存 ----------------

// 基础对象不带 refine：含 refinement 的 object schema 上 .omit()/.pick()/.partial()/.merge() 与「覆盖已有键的 .extend()」都会在运行期抛错（类型层放行，坑 ⑧）；加新键的 extend 与 .safeExtend() 不受影响，min<=max 校验通过 minMaxRefine 在各最终 schema 上统一追加

// 别名条目与数组护栏只此一份：保存（default []）与编辑差量（optional）共用同一实例；条目先卫生（剥不可见字符 + trim）再校验（text-field 同一字符集）
const aliasesSchema = z
  .array(
    requiredTextField('别名', 50, { minMessage: '别名不能为空' }).refine(
      (s) => !s.includes(','),
      '别名不能包含逗号',
    ),
  )
  .max(20, '别名最多 20 个')
  // DB 侧 aliases 是 VarChar(500) 的逗号拼接串（product-data.ts join(',')）：单条 50 × 20 条 + 19 个逗号最多 1019 字符，不在契约层拦住就会落库 PG 22001
  .refine((arr) => Array.from(arr.join(',')).length <= 500, '别名总长度最长 500 个字符');

// 自动编码保留段：`P` + 纯数字是服务端分配的占位号，手填与导入一律拒绝；大小写不敏感（lower(code) 唯一索引 products_code_lower_key 把 p/P 视为同码，只拦大写等于留了 p1001 这个后门）；前缀让「这条码是系统给的」自证，不额外存 code_auto 列（用户改成真码前缀自然消失）。
export const AUTO_CODE_PREFIX = 'P';
export const AUTO_CODE_RESERVED_PATTERN = /^P\d+$/i;
export const AUTO_CODE_RESERVED_MESSAGE = `以 ${AUTO_CODE_PREFIX} 开头的纯数字是系统自动编码，请换一个`;

// 商品编码「留空即自动」（REQUIREMENTS 5.4）：新建时留空 = 服务端分配 P + 顺序号（P1001、P10000…），空串按「未填」处理（表单清空输入框就是留空的自然表达，不该报「请输入商品编码」）；填写则仍是任意字符组合，唯一性由 code 唯一索引 + guardDb 兜底；编辑仍必填——改档不许把编码丢空

// 编码输入归一（严格归一化）：编码是身份，只做两类「不携带信息差异」的等价变换、其余一律拒（交给 codeIssue），不做「猜用户想要什么」——① 空白形态统一：制表/换行/垂直制表/换页与全角空格 U+3000 → 半角空格，必须先替换再剥不可见，否则制表会被 stripInvisible 删掉、A 与 B 静默粘成一个词（坑 145 同源）；② 全角段 U+FF01–U+FF5E 转半角（Ａ→A、－→-、（）——编码的规范形式是 ASCII，Ａ－１ 与 A-1 必须是同一个码，只转字母数字会留下「字母转了、标点没转」的分裂；再做 NFC、剥不可见、两端 trim，内部空白保留、留给字符集白名单拒（文案才说得出「不能含空格」）；于是全角 Ｐ1001 到这里已是 P1001，随后被保留段规则拒（不是被静默当成系统号建出来）；口径见 docs/conventions/backend.md
const CODE_WHITESPACE_RE = /[\t\n\r\v\f\u3000]/g;

export function normalizeCodeInput(raw: string): string {
  return foldFullwidth(stripInvisible(raw.normalize('NFC').replace(CODE_WHITESPACE_RE, ' '))).trim();
}

// 编码形态判定：三条规则按「用户最容易改」的顺序只报第一条；表单 refine 与导入行内校验共用这一份，避免两边口径/文案漂移（导入要逐行失败，整批拒会让一行坏码毁掉整个导入文件）
export const CODE_SPACE_MESSAGE = '不能包含空格';
export const CODE_NEEDS_CHAR_MESSAGE = '至少要有一个字母、数字或汉字';

export function codeIssue(s: string): string | null {
  if (/\s/.test(s)) return CODE_SPACE_MESSAGE;
  if (!isIdentifierCharset(s)) return IDENTIFIER_CHARSET_MESSAGE;
  if (!hasSearchableChar(s)) return CODE_NEEDS_CHAR_MESSAGE;
  return null;
}

// 保留段判定统一走归一形态：调用方传原始输入即可，别各自拿正则裸判（零宽会漏）
export function isReservedAutoCode(raw: string): boolean {
  return AUTO_CODE_RESERVED_PATTERN.test(normalizeCodeInput(raw));
}

// 编码文本基座：归一 + 长度 + 形态判定（禁空白 / 字符集 / 至少一个字母数字汉字）；「新建可省 / 编辑必填」在其上分叉——空串在这里放过，空语义由上层判（新建=自动分配、编辑=必填），否则「请输入商品编码」会被「至少要有一个字符」顶掉
const codeText = z
  .string()
  .transform(normalizeCodeInput)
  .pipe(
    z
      .string()
      .max(32, '商品编码最长 32 位')
      .superRefine((s, ctx) => {
        if (s === '') return;
        const issue = codeIssue(s);
        if (issue) ctx.addIssue({ code: 'custom', message: `商品编码${issue}` });
      }),
  );

const requiredCodeField = codeText
  .pipe(z.string().min(1, '请输入商品编码'))
  .refine((s) => !isReservedAutoCode(s), AUTO_CODE_RESERVED_MESSAGE);

// 编辑编码：必填 + 字符集 + 长度，但不拦保留段——自动分配的商品其编码正是 P+数字，编辑回传原码会被上面的保留段 refine 误杀、导致自动码商品完全无法编辑；编辑路径的正确语义是「不得把编码改成一个新的保留段值」，由服务层比对 before.code 后判（product.service.ts update()），契约层只管形态
const requiredCodeFieldEdit = codeText.pipe(z.string().min(1, '请输入商品编码'));

const optionalCodeField = codeText
  .refine((s) => !isReservedAutoCode(s), AUTO_CODE_RESERVED_MESSAGE)
  .transform((s) => (s === '' ? undefined : s))
  // 字段本身可缺省（表单"留空"可能根本不带这个键）；空白串归一 undefined 在上面
  .optional();

const ProductSaveBaseSchema = z.object({
  /** 编码任意字符组合；新建留空 = 服务端分配 P + 顺序号，手填不得占用 P+数字保留段 */
  code: requiredCodeField,
  name: requiredTextField('商品名称', TEXT_LIMITS.productName),
  /** 别名数组；单项不允许逗号（DB 逗号分隔存储） */
  aliases: aliasesSchema.default([]),
  /** 未分类（null）：REQUIREMENTS 5.6 放开必选后允许无分类商品 */
  categoryId: nullableIdField().optional(),
  brandId: nullableIdField().default(null),
  spec: nullableTextField('规格', TEXT_LIMITS.spec).default(null),
  unitId: idField().int({ message: '请选择单位' }),
  // 金额/数量字段统一 moneyInputSchema 工厂（string 模式）：拒绝超过两位小数的输入 + 位宽护栏（backend.md 钱相关设计）
  salePrice: moneyInputSchema('请输入销售价'),
  // 档案进货价（三态）：undefined = 不改动（编辑表单未提交该字段）、null = 清空、数值 = 写入（收口两位）
  purchasePrice: moneyInputSchema('进货价须为数字').nullable().optional(),
  minStock: moneyInputSchema('库存下限须为数字').nullable().default(null),
  maxStock: moneyInputSchema('库存上限须为数字').nullable().default(null),
  status: productStatusSchema.default(PRODUCT_STATUS.ENABLED),
  remark: nullableTextAreaField('备注', TEXT_LIMITS.longRemark).default(null),
  // 仅新建时有效：期初库存（生成"期初"流水）；编辑传了也忽略
  // 数量域（不是金额域：说成"期初库存须为数字"却用金额工厂，文案/口径两处漂移）；显式拒负——quantityInputSchema 带符号，负期初会被服务层当"没库存"静默跳过，不如入口就拒
  initialQty: quantityInputSchema('期初库存须为数字')
    .refine((v) => !v.startsWith('-'), '期初库存不能为负')
    .optional(),
});

// min<=max 比较走 Decimal（与改价正数判定同口径，禁浮点）；catch 兜底保全函数——前道字段校验已失败的输入不构成可判大小的金额对，按不满足处理（坑 104）
const minMaxRefine = (v: { minStock?: string | null; maxStock?: string | null }) => {
  if (v.minStock == null || v.maxStock == null) return true;
  try {
    return dec(v.minStock).lte(dec(v.maxStock));
  } catch {
    return false;
  }
};

const MIN_MAX_MESSAGE = { message: '库存下限不能大于上限', path: ['maxStock'] };

export type ProductSaveDto = z.infer<typeof ProductSaveBaseSchema>;

// 编辑 = 真差量（2026-11-06 起）：除 id/version 外一律 undefined = 不改动、显式 null/[] = 清空。
// 此前 code/name/unitId/salePrice 仍是必填 —— 前端「冲突后只重取 version、内容不动再发一次」会把别人改的其它字段整份覆盖回去
// （九条差距第 1 条；品牌/单位/分类已改真差量，商品是最后一个）。改成差量后，重试只需重发同一份 patch。
const AT_LEAST_ONE_MESSAGE = { message: '至少要提交一个要改动的字段', path: ['name'] };
const atLeastOneFieldRefine = (v: Record<string, unknown>): boolean =>
  Object.keys(v).some((k) => k !== 'id' && k !== 'version');

export const ProductUpdateSchema = ProductSaveBaseSchema.omit({
  initialQty: true,
  aliases: true,
  brandId: true,
  spec: true,
  minStock: true,
  maxStock: true,
  status: true,
  remark: true,
})
  .extend({
    id: idField(),
    // 编辑编码可缺省（= 不改）；传了才校验字符集/长度，且不拦保留段——自动分配的商品编码就是 P+数字，
    // 回传原码必须放行；「改成新的保留段值」由服务层比对 before.code 后拒（见 requiredCodeFieldEdit）
    code: requiredCodeFieldEdit.optional(),
    // 乐观锁令牌（必填）：装载详情时拿到的 version 原样回传，服务端按 where {id, version} CAS 写并自增，陈旧 → PRODUCT_VERSION_CONFLICT；必填而非 optional——可选等于给「忘记回传」留一条静默关掉防护的路（坑 74 口径）
    version: versionField(),
    // 四大业务字段也改成可选（真差量的关键）：不传 = 不动，服务端就不会用旧值把别人刚改的覆盖掉
    name: requiredTextField('商品名称', TEXT_LIMITS.productName).optional(),
    unitId: idField().int({ message: '请选择单位' }).optional(),
    salePrice: moneyInputSchema('请输入销售价').optional(),
    aliases: aliasesSchema.optional(),
    brandId: nullableIdField().optional(),
    spec: nullableTextField('规格', TEXT_LIMITS.spec).optional(),
    minStock: moneyInputSchema('库存下限须为数字').nullable().optional(),
    maxStock: moneyInputSchema('库存上限须为数字').nullable().optional(),
    status: productStatusSchema.optional(),
    remark: nullableTextAreaField('备注', TEXT_LIMITS.longRemark).optional(),
  })
  .refine(minMaxRefine, MIN_MAX_MESSAGE)
  .refine(atLeastOneFieldRefine, AT_LEAST_ONE_MESSAGE);

export type ProductUpdateDto = z.infer<typeof ProductUpdateSchema>;

// 新建：编码可留空（服务端分配流水号）；名称+规格+品牌由数据库唯一索引兜住（2026-11-02 起不再有「疑似重复」确认流程）
export const ProductCreateSchema = ProductSaveBaseSchema
  // 新建不收 status：新建恒启用（与品牌/单位/分类同口径）；覆盖 code 允许留空
  .omit({ status: true })
  .extend({ code: optionalCodeField })
  .refine(minMaxRefine, MIN_MAX_MESSAGE);

export type ProductCreateDto = z.infer<typeof ProductCreateSchema>;

// ---------------- 批量操作（商品列表多选 → 移至分类 / 删除 / 启用停用） ----------------

/** 批量操作的选中 id 集合（三个批量端点共用同一上限） */
// 走 idListField 而不是手拼「id 数组」（2026-11-04 商品域审查 F2）：批量入参是**集合**语义，
// 重复 id 会让 skipped 与审计把同一行说两遍、也让「单次最多 200 个」的名额被重复项占掉。
// 品牌/单位早就是 idListField，商品这里漏了 —— 三条批量删除入口的口径不该分叉（backend.md「批量入参」）。
export const ProductBatchIdsSchema = z.object({
  ids: idListField({
    max: PRODUCT_BATCH_IDS_MAX,
    emptyMessage: '请先勾选商品',
    maxMessage: `单次最多 ${PRODUCT_BATCH_IDS_MAX} 个商品`,
  }),
});

export type ProductBatchIdsDto = z.infer<typeof ProductBatchIdsSchema>;

export const ProductBatchCategorySchema = ProductBatchIdsSchema.extend({
  /** null = 移至未分类 */
  categoryId: nullableIdField(),
});

export type ProductBatchCategoryDto = z.infer<typeof ProductBatchCategorySchema>;

export const ProductBatchStatusSchema = ProductBatchIdsSchema.extend({
  status: productStatusSchema,
});

export type ProductBatchStatusDto = z.infer<typeof ProductBatchStatusSchema>;

/** 批量启停 / 批量改分类的结果：与档案域同形状——updated + 逐行没改成的 reason
 *  already = 本来就是目标值，missing = 该行已被删（并发删掉 / 换了筛选看不到）；前端按原因分别提示 */
export const ProductBatchStatusResultSchema = BatchStatusResultSchema;
export type ProductBatchStatusResult = BatchStatusResult;
export const ProductBatchCategoryResultSchema = BatchStatusResultSchema;
export type ProductBatchCategoryResult = BatchStatusResult;

export const PRODUCT_BATCH_DELETE_SKIP_REASON = {
  MISSING: 'missing',
  REFERENCED: 'referenced',
  HAS_STOCK: 'has_stock',
  HAS_RECORDS: 'has_records',
} as const;

export const PRODUCT_BATCH_DELETE_SKIP_REASONS = [
  PRODUCT_BATCH_DELETE_SKIP_REASON.MISSING,
  PRODUCT_BATCH_DELETE_SKIP_REASON.REFERENCED,
  PRODUCT_BATCH_DELETE_SKIP_REASON.HAS_STOCK,
  PRODUCT_BATCH_DELETE_SKIP_REASON.HAS_RECORDS,
] as const;
export type ProductBatchDeleteSkipReason = (typeof PRODUCT_BATCH_DELETE_SKIP_REASONS)[number];

/** 批量删除结果：与单个删除同口径跳过并回报原因。reason 保留人读文本，reasonCode 供前端分支/分组（加法字段，向后兼容） */
export const ProductBatchDeleteResultSchema = z.object({
  deleted: countField('删除行数'),
  skipped: z.array(
    z.object({
      id: idField(),
      name: z.string(),
      reason: z.string(),
      reasonCode: z.enum(PRODUCT_BATCH_DELETE_SKIP_REASONS).optional(),
    }),
  ),
});

export type ProductBatchDeleteResult = z.infer<typeof ProductBatchDeleteResultSchema>;

// 单品快速改价（零售店主路径，取代批量改价向导）：列表行内「点铅笔 → 输新价 → 回车保存」，售价/进货价至少一项、值未变的字段不写；进货价未设置时传值 = 首次设置
//
// 价格下界统一为 0（2026-11-02）：建档/编辑表单一直允许 0，只有这条路径要求严格 > 0，于是「0 元商品建得出来、却不能用行内改价改回 0」（清仓/赠品价改不回去）。0 是合法售价（赠品/清仓/待定价），负价才非法——moneyInputSchema 已拒负，不再叠「严格大于 0」这一层。
export const ProductUpdatePriceSchema = z
  .object({
    id: idField(),
    salePrice: moneyInputSchema('售价须为数字').optional(),
    // 进货价三态（2026-11-04）：省略 = 不改动、null = 清空回「未设置」、数值 = 首设/改值。与编辑表单的
    // purchasePriceInput 同口径（坑 163）；此前只有 optional()，于是「8.00 清不掉」——表单里置空就 VLIDATION_FAILED，
    // 用户只能绕着走。售价不可清空（列 NOT NULL，0.00 才是「赠品价」的正确表达）
    purchasePrice: moneyInputSchema('进货价须为数字').nullable().optional(),
    // 期望值（2026-11-04，2026-11-14 收紧）：改价一律 compare-and-set，不再后写者胜。
    // 提交哪个价格字段，就必须提交该字段的期望值；锁内不符回 PRODUCT_PRICE_CHANGED 并带当前价。
    expectedSalePrice: moneyInputSchema('期望售价须为数字').optional(),
    expectedPurchasePrice: moneyInputSchema('期望进货价须为数字').nullable().optional(),
  })
  .refine((v) => v.salePrice != null || v.purchasePrice !== undefined, {
    message: '请填写新价格',
    path: ['salePrice'],
  })
  .superRefine((v, ctx) => {
    if (v.salePrice !== undefined && v.expectedSalePrice === undefined) {
      ctx.addIssue({ code: 'custom', message: '改价必须携带期望售价', path: ['expectedSalePrice'] });
    }
    if (v.purchasePrice !== undefined && v.expectedPurchasePrice === undefined) {
      ctx.addIssue({ code: 'custom', message: '改价必须携带期望进货价', path: ['expectedPurchasePrice'] });
    }
  });

export type ProductUpdatePriceDto = z.infer<typeof ProductUpdatePriceSchema>;

// 价格变动历史：四条改价路径（建档/导入/编辑表单/行内改价）收口写入 product_price_history（只增不改），查询入口在商品详情抽屉的时间线；target 是封闭枚举（只售价/进货价），不扩展

/** 价格目标（对应 DB enum PriceTarget）：封闭枚举，只售价/进货价，定稿不扩展 */
export const PRICE_TARGET = { SALE: 'sale', PURCHASE: 'purchase' } as const;

export type PriceTarget = (typeof PRICE_TARGET)[keyof typeof PRICE_TARGET];

/** 价格目标中文名（详情抽屉时间线展示；跨端唯一来源） */
export const PRICE_TARGET_NAMES: Record<PriceTarget, string> = { sale: '售价', purchase: '进货价' };

/** 历史行：fromPrice 为 null = 建档首行；toPrice 为 null = 该字段被清空（清空也是一次变更，2026-11-02 起落行留痕）；时间为服务端格式化字符串（铁律 11） */
export const ProductPriceHistoryRowDtoSchema = z.object({
  id: idField(),
  target: z.enum([PRICE_TARGET.SALE, PRICE_TARGET.PURCHASE]),
  fromPrice: moneyDtoSchema().nullable(),
  toPrice: moneyDtoSchema().nullable(),
  username: z.string().nullable(),
  createdAt: z.string(),
});

export type ProductPriceHistoryRowDto = z.infer<typeof ProductPriceHistoryRowDtoSchema>;

/** 价格历史一次返回的上限（服务端也按它截断）：超出的行前端看不到，hasMore 会告诉它「还有更早的没显示」 */
export const PRODUCT_PRICE_HISTORY_LIMIT = 100;

export const ProductPriceHistoryResultSchema = z.object({
  list: z.array(ProductPriceHistoryRowDtoSchema),
  // 是否还有更早的记录（服务端多取一行判断，不额外 count）：此前 take 100 无提示，
  // 调价超过 100 次的商品时间线会被静默截断成「最早一条是第 100 次调价」（2026-11-04）
  hasMore: z.boolean(),
});

export type ProductPriceHistoryResult = z.infer<typeof ProductPriceHistoryResultSchema>;

// ---------------- 端点 ----------------

export const productContracts = {
  productList: defineEndpoint('POST', '/product/list', {
    body: ProductListQuerySchema,
    response: PageResultSchema(ProductDtoSchema),
  }),
  productSuggest: defineEndpoint('POST', '/product/suggest', {
    body: ProductSuggestQuerySchema,
    response: ProductSuggestResultSchema,
  }),
  productPriceRefs: defineEndpoint('POST', '/product/price-refs', {
    body: ProductPriceRefsQuerySchema,
    response: ProductPriceRefsResultSchema,
  }),
  // 已删除 /product/next-code：编码改为「留空即服务端分配」，没有「先要一个建议号再填进去」的场景（且建议号落在 P+数字保留段，手填路径自己就会拒收）
  // 已删除 /product/duplicate-check（2026-11-02）：前端零调用——两级防重的第二级从未落地。它唯一的消费者是保存时的 409（details 直接带疑似清单，弹窗就用它），单独预检端点只多一条全表扫 + 一个权限面
  productDetail: defineEndpoint('POST', '/product/detail', {
    body: ProductIdSchema,
    response: ProductDtoSchema,
  }),
  productCreate: defineEndpoint('POST', '/product/create', {
    body: ProductCreateSchema,
    response: ProductDtoSchema,
  }),
  productUpdate: defineEndpoint('POST', '/product/update', {
    body: ProductUpdateSchema,
    response: ProductDtoSchema,
  }),
  productDelete: defineEndpoint('POST', '/product/delete', {
    body: ProductDeleteSchema,
    response: z.object({ success: z.literal(true) }),
  }),
  productBatchCategory: defineEndpoint('POST', '/product/batch-category', {
    body: ProductBatchCategorySchema,
    response: ProductBatchCategoryResultSchema,
  }),
  productBatchStatus: defineEndpoint('POST', '/product/batch-status', {
    body: ProductBatchStatusSchema,
    response: ProductBatchStatusResultSchema,
  }),
  productBatchDelete: defineEndpoint('POST', '/product/batch-delete', {
    body: ProductBatchIdsSchema,
    response: ProductBatchDeleteResultSchema,
  }),
  // 单品快速改价（列表行内）：售价/进货价下界 0（负价非法），与建档/编辑表单同口径
  productUpdatePrice: defineEndpoint('POST', '/product/update-price', {
    body: ProductUpdatePriceSchema,
    response: ProductDtoSchema,
  }),
  // 价格变动历史（详情抽屉时间线）：进货价行同样下发（2026-11-02 起无权限过滤）
  productPriceHistory: defineEndpoint('POST', '/product/price-history', {
    body: ProductIdSchema,
    response: ProductPriceHistoryResultSchema,
  }),
};
