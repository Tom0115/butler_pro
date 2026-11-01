import { z } from 'zod';
import { defineEndpoint } from '../core/endpoint.js';
import { requiredTextField } from '../core/text-field.js';
import { idField, nullableIdField, versionField } from '../core/number-field.js';

// ---------------------------------------------------------------------------
// 商品分类（REQUIREMENTS 5.6）：多级树、5 级封顶，同父级下名称唯一；
// 深度/防环由服务端在建档与移动时强校验，契约不表达层级
// 文件内段序（api.md 约定）：常量 → DTO（读）→ 查询 → 保存 → 端点
// ---------------------------------------------------------------------------

// 分类树最大深度（1~5 级）：一级=1，最深五级
export const CATEGORY_MAX_LEVEL = 5;

// 同级拖拽排序单次提交的 id 上限（2026-10-26 zod 收口；2026-10-30 实测后定为 1000）。
// 排序是"该父级下全量同级 id 一起发"的整表操作，数组无 max 就等于允许单请求塞任意长
// 列表。旧值 100 与"必须发齐全整组同级"的语义组合出一个死区：同级 >100 的组，发全量被
// 本上限拒、发 100 个被服务端齐全性校验拒，**该组永远排不了序**（2026-10-30 真库复现：
// 120 个同级的组，101 个 → VALIDATION_FAILED，100 个 → 结构已变化）。
// 现在写入是单条 `UPDATE ... FROM (VALUES ...)`（语句数与行数无关，实测 2000 行 121ms、
// 1000 行 112ms），不再是逐行往返，所以上限可以按"业务是否可能出现这么大的同级组"定，
// 而不是按事务超时定。超过本上限仍拒绝，但文案要给出路（改用编辑逐个调整）。
export const CATEGORY_SORT_IDS_MAX = 1000;

// 排序号上界（2026-10-30 分两步收）：
// ① 先排除 ID_MAX（2^53-1）：列是 `sort_order integer`（migrations/20261028000004_product），
//   2^31 以上的值过校验后 PG 报 `integer out of range`，那不是 prisma 错误码，guardDb 映射
//   不到，用户看到 500「系统繁忙」。
// ② 再从 int4 顶收到 100 万：新建分类的缺省序号取「同级 max + 1」，上界留在 2^31-1 就等于
//   允许某行写到顶，从而让该父级下的下一条新建必然溢出（P2020，同样映射不到 → 500）；
//   而拖一次排序就会把序号重排回 1..N，业务上没有任何理由需要 21 亿。
export const CATEGORY_SORT_ORDER_MAX = 1_000_000;

// 同级显示排序号：非负整数、不超列类型范围（DTO 出参与保存入参共用同一实例）
const categorySortOrderSchema = z
  .number({ message: '排序须为数字' })
  .int('排序须为整数')
  .min(0, '排序不能为负')
  .max(CATEGORY_SORT_ORDER_MAX, `排序超出范围（最大 ${CATEGORY_SORT_ORDER_MAX}）`);

// ---------------- DTO（读） ----------------

// 平铺节点：parentId = null 为一级；前端按 parentId 组树（分类无启停态）
export const CategoryNodeSchema = z.object({
  id: idField(),
  parentId: nullableIdField(),
  name: z.string().min(1, '分类名称不能为空').max(50, '分类名称最长 50 个字符'),
  sortOrder: categorySortOrderSchema,
  // 乐观锁版本号（2026-10-30，与品牌/单位同口径）：编辑时随请求回传，服务端在结构锁内
  // 比对后自增。此前分类没有这个字段，两名管理员并发编辑时后保存者会静默覆盖前者
  // （A 改名 → B 的旧表单只改上级、把 name 一起写回 → A 的改名丢失）。
  // 只管「身份 + 命名 + 归属」（name/parentId）：sortOrder 是同一父级下的**组内相对位置**，
  // 由排序端点整组重写（幂等、锁内串行），不进这把行级令牌——否则别人拖一次序，你开着的
  // 改名弹窗就报「已被他人修改」（2026-11-01 收敛，见 service 的 writeSortOrders 注释）。
  version: versionField(),
});

export type CategoryNode = z.infer<typeof CategoryNodeSchema>;

// 删除入参：id + 必填的乐观锁版本（2026-11-01 由可选改必填）。
// 是「看到即删」：用户点删除的那棵树若已被他人改名/移动，版本不符即拒
// （PRODUCT_CATEGORY_VERSION_CONFLICT），让用户刷新看当下状态再决定，而不是删掉一个
// 已经不是他看到的那份数据。此前是 optional，"不带版本"等于静默关掉防护——而唯一的
// 调用方（UI 删除按钮）本来就带，可选只给测试与将来的人工调用留了条无须负责的路。
// 注意与品牌 BrandIdSchema 的口径不同（那边批量端点仍需可缺省）：分类删除只有一个入口。
export const CategoryIdSchema = z.object({
  id: idField(),
  version: versionField(),
});
export type CategoryIdDto = z.infer<typeof CategoryIdSchema>;

