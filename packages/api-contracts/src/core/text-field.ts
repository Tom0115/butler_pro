import { z } from 'zod';

// ---------------------------------------------------------------------------
// 文本字段卫生工厂（2026-10-24）：全仓输入文本的统一卫生——净化而非拒绝，防的不是攻击（内部可信用户），是真实会咬人的
// 场景：从 Excel/网页复制粘贴带入不可见字符，trim 不掉、原样入库后"视觉相同却搜不到/
// 判重对不上"。族谱：stripInvisible 内核 + nameField（必填名称域）+ nullableTextField
//（可空短文本）；比对/解析侧复用 stripInvisible 单源兜存量脏数据。
// 规则与归类（哪个字段该用哪一个）见 docs/conventions/text.md——先读那页再改这里。
// ---------------------------------------------------------------------------

// 剥除不可见字符：控制符 C0/C1（含换行/制表/BOM）、零宽族（零宽空格、方向控制、
// 词连接符、BOM 的 ZWNBSP）。保留 ZWJ（U+200D）/ZWNJ（U+200C）——它们是 emoji 组合与
// 波斯/印度等文字的连接符，剥掉会把 👨‍👩‍👧 拆散并改变字形；emoji/符号/各国文字一律保留。
const INVISIBLE_RE = /[\u0000-\u001F\u007F-\u009F\u200B\u200E\u200F\u202A-\u202E\u2060\uFEFF]/g;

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

// 全角转半角（2026-10-31）：标识符类字段与搜索归一都要做这一层。理由两条——
// ① 全角 `Ｐ1001` 与系统分配的 `P1001` 肉眼几乎无法区分，不折叠时"保留段禁止手填"
//    这条能被全角绕过（还能造出看起来像系统号的码）；
// ② 搜索归一的白名单只认 Latin/Han/Greek/Cyrillic/数字，全角字母属 Script=Common，
//    会被整段替换成空格 → 编码/名称里带全角的商品用任何关键词都搜不到。
// 只折宽度（U+FF01–FF5E 与 U+3000），不做 NFKC 的兼容字符替换——"①"→"1" 之类会静默
// 改写用户填的值，超出"宽度本来就是同一个字符"的语义。
export function foldFullwidth(s: string): string {
  return s
    .replace(/[\uFF01-\uFF5E]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/\u3000/g, ' ');
}

// 名称类字段的宽度归一（2026-10-31）：只折全角字母与全角数字（Ａ-Ｚ／ａ-ｚ／０-９），
// 不折全角标点。理由：中文档名里「可乐（大瓶）」的全角括号是书写习惯，折成半角等于
// 改写用户输入；而 `ＴＣＬ` 与 `TCL` 是同一个标识，不折会出现肉眼同名的两个档案
// （brands_name_lower_key 是 lower(name)，管不到宽度——`正泰Ａ` 与 `正泰a` 能并存）。
// 只用于名称类字段（nameField / nameMatchKey）；编码与搜索归一用 foldFullwidth 全折。
export const FULLWIDTH_ALNUM_RE = /[\uFF10-\uFF19\uFF21-\uFF3A\uFF41-\uFF5A]/g;
export function foldFullwidthAlnum(s: string): string {
  return s.replace(FULLWIDTH_ALNUM_RE, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0));
}

// 名称内部空白归一（2026-10-28）：把连续空白（半角空格、全角空格 U+3000、不换行空格
// U+00A0 等 \s 族）折叠为单个半角空格，再 trim 两端。名称的语义在可见字符序列上，
// 空白只承担"分隔"作用——数量/种类不带语义；不归一时「正        泰」与「正 泰」是两个
// 肉眼相同的名称，唯一索引形同虚设（REQUIREMENTS 5.5 品牌去重正是要防这个）。
// 顺序要点：制表/换行/垂直制表/换页先替换为半角空格（若直接删掉会把「正\t泰」粘成
// 「正泰」，与「正 泰」判成两个名字），再剥其余不可见字符，最后折叠空白；只用于名称类字段
//（nameField / nameMatchKey），不能用于备注/多行文本（换行在那里有语义）。
// 宽度归一（2026-10-31）：名称里的全角字母/数字先折成半角（foldFullwidthAlnum），全角标点
// 保留——`ＴＣＬ` 与 `TCL` 是同一个品牌，而 `可乐（大瓶）` 的全角括号是书写习惯。
const WHITESPACE_CONTROL_RE = /[\t\n\r\v\f]/g;
const WHITESPACE_RUN_RE = /\s+/g;
export function normalizeNameText(s: unknown): string {
  return typeof s === 'string'
    ? foldFullwidthAlnum(
        s
          .replace(WHITESPACE_CONTROL_RE, ' ')
          .replace(INVISIBLE_RE, '')
          .replace(WHITESPACE_RUN_RE, ' ')
          .trim(),
      )
    : '';
}

