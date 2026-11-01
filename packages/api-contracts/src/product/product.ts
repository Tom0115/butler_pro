import { z } from 'zod';
import { dec } from '@butler/money-core';
import { defineEndpoint, PageQuerySchema, PageResultSchema } from '../core/endpoint.js';
import { moneyDtoSchema, moneySchema, quantityDtoSchema } from '../core/money.js';
import {
  foldFullwidth,
  hasSearchableChar,
  IDENTIFIER_CHARSET_MESSAGE,
  isIdentifierCharset,
  nameField,
  nullableTextAreaField,
  nullableTextField,
  requiredTextField,
  searchKeyword,
  stripInvisible,
} from '../core/text-field.js';
import { countField, idField, nullableIdField, optionalIdField, versionField } from '../core/number-field.js';

// ---------------------------------------------------------------------------
// 商品管理契约（REQUIREMENTS 3.1 / 5.4）
// 搜索机制：search_text 多关键词 AND 全命中（5.4）；进货价按角色过滤（铁律 12）
// 品牌联想/随手建与单位下拉的契约在 master-data/ 域（brand.ts / unit.ts）
// 文件内段序（api.md 约定）：常量 → DTO（读）→ 查询 → 保存 → 端点
// 无移动加权成本体系（avgCost/lastCostPrice/lastPurchaseDate/defaultSupplierName/
// initialAvgCost 等字段不存在）；进货价为纯人工维护字段。
// ---------------------------------------------------------------------------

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
  /** 乐观锁令牌（2026-10-31）：编辑表单装载时取走、保存时回传；与品牌/单位/分类同口径。
   *  CAS 未命中 → PRODUCT_VERSION_CONFLICT（"已被他人修改，请刷新后重试"）。
   *  行内改价/批量操作不用它做 CAS，但都会把它 +1，所以只读列表的旧行不能当锁用。 */
  version: versionField(),
  remark: z.string().nullable(),
  /** 档案进货价（人工维护的参考价）；product.cost 权限，无权限为 null */
  purchasePrice: moneyDtoSchema().nullable(),
  // 库存与成本可见性
  // 实时库存可负（2026-10-06 库存允许为负定稿：负数 = 待补录入库信号）——带符号数量 DTO，
  // 非负 canonical 校验会让一条负库存品炸掉整个列表响应（坑 64 第二例，2026-10-15）
  qty: quantityDtoSchema().nullable(),
  canSeeCost: z.boolean(), // 服务端按角色下发，前端据此显隐进货价
  createdAt: z.string(),
  // 期初归档（编辑页只读展示；列表不返回）
  /** 期初库存：来源 = INIT 流水（库存真相在流水，不在商品表），仅详情端点返回 */
  initialQty: moneyDtoSchema().nullable().optional(),
});

export type ProductDto = z.infer<typeof ProductDtoSchema>;

export const ProductIdSchema = z.object({ id: idField() });

export type ProductIdDto = z.infer<typeof ProductIdSchema>;

// ---------------- 查询 ----------------

export const ProductListQuerySchema = PageQuerySchema.extend({
  /** 多关键词，空格分隔（'zt nxb 63'），服务端分词后 AND 全命中 */
  keywords: searchKeyword(),
  categoryId: optionalIdField(),
  /** 未分类（category_id 为空）；与 categoryId 互斥，同时给时以 uncategorized 优先 */
  uncategorized: z.boolean().optional(),
  brandId: optionalIdField(),
  /** 库存过滤：in = 有库存（qty > 0），zero = 零库存（无库存记录或 qty ≤ 0） */
  stock: z.enum(['in', 'zero']).optional(),
  status: productStatusSchema.optional(),
});

export type ProductListQuery = z.infer<typeof ProductListQuerySchema>;

// ---------------- 防重两级提示（3.1 建档防重） ----------------

export const ProductDuplicateCheckSchema = z.object({
  // 建档查重专用（无编辑排除语义）：编辑时查重走 update 流程内部——服务端
  // 排除自身 + 身份键变更才比对（见 ProductUpdateSchema.confirmed），不经本端点
  name: z.string().min(1),
  spec: z.string().default(''),
  brandName: z.string().default(''),
});

export type ProductDuplicateCheckDto = z.infer<typeof ProductDuplicateCheckSchema>;

