import { z } from 'zod';

// ---------------------------------------------------------------------------
// 文本字段卫生工厂（2026-10-24）：全仓输入文本的统一卫生——净化而非拒绝，防的不是攻击（内部可信用户），是真实会咬人的
// 场景：从 Excel/网页复制粘贴带入不可见字符，trim 不掉、原样入库后"视觉相同却搜不到/
// 判重对不上"。族谱：stripInvisible 内核 + nameField（必填名称域）+ nullableTextField
//（可空短文本）；比对/解析侧复用 stripInvisible 单源兜存量脏数据。
// ---------------------------------------------------------------------------

// 剥除不可见字符：控制符 C0/C1（含换行/制表/BOM）、零宽族（零宽空格/连接符、
// 方向控制、词连接符、BOM 的 ZWNBSP）。emoji/符号/各国文字一律保留（不禁不过度防御）。
const INVISIBLE_RE = /[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E\u2060\uFEFF]/g;

// 单独导出：防重比对侧（server normalizeForDup）复用同一字符集兜存量脏数据，
// 保证「输入侧卫生」与「比对侧归一」永远同口径。
//
// 形参刻意是 unknown（2026-10-27 zod 接线探针实证）：本函数在服务层也被"按名匹配"
// 直接调用（nameMatchKey ← findMasterDataByName ← brandCreate），此时入参已经过 zod，
// 正常恒为 string；但一旦某处 @Body 少了 ZodValidationPipe（接线回退），非字符串会
// 一路走到这里 `s.replace is not a function` → 500。校验缺失本该由探针
// （server/scripts/validation-wiring-probe.ts）拦在 CI，这里再不抛错是第二道：
// 脏输入归一成空串，业务层按"查不到"处理，比整页 500 更难归因要好。
export function stripInvisible(s: unknown): string {
  return typeof s === 'string' ? s.replace(INVISIBLE_RE, '') : '';
}

// 名称匹配归一键（2026-10-25 P2）：剥不可见 + trim + 小写——档案按名匹配（保存预检/
// 联想随手建/导入按名解析）的唯一比对形态。存量脏档不迁移，两侧同键归一即对上
//（防重 normalizeForDup 同款先例；比它少了全角转半角/去空白——匹配保词形，防重要词性）
export function nameMatchKey(s: string | null | undefined): string {
  if (!s) return '';
  return stripInvisible(s).trim().toLowerCase();
}

/** 剥不可见字符后 trim（剥完可能露出首尾空白），再按 label/max 校验长度 */
export function nameField(label: string, max: number) {
  return z
    .string()
    .transform((s) => stripInvisible(s).trim())
    .pipe(z.string().min(1, `请输入${label}名称`).max(max, `${label}名称最长 ${max} 个字符`));
}

// 可空短文本卫生（规格等「可空 + 非名称」域）：剥不可见字符 + trim + 长度护栏，
// 剥完为空归一 null。与 nameField 共用 stripInvisible 单源，差别仅在可空与文案；
// 调用方按差量/全量语义自行包 .default(null) / .optional()
export function nullableTextField(label: string, max: number) {
  return z
    .string()
    .transform((s) => stripInvisible(s).trim())
    .pipe(z.string().max(max, `${label}最长 ${max} 个字符`))
    .transform((s) => s || null)
    .nullable();
}

// 查询关键词卫生（2026-10-25 P5）：剥不可见 + trim，空串语义不变（falsy = 不过滤，
// 服务端各消费点核实过）；max 缺省不设限（保持各入参原上限语义，brand/unit/category 的
// 100 在调用处传）。分词族消费端（splitKeywords）本就免疫，此处统一双保险。
// 超长必须带中文文案（2026-10-26）：裸 max 会吐 zod 英文原文，而它经
// ZodValidationPipe 原样进用户可见 message，前端 defineApi 也直接 toast 它
export function searchKeyword(max?: number) {
  return z
    .string()
    .transform((s) => stripInvisible(s).trim())
    .pipe(
      max != null
        ? z.string().max(max, `关键字最长 ${max} 个字符`)
        : z.string(),
    )
    .optional();
}