// 名称匹配归一键（2026-10-25 P2，2026-10-28 增加空白折叠）：剥不可见 + 折叠内部空白 +
// trim + 小写——档案按名匹配（保存预检/联想随手建/导入按名解析）的唯一比对形态。
// 与写入口 nameField 同一 normalizeNameText，保证「输入侧存什么」与「比对侧比什么」同口径；
// 存量脏档不迁移也靠它在内存里归一即对上（防重 normalizeForDup 更激进：折全部全角字符
// 含标点、且删除全部空白，用于商品名+规格+品牌的疑似重复提示，与"名称身份"是两件事，故不复用）。
export function nameMatchKey(s: unknown): string {
  if (!s) return '';
  return normalizeNameText(s).toLowerCase();
}

/** 剥不可见字符 + 内部连续空白折叠为单空格 + trim 后，再按 label/max 校验长度 */
export function nameField(label: string, max: number) {
  return z
    .string()
    .transform((s) => normalizeNameText(s))
    .pipe(z.string().min(1, `请输入${label}名称`).max(max, `${label}名称最长 ${max} 个字符`));
}

// 可空短文本卫生（规格等「可空 + 非名称」域）：剥不可见字符 + trim + 长度护栏，
// 剥完为空归一 null。与 nameField 共用 stripInvisible 单源，差别仅在可空与文案；
// 调用方按差量/全量语义自行包 .default(null) / .optional()
// 注意：stripInvisible 会连换行/制表一起剥——单行输入（n-input 默认）用本工厂没问题；
// 备注这类 textarea 多行域必须用下面的 nullableTextAreaField，否则换行被静默抹掉。
export function nullableTextField(label: string, max: number) {
  return z
    .string()
    .transform((s) => stripInvisible(s).trim())
    .pipe(z.string().max(max, `${label}最长 ${max} 个字符`))
    .transform((s) => s || null)
    .nullable();
}

// 多行文本保留换行的净化内核：先把 CRLF / 单独 CR 统一成 LF，再剥除「除 LF 外」的
// 控制符与零宽族（同样保留 ZWJ/ZWNJ；emoji/符号/各国文字照旧保留）。拆开导出便于测试与复用。
const MULTILINE_INVISIBLE_RE =
  /[\u0000-\u0009\u000B\u000C\u000E-\u001F\u007F-\u009F\u200B\u200E\u200F\u202A-\u202E\u2060\uFEFF]/g;

export function normalizeMultiline(s: unknown): string {
  return typeof s === 'string' ? s.replace(/\r\n?/g, '\n').replace(MULTILINE_INVISIBLE_RE, '') : '';
}

// 可空多行文本卫生（备注等 textarea 域，2026-10-28）：与 nullableTextField 同构，
// 唯一差别是保留 \n（换行）——textarea 里用户敲的回车不能被当不可见字符抹掉。
// trim 只去掉首尾空白/换行，正文内部换行原样保留；空串归一 null。
export function nullableTextAreaField(label: string, max: number) {
  return z
    .string()
    .transform((s) => normalizeMultiline(s).trim())
    .pipe(z.string().max(max, `${label}最长 ${max} 个字符`))
    .transform((s) => s || null)
    .nullable();
}

// 必填单行非名称域（编码/用户名/别名等）：剥不可见 + trim + 长度护栏；不做空白折叠，
// 因为这类域空白不承载语义（区别于 nameField 的名称归一）。opts 复用各域既有文案。
export function requiredTextField(
  label: string,
  max: number,
  opts?: { min?: number; minMessage?: string; maxMessage?: string },
) {
  const min = opts?.min ?? 1;
  return z
    .string()
    .transform((s) => stripInvisible(s).trim())
    .pipe(
      z
        .string()
        .min(min, opts?.minMessage ?? `请输入${label}`)
        .max(max, opts?.maxMessage ?? `${label}最长 ${max} 个字符`),
    );
}

// 可空单行文本列（导入列等：允许空串 ''，语义由调用方决定）：剥不可见 + trim + 长度护栏。
// normalizeName=true 时改用 normalizeNameText（导入品牌名等名称域，保证与写入口同口径，
// 否则 "正  泰" 会绕过名称去重入库）。
export function boundedTextField(label: string, max: number, normalizeName = false) {
  return z
    .string()
    .transform((s) => (normalizeName ? normalizeNameText(s) : stripInvisible(s).trim()))
    .pipe(z.string().max(max, `${label}最长 ${max} 个字符`));
}

// 查询关键词卫生（2026-10-25 P5）：剥不可见 + trim，空串语义不变（falsy = 不过滤，
// 服务端各消费点核实过）；max 缺省不设限（保持各入参原上限语义，brand/unit/category 的
// 100 在调用处传）。分词族消费端（splitKeywords）本就免疫，此处统一双保险。
// 超长必须带中文文案（2026-10-26）：裸 max 会吐 zod 英文原文，而它经
// ZodValidationPipe 原样进用户可见 message，前端 defineApi 也直接 toast 它
export function searchKeyword(max?: number) {
  const base = z.string().transform((s) => stripInvisible(s).trim());
  return (max != null ? base.pipe(z.string().max(max, `关键字最长 ${max} 个字符`)) : base).optional();
}