export const ProductDuplicateCheckResultSchema = z.object({
  /** none 无疑似 / strong 名称+规格+品牌全同（强提示）/ weak 仅名称同（弱提示） */
  level: z.enum(['none', 'strong', 'weak']),
  /** 疑似商品（名称+编码+规格+品牌），供确认弹窗列示 */
  items: z.array(
    z.object({
      id: idField(),
      code: z.string(),
      name: z.string(),
      spec: z.string().nullable(),
      brandName: z.string().nullable(),
    }),
  ),
});

export type ProductDuplicateCheckResult = z.infer<typeof ProductDuplicateCheckResultSchema>;

// ---------------- 保存 ----------------

// 基础对象不带 refine：含 refinement 的 object schema 上 .omit()/.pick()/.partial()/.merge()
// 与「覆盖已有键的 .extend()」都会在**运行期**抛错（类型层放行，坑 ⑧）；加新键的 extend 与
// .safeExtend() 不受影响。min<=max 校验通过 minMaxRefine 在各最终 schema 上统一追加

// 别名条目与数组护栏只此一份：保存（default []）与编辑差量（optional）共用同一实例；
// 条目先卫生（剥不可见字符 + trim）再校验（text-field 同一字符集）
const aliasesSchema = z
  .array(
    requiredTextField('别名', 50, { minMessage: '别名不能为空' }).refine(
      (s) => !s.includes(','),
      '别名不能包含逗号',
    ),
  )
  .max(20, '别名最多 20 个')
  // DB 侧 aliases 是 VarChar(500) 的逗号拼接串（product-data.ts join(',')）：
  // 单条 50 × 20 条 + 19 个逗号最多 1019 字符，不在契约层拦住就会落库 PG 22001
  .refine((arr) => Array.from(arr.join(',')).length <= 500, '别名总长度最长 500 个字符');

// 自动编码保留段（2026-10-31）：`P` + 纯数字是服务端分配的占位号，手填与导入一律拒绝。
// - 大小写不敏感：`lower(code)` 唯一索引（products_code_lower_key）把 p/P 视为同码，
//   只拦大写等于留了 p1001 这个后门；
// - 前缀让「这条码是系统给的」自证，不额外存 code_auto 列（用户改成真码前缀自然消失，
//   不需要任何写路径记得翻标志位）。
export const AUTO_CODE_PREFIX = 'P';
export const AUTO_CODE_RESERVED_PATTERN = /^P\d+$/i;
export const AUTO_CODE_RESERVED_MESSAGE = `以 ${AUTO_CODE_PREFIX} 开头的纯数字是系统自动编码，请换一个`;

// 商品编码（2026-10-31 "留空即自动"，REQUIREMENTS 5.4）：新建时留空 = 服务端分配
// `P` + 顺序号（P1001、P10000…）；填写则仍是任意字符组合，唯一性由 code 唯一索引 +
// guardDb 兜底。空串按"未填"处理——表单清空输入框就是留空的自然表达，不该报
// "请输入商品编码"。编辑仍必填：改档不许把编码丢空。

// 编码输入归一（2026-11-01 严格归一化）：编码是**身份**，只做两类"不携带信息差异"的等价变换，
// 其余一律拒（交给 codeIssue），不做"猜用户想要什么"：
//   ① 空白形态统一——`\t \n \r \v \f` 与全角空格 U+3000 → 半角空格。必须先替换再剥不可见，
//      否则制表会被 stripInvisible 删掉，`A\tB` 静默粘成 `AB`（坑 145 同源）。
//   ② 全角段转半角——U+FF01–U+FF5E 整段（`Ａ`→`A`、`－`→`-`、`（`→`(`）：编码的规范形式是
//      ASCII，`Ａ－１` 与 `A-1` 必须是同一个码；只转字母数字会留下"字母转了、标点没转"的分裂。
// 再做 NFC、剥不可见、两端 trim。内部空白**保留**，留给字符集白名单拒（文案才说得出"不能含空格"）。
// 于是 `Ｐ1001` 到这里已是 `P1001`，随后由保留段规则拒（不是被静默当成系统号建出来）。
// 口径（编码=身份、白名单拒收；搜索=词袋、符号当分隔）见 docs/conventions/text.md。
const CODE_WHITESPACE_RE = /[\t\n\r\v\f\u3000]/g;

export function normalizeCodeInput(raw: string): string {
  return foldFullwidth(stripInvisible(raw.normalize('NFC').replace(CODE_WHITESPACE_RE, ' '))).trim();
}