// ---------------- 查询 ----------------

// 分类树无入参（2026-10-30 移除 keyword）：按名过滤会把中间层裁掉——父级不在结果集里，
// 前端按 parentId 组树时整枝凭空消失，"平铺返回 + 前端组树"与"服务端按名过滤"互斥。
// 分类量级 <100，面板搜索由前端内存过滤（NTree 的 pattern）承担；保留空对象 body 是为了
// 维持「POST 一律带 body schema」的协议形态（与 report.dashboard 同款）。
export const CategoryTreeQuerySchema = z.object({});

export type CategoryTreeQuery = z.infer<typeof CategoryTreeQuerySchema>;

// ---------------- 保存 ----------------

export const CategorySaveSchema = z.object({
  name: requiredTextField('分类名称', 50),
  // null = 一级分类。必须是「可空但必填」（nullable 而非 optional）：本 schema 被
  // CategoryUpdateSchema 复用，一旦放宽成 optional，编辑时省略 parentId 会被当成
  // null —— 静默把分类整体移到一级（比 422 难查得多）。要放宽只能另建新建专用 schema。
  parentId: nullableIdField(),
  // 新建时的初始位置；缺省 = 追加同级末位（服务端同级 max+1）。
  // 只属于新建：编辑不收该字段（见 CategoryUpdateSchema）。已有行的位置只由排序端点改写，
  // 一列一个写入口——否则"旧快照 + 带 sortOrder 的 update"能把整组顺序静默改回去。
  sortOrder: categorySortOrderSchema.optional(),
});

export type CategorySaveDto = z.infer<typeof CategorySaveSchema>;

// 编辑入参：新建 schema 去掉 sortOrder，再加 id 与 version。
// 去掉 sortOrder（2026-11-01）：编辑只改「名字 + 归属」，位置归排序端点独占。两条理由——
// ① 位置是同一父级下的组内相对顺序、不是单行属性，用行级令牌守它必然误报（别人拖一次序，
//    你开着的改名弹窗就保存不了）；② 只要编辑还能写 sortOrder，拖拽后就不能停掉 version
//    自增（否则旧弹窗能把整组顺序打回旧值），那样误报永远消不掉。两条是一对，缺一失效。
// `CategorySaveSchema` 没有 refine，`.omit()` 合法；带 sortOrder 的旧调用方会被 zod 静默
// strip（不报错），兼容而不失效——服务端本来也不再读它。
// version 必填（乐观锁，与品牌/单位 BrandUpdateSchema 同口径）：调用方须回传树里拿到的
// 当前版本，服务端在结构锁内比对，不一致即拒（PRODUCT_CATEGORY_VERSION_CONFLICT），
// 避免并发丢失更新。不做成 optional ——「不带版本就当没冲突」等于把防护交给调用方自觉。
export const CategoryUpdateSchema = CategorySaveSchema.omit({ sortOrder: true }).extend({
  id: idField(),
  version: versionField(),
});

export type CategoryUpdateDto = z.infer<typeof CategoryUpdateSchema>;

// 同级拖拽排序：ids = 该父级下排序后的全量同级 id（按新顺序）。
// 2026-10-30 去重：重复 id 会让同一行被 update 两次（sortOrder 停在后一个下标），
// 且服务端"收到的行数 = 提交数"这项齐全性校验被重复项填满而形同虚设。
export const CategorySortSchema = z
  .object({
    parentId: nullableIdField(),
    ids: z
      .array(idField())
      .min(1, '排序列表不能为空')
      .max(
        CATEGORY_SORT_IDS_MAX,
        `一次最多排序 ${CATEGORY_SORT_IDS_MAX} 个分类，超过请改用编辑逐个调整`,
      ),
  })
  .refine((v) => new Set(v.ids).size === v.ids.length, {
    message: '排序列表存在重复分类',
    path: ['ids'],
  });

export type CategorySortDto = z.infer<typeof CategorySortSchema>;

// ---------------- 端点 ----------------

export const categoryContracts = {
  categoryTree: defineEndpoint('POST', '/product/category/tree', {
    body: CategoryTreeQuerySchema,
    response: z.object({ list: z.array(CategoryNodeSchema) }),
  }),
  categoryCreate: defineEndpoint('POST', '/product/category/create', {
    body: CategorySaveSchema,
    response: CategoryNodeSchema,
  }),
  categoryUpdate: defineEndpoint('POST', '/product/category/update', {
    body: CategoryUpdateSchema,
    response: CategoryNodeSchema,
  }),
  categorySort: defineEndpoint('POST', '/product/category/sort', {
    body: CategorySortSchema,
    response: z.object({ success: z.literal(true) }),
  }),
  categoryDelete: defineEndpoint('POST', '/product/category/delete', {
    body: CategoryIdSchema,
    response: z.object({ success: z.literal(true) }),
  }),
};