// 编码形态判定（2026-11-01）：三条规则按"用户最容易改"的顺序只报第一条。
// 表单 refine 与导入行内校验共用这一份，避免两边口径/文案漂移（导入要逐行失败，
// 整批拒会让一行坏码毁掉整个导入文件）。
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

// 编码文本基座：归一 + 长度 + 形态判定（禁空白 / 字符集 / 至少一个字母数字汉字）；
// "新建可省 / 编辑必填"在其上分叉。空串在这里放过——空语义由上层判（新建=自动分配、
// 编辑=必填），否则"请输入商品编码"会被"至少要有一个字符"顶掉。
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

// 编辑编码（2026-11-01）：必填 + 字符集 + 长度，但**不拦保留段**——自动分配的商品其编码
// 正是 P+数字，编辑回传原码就会被上面的保留段 refine 误杀，导致自动码商品完全无法编辑。
// 编辑路径的正确语义是「不得把编码改成一个新的保留段值」，由服务层比对 before.code 后判
// （product.service.ts update()）；契约层只管形态（必填/字符集/长度）。
const requiredCodeFieldEdit = codeText.pipe(z.string().min(1, '请输入商品编码'));

const optionalCodeField = codeText
  .refine((s) => !isReservedAutoCode(s), AUTO_CODE_RESERVED_MESSAGE)
  .transform((s) => (s === '' ? undefined : s))
  // 字段本身可缺省（表单"留空"可能根本不带这个键）；空白串归一 undefined 在上面
  .optional();

const ProductSaveBaseSchema = z.object({
  /** 编码任意字符组合；新建留空 = 服务端分配 P + 顺序号，手填不得占用 P+数字保留段 */
  code: requiredCodeField,
  name: nameField('商品', 100),
  /** 别名数组；单项不允许逗号（DB 逗号分隔存储） */
  aliases: aliasesSchema.default([]),
  /** 未分类（null）：REQUIREMENTS 5.6 放开必选后允许无分类商品 */
  categoryId: nullableIdField().optional(),
  brandId: nullableIdField().default(null),
  spec: nullableTextField('规格', 50).default(null),
  unitId: idField().int({ message: '请选择单位' }),
  // 金额/数量字段统一 moneySchema 工厂（string 模式）：拒绝超过两位小数的输入 + 位宽护栏（money.md 钱相关设计）
  salePrice: moneySchema('请输入销售价'),
  /** 档案进货价；仅 product.cost 角色可写：undefined = 不改动（无权限端不传），null = 清空 */
  purchasePrice: moneySchema('进货价须为数字').nullable().optional(),
  minStock: moneySchema('库存下限须为数字').nullable().default(null),
  maxStock: moneySchema('库存上限须为数字').nullable().default(null),
  status: productStatusSchema.default(PRODUCT_STATUS.ENABLED),
  remark: nullableTextAreaField('备注', 500).default(null),
  /** 仅新建时有效：期初库存（生成"期初"流水）；编辑传了也忽略 */
  initialQty: moneySchema('期初库存须为数字').optional(),
});

// min<=max 比较走 Decimal（与改价正数判定同口径，禁浮点）；catch 兜底保全函数——
// 前道字段校验已失败的输入不构成可判大小的金额对，按不满足处理（坑 104）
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

/** 编辑 = 差量语义（2026-10-24 契约收敛）：必填五件（code/name/unitId/salePrice/id）外，
 *  其余字段 **undefined = 不改动、显式 null/[] = 清空**——与 categoryId/purchasePrice 的
 *  既有语义统一（此前 brandId/spec/status/remark/minStock/maxStock/aliases 是
 *  default(null/[])「不传=清空」，差量调用漏传即静默丢数据，write-paths w2 实证）。
 *  前端表单是全量提交（空值显式传 null），行为不变。 */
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
    /** 编辑编码必填（字符集/长度同上），但不拦保留段——自动分配的商品编码就是 P+数字，
     *  回传原码必须放行；「改成新的保留段值」由服务层比对 before.code 后拒（见 requiredCodeFieldEdit）。 */
    code: requiredCodeFieldEdit,
    /** 乐观锁令牌（2026-10-31，必填）：装载详情时拿到的 version 原样回传，服务端按
     *  `where {id, version}` CAS 写并自增；陈旧 → PRODUCT_VERSION_CONFLICT。
     *  必填而非 optional：可选等于给"忘记回传"留一条静默关掉防护的路（坑 74 口径）。 */
    version: versionField(),
    aliases: aliasesSchema.optional(),
    brandId: nullableIdField().optional(),
    spec: nullableTextField('规格', 50).optional(),
    minStock: moneySchema('库存下限须为数字').nullable().optional(),
    maxStock: moneySchema('库存上限须为数字').nullable().optional(),
    status: productStatusSchema.optional(),
    remark: nullableTextAreaField('备注', 500).optional(),
    /** 编辑时查重弹窗确认后重发（2026-10-25，与新建 confirmed 同款逃生口），缺省 false */
    confirmed: z.boolean().default(false),
  })
  .refine(minMaxRefine, MIN_MAX_MESSAGE);

export type ProductUpdateDto = z.infer<typeof ProductUpdateSchema>;

/** 新建确认（防重弹窗点"仍要保存"后带 confirmed=true 重发） */
export const ProductCreateSchema = ProductSaveBaseSchema
  // 全包唯一一处覆盖基座已有键：新建允许编码留空（服务端分配流水号）。覆盖是合法的——
  // ProductSaveBaseSchema 本身不带 refine（坑 ⑧）；编辑那边 omit 出来仍是必填
  .extend({ code: optionalCodeField, confirmed: z.boolean().default(false) })
  .refine(minMaxRefine, MIN_MAX_MESSAGE);

export type ProductCreateDto = z.infer<typeof ProductCreateSchema>;

// ---------------- 批量操作（商品列表多选 → 移至分类 / 删除 / 启用停用） ----------------

/** 批量操作的选中 id 集合（三个批量端点共用同一上限） */
export const ProductBatchIdsSchema = z.object({
  ids: z.array(idField()).min(1, '请先勾选商品').max(200, '单次最多 200 个商品'),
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

/** 批量删除结果：有流水/库存的商品按删除保护规则（D2，与单个删除同口径）跳过并回报原因 */
export const ProductBatchDeleteResultSchema = z.object({
  deleted: countField('删除行数'),
  skipped: z.array(
    z.object({
      id: idField(),
      name: z.string(),
      reason: z.string(),
    }),
  ),
});

export type ProductBatchDeleteResult = z.infer<typeof ProductBatchDeleteResultSchema>;

// ---------------- 单品快速改价（2026-09-24：零售店主路径，取代批量改价向导） ----------------
// 列表行内"点铅笔按钮 → 输新价 → 回车保存"：售价/进货价至少一项，值未变的字段不写。
// 权限：端点 = product.manage；含进货价另需 product.cost（service 层字段级校验，铁律 12）。
// 进货价未设置时传值 = 首次设置（此前无基价语义）。

// 正数金额文本判定：大小比较走 money-core 的 Decimal 内核，禁浮点 Number()。
// zod v4 会把链上全部 refine 跑完（前道失败不短路），而 dec 对非金额文本抛
// MoneyError 会把 VALIDATION_FAILED 炸成 500——故 catch 兜底：解读不了的文本
// 按「非正数」处理（与此前 Number→NaN→false 同口径）
const isPositiveMoneyText = (v: string): boolean => {
  try {
    return dec(v).gt(0);
  } catch {
    return false;
  }
};

// 正数价格校验链只此一份：形态/非负/值域（moneySchema 工厂）+ 严格大于 0
const positivePriceSchema = (msg: string) =>
  moneySchema(msg).refine(isPositiveMoneyText, '价格必须大于 0');

export const ProductUpdatePriceSchema = z
  .object({
    id: idField(),
    salePrice: positivePriceSchema('售价必须大于 0').optional(),
    purchasePrice: positivePriceSchema('进货价必须大于 0').optional(),
  })
  .refine((v) => v.salePrice != null || v.purchasePrice != null, {
    message: '请填写新价格',
    path: ['salePrice'],
  });

export type ProductUpdatePriceDto = z.infer<typeof ProductUpdatePriceSchema>;

// ---------------- 价格变动历史（2026-09-24） ----------------
// 四条改价路径（建档/导入/编辑表单/行内改价）收口写入 product_price_history（只增不改），
// 查询入口在商品详情抽屉的时间线；进货价行按 product.cost 过滤下发（铁律 12）。
// target 封闭枚举：只售价/进货价，定稿不扩展。

/** 价格目标（对应 DB enum PriceTarget）：封闭枚举，只售价/进货价，定稿不扩展 */
export const PRICE_TARGET = { SALE: 'sale', PURCHASE: 'purchase' } as const;

export type PriceTarget = (typeof PRICE_TARGET)[keyof typeof PRICE_TARGET];

/** 价格目标中文名（详情抽屉时间线展示；跨端唯一来源） */
export const PRICE_TARGET_NAMES: Record<PriceTarget, string> = { sale: '售价', purchase: '进货价' };

/** 历史行：fromPrice 为 null = 建档首行；时间为服务端格式化字符串（铁律 11） */
export const ProductPriceHistoryRowSchema = z.object({
  id: idField(),
  target: z.enum([PRICE_TARGET.SALE, PRICE_TARGET.PURCHASE]),
  fromPrice: moneyDtoSchema().nullable(),
  toPrice: moneyDtoSchema(),
  username: z.string().nullable(),
  createdAt: z.string(),
});

export type ProductPriceHistoryRowDto = z.infer<typeof ProductPriceHistoryRowSchema>;

export const ProductPriceHistoryResultSchema = z.object({
  list: z.array(ProductPriceHistoryRowSchema),
});

export type ProductPriceHistoryResult = z.infer<typeof ProductPriceHistoryResultSchema>;

// ---------------- 成交偏差分析（价格闭环第 3 层，2026-09-24） ----------------

// 近 30 天成交统计：数量加权的折后成交均价 vs 零售价（标价实价两张皮的纠偏信号）。
// 口径：仅 completed 单（与 last-price 同）、sale_date 业务日期窗口（与报表同，坑⑪）、
// 加权 = round2(Σ行金额 ÷ Σ数量)（10 件里 9 件 9 块 → 均价 9.1 而非 (10+9)/2=9.5）；
// 纯展示不自动改价。avgUnitPrice 为售价口径统计（非成本，不涉 product.cost）
export const ProductSaleAvgSchema = z.object({
  /** 近 30 天成交均价（canonical 两位）；null = 期间无成交 */
  avgUnitPrice: moneyDtoSchema().nullable(),
  /** 期间成交量（canonical 两位非负文本，服务端 moneyText 产出） */
  qty: moneyDtoSchema(),
  /** 对照零售价（档案 salePrice，canonical 两位） */
  salePrice: moneyDtoSchema(),
  /** 偏差百分比 = (均价 − 零售价) ÷ 零售价 × 100，canonical 两位带符号（-4.80 / +8.00 / 0.00）；
   * 均价 null 时恒 0.00（前端按无成交分支展示） */
  deviationPct: z.string(),
});

export type ProductSaleAvgDto = z.infer<typeof ProductSaleAvgSchema>;

// ---------------- 端点 ----------------

export const productContracts = {
  productList: defineEndpoint('POST', '/product/list', {
    body: ProductListQuerySchema,
    response: PageResultSchema(ProductDtoSchema),
  }),
  // 2026-10-31 删除 /product/next-code：编码改为「留空即服务端分配」，没有"先要一个
  // 建议号再填进去"的场景（且建议号落在 P+数字保留段，手填路径自己就会拒收）
  productDuplicateCheck: defineEndpoint('POST', '/product/duplicate-check', {
    body: ProductDuplicateCheckSchema,
    response: ProductDuplicateCheckResultSchema,
  }),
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
    body: ProductIdSchema,
    response: z.object({ success: z.literal(true) }),
  }),
  productBatchCategory: defineEndpoint('POST', '/product/batch-category', {
    body: ProductBatchCategorySchema,
    response: z.object({ updated: z.number() }),
  }),
  productBatchStatus: defineEndpoint('POST', '/product/batch-status', {
    body: ProductBatchStatusSchema,
    response: z.object({ updated: z.number() }),
  }),
  productBatchDelete: defineEndpoint('POST', '/product/batch-delete', {
    body: ProductBatchIdsSchema,
    response: ProductBatchDeleteResultSchema,
  }),
  // 单品快速改价（列表行内）：进货价的 cost 权限在 service 层字段级校验（铁律 12）
  productUpdatePrice: defineEndpoint('POST', '/product/update-price', {
    body: ProductUpdatePriceSchema,
    response: ProductDtoSchema,
  }),
  // 价格变动历史（详情抽屉时间线）：进货价行按 product.cost 过滤（service 层）
  productPriceHistory: defineEndpoint('POST', '/product/price-history', {
    body: ProductIdSchema,
    response: ProductPriceHistoryResultSchema,
  }),
  /** 近 30 天成交统计（成交偏差分析）：口径见 ProductSaleAvgSchema 头注释 */
  productSaleAvg: defineEndpoint('POST', '/product/sale-avg', {
    body: ProductIdSchema,
    response: ProductSaleAvgSchema,
  }),
};
