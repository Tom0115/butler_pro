import { z } from 'zod';

// ---------------------------------------------------------------------------
// 文本字段卫生工厂（2026-10-24，2026-11-01 分层重构）：全仓输入文本的统一卫生。
// 一条主干 + 三段分支，规则总量固定，加字段只是"挑一条路"：
//   L0 通用（cleanText）：所有文本无一例外——NFC 合成 + 剥不可见 + 全角字母数字转半角
//      + 两端 trim。唯一会改用户看得见字符的就是"全角字母数字→半角"，且只限字母数字
//      （全角标点、全角空格、希腊字母、`①`/`㎏` 这类兼容字符都不动）；不改大小写、
//      不删内部空白、不转义。
//   L1 形态：单行（toSingleLine，换行/制表变空格 + 连续空白压成 1 个）
//          多行（toMultiLine，保留 \n，制表变空格，CRLF→LF）
//   L2 角色：身份字段白名单拒绝（isIdentifierCharset，不做静默改写）；编码额外先把全角段
//          折成半角（foldFullwidth，`Ａ－１`≡`A-1`），再判白名单/禁空白/至少一个字符；
//          名称 = L0 + L1 单行（不再额外改写，判重交给 nameMatchKey）；自由文本只判长度。
//   派生数据（search_text、判重键）在服务端，随便洗且永不回写。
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

// ---------------------------------------------------------------------------
// L0 通用清洗：所有文本字段的第一段，无一例外。
// 做四件事：NFC 合成、剥不可见、**全角字母数字转半角**、两端 trim。
// NFC 放最前（2026-11-01）：`é` 的合成式与分解式是同一个字，不合成会让"肉眼一样"的两个值
// 存成两份、比对不上；NFC 是可逆规范化，不改可见字形。
// 全角字母数字转半角（2026-11-01，按用户拍板"从源头掐烂"）：全角 `Ａ`-`Ｚ`/`ａ`-`ｚ`/`０`-`９`
// 对任何字段都没有正面价值——它们是打字机/终端等宽对齐与老输入法的遗留，今天只来自误触
// Shift+空格 或从 Word/PDF/旧 ERP 粘贴。于是在唯一入口一次转干净：`ＴＣＬ`→`TCL`、
// `Ｐ１００１`→`P1001`、`１２Ｖ`→`12V`，名称/编码/规格/别名/备注全部一致。
// 只转**字母数字**，全角标点（，。：（））与全角空格不动——那些是中文书写习惯，
// 空格由 L1 压成半角。宽度归一只有这一个实现，别在调用点再写一遍正则。
// ---------------------------------------------------------------------------
const FULLWIDTH_ALNUM_RE = /[\uFF10-\uFF19\uFF21-\uFF3A\uFF41-\uFF5A]/g;

export function foldFullwidthAlnum(s: string): string {
  return s.replace(FULLWIDTH_ALNUM_RE, (ch) =>
    String.fromCharCode(ch.charCodeAt(0) - 0xfee0),
  );
}

export function cleanText(raw: unknown): string {
  return typeof raw === 'string'
    ? foldFullwidthAlnum(stripInvisible(raw.normalize('NFC'))).trim()
    : '';
}

// ---------------------------------------------------------------------------
// L1 形态：只看"这个字段能不能换行"。
// 单行字段里的换行/制表只可能来自粘贴，语义是"分隔"而不是"换行"——必须先变空格再压空白，
// 不能像 stripInvisible 那样直接删：删了会把两个词粘成一个（`公牛\n插座` → `公牛插座`，
// 粘贴 Excel 两列关键词也会粘成 `可乐KELE插座` 一条，永远搜不到）。
// ---------------------------------------------------------------------------
const SINGLELINE_BREAK_RE = /[\t\n\r\v\f]/g;
const WHITESPACE_RUN_RE = /\s+/g;

export function toSingleLine(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  // 先把换行/制表变空格，再走 L0（NFC + 剥不可见 + 全角字母数字转半角 + trim），最后压空白
  return cleanText(raw.replace(SINGLELINE_BREAK_RE, ' '))
    .replace(WHITESPACE_RUN_RE, ' ')
    .trim();
}

// 多行（备注等 textarea）：保留 \n（换行在这里是语义），CRLF/CR 统一成 LF，制表变空格，
// 其余不可见字符照剥。**不做内部空白压缩、不合并空行**——那是用户排版，改了就是可见变化。
const MULTILINE_KEEP_LF_RE =
  /[\u0000-\u0009\u000B\u000C\u000E-\u001F\u007F-\u009F\u200B\u200E\u200F\u202A-\u202E\u2060\uFEFF]/g;

export function toMultiLine(raw: unknown): string {
  // 不能复用 cleanText：INVISIBLE_RE 含 `\u0000-\u001F`（即 `\n`），走那条路会把正文换行也剥掉。
  if (typeof raw !== 'string') return '';
  return foldFullwidthAlnum(
    raw
      .normalize('NFC')
      .replace(/\r\n?/g, '\n')
      .replace(/[\t\v\f]/g, ' ')
      .replace(MULTILINE_KEEP_LF_RE, ''),
  ).trim();
}

// 名称/标识"至少有一个可检索字符"（2026-11-01）：字符集与搜索分词白名单
// （server/src/common/utils/search-text.ts 的 normalize）保持一致——不同步的话会出现
// "建档成功但任何关键词都搜不到"（纯符号名、纯 emoji 名），这类 bug 用户只觉得系统坏了。
const SEARCHABLE_CHAR_RE = /[\p{Script=Latin}\p{Script=Han}\p{Script=Greek}\p{Script=Cyrillic}\d]/u;
export function hasSearchableChar(s: string): boolean {
  return SEARCHABLE_CHAR_RE.test(s);
}

// 全角转半角（2026-10-31，2026-11-01 扩到编码）：折**整段** U+FF01–FF5E 与 U+3000。
// 两处用途：
//   ① 派生数据——搜索归一（search-text 的 search_text）与防重比对键（product-duplicate
//      的 normalizeForDup）。搜索侧理由：白名单只认 Latin/Han/Greek/Cyrillic/数字，全角字母
//      属 Script=Common，会被整段替换成空格 → 名称写成全角的商品用任何关键词都搜不到。
//   ② 编码（身份字段，见 normalizeCodeInput）：编码的规范形式是 ASCII，`Ａ－１` 与 `A-1`
//      必须落成同一个码。只转字母数字（L0 的 foldFullwidthAlnum）会留下"字母转了、标点没转"
//      的分裂，同一意图两种下场。
// 不做 NFKC 兼容字符替换——"①"→"1"、`㎏`→`kg` 会改语义，那些字符由白名单拒。
// 名称等自由文本**不用**它（全角标点是书写习惯，见 normalizeNameText）。
export function foldFullwidth(s: string): string {
  return s
    .replace(/[\uFF01-\uFF5E]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/\u3000/g, ' ');
}

// 身份字段（编码等）的字符集白名单（2026-11-01）：半角 ASCII 可打印（0x21–0x7E，**不含空格**）
// + 汉字，其余一律拒绝。空格在编码里没有正面价值：`A B` 与 `AB` 是两条肉眼几乎不可分的
// 档案，扫码枪/CSV/口头核对又极易吃掉或带上空格。
// 与"写前洗干净"的分工：编码先做宽度归一（`Ｐ1001`→`P1001`、`Ａ－１`→`A-1`，见
// normalizeCodeInput），因为同一件东西不该因输入法不同落成两个码；折完仍越界的字符
// （希腊字母、重音字母、`①`/`㎏` 这类兼容字符、空格）直接拒，不做静默替换。
// 白名单天然闭合——没枚举到的一律拒，不需要预想全角/零宽/组合字符/同形希腊字母这些形态。
// 只用于身份语义的字段（商品编码；用户名/单号都是系统生成或 ASCII，未收紧）。
const IDENTIFIER_ILLEGAL_RE = /[^\x21-\x7E\u4E00-\u9FFF]/;
export const IDENTIFIER_CHARSET_MESSAGE = '只能使用半角字母、数字、符号和汉字';
export function isIdentifierCharset(s: string): boolean {
  return !IDENTIFIER_ILLEGAL_RE.test(s);
}

// 名称归一 = L1 单行形态（2026-11-01 收口到 toSingleLine）：连续空白压成单个半角空格 +
// trim + 剥不可见 + 全角字母数字转半角（在 L0 里，2026-11-01 按用户拍板"从源头掐烂"）。
// 名称的语义在可见字符序列上，空白只承担"分隔"作用——不归一时
// 「正        泰」与「正 泰」是两个肉眼相同的名称，唯一索引形同虚设（REQUIREMENTS 5.5 品牌去重）。
// 保留这个独立名字是因为调用面广（写入口 nameField、比对 nameMatchKey、导入按名解析），
// 实现只有 toSingleLine 一份，别在这里再写一遍链式 replace。
// 宽度变体现在进不来（`ＴＣＬ` 在 L0 就变 `TCL`），`lower(name)` 唯一索引因此覆盖全部形态；
// `nameMatchKey` 里那次折宽度只对"改规则之前入库的存量"有意义。
export function normalizeNameText(s: unknown): string {
  return toSingleLine(s);
}

// 名称匹配归一键（2026-10-25 P2，2026-10-28 增加空白折叠）：剥不可见 + 折叠内部空白 +
// trim + 小写——档案按名匹配（保存预检/联想随手建/导入按名解析）的唯一比对形态。
// 与写入口 nameField 同一 normalizeNameText，保证「输入侧存什么」与「比对侧比什么」同口径；
// 存量脏档不迁移也靠它在内存里归一即对上（防重 normalizeForDup 更激进：折全部全角字符
// 含标点、且删除全部空白，用于商品名+规格+品牌的疑似重复提示，与"名称身份"是两件事，故不复用）。
export function nameMatchKey(s: unknown): string {
  if (!s) return '';
  // 比对键是派生数据，可以放宽到"肉眼看着一样就算同一个"：折宽度（`ＴＣＬ`≡`TCL`）+ 小写。
  // 入库值不折（nameField 原样存）——于是全角变体不会被静默改正，但判重/联想/按名解析
  // 仍能认出来，代价是极少数并发建档能并存两条（品牌合并功能收口）。
  return foldFullwidth(normalizeNameText(s)).toLowerCase();
}

// 名称域（2026-10-24，2026-11-01 加可检索性护栏）：L1 单行（空白压成单个空格）+ 必填 + 长度，
// 再要求"至少一个字母/数字/汉字"。最后这条防的是"建档成功但永远搜不到"——纯符号名（`!!!`）
// 与纯 emoji 名（`🐛`）能过必填与长度，却进不了搜索词袋（词袋白名单见 search-text.ts），
// 用户只会觉得系统坏了。与搜索白名单共用一套字符集判断（hasSearchableChar）。
export function nameField(label: string, max: number) {
  return z
    .string()
    .transform((s) => normalizeNameText(s))
    .pipe(
      z
        .string()
        .min(1, `请输入${label}名称`)
        .max(max, `${label}名称最长 ${max} 个字符`)
        .refine(hasSearchableChar, `${label}名称至少要有一个字母、数字或汉字`),
    );
}

// 可空短文本（规格等「可空 + 非名称」域）：L1 单行 + 长度护栏，剥完为空归一 null。
// 与 nameField 共用 toSingleLine 单源，差别在可空与文案；调用方按差量/全量语义自行包
// .default(null) / .optional()。
// 单行语义（2026-11-01 修正）：粘贴进来的换行/制表现在**变空格**而不是被删掉——
// `公牛\n插座` 曾变成 `公牛插座`，两个词粘死、搜索与肉眼都不对。
export function nullableTextField(label: string, max: number) {
  return z
    .string()
    .transform((s) => toSingleLine(s))
    .pipe(z.string().max(max, `${label}最长 ${max} 个字符`))
    .transform((s) => s || null)
    .nullable();
}

// 可空多行文本（备注等 textarea 域，2026-10-28；2026-11-01 换 L1 多行形态）：保留 \n
// （换行在这里是语义），制表变空格，其余不可见照剥；空串归一 null。
// 与旧版差别：制表不再被删成空（`a\tb` 曾变 `ab`），且首尾 trim 由 toMultiLine 统一做。
export function nullableTextAreaField(label: string, max: number) {
  return z
    .string()
    .transform((s) => toMultiLine(s))
    .pipe(z.string().max(max, `${label}最长 ${max} 个字符`))
    .transform((s) => s || null)
    .nullable();
}

// 必填单行非名称域（用户名/别名等）：L1 单行 + 长度护栏。与 nullableTextField 同一 L1 内核，
// 只是必填、且带可选 min/max 文案覆盖。登录与建档用的是同一个工厂（auth.ts / system.ts），
// 所以"写入怎么洗、登录怎么洗"天然对称，不会出现存进去能改、输回去登不上。
export function requiredTextField(
  label: string,
  max: number,
  opts?: { min?: number; minMessage?: string; maxMessage?: string },
) {
  const min = opts?.min ?? 1;
  return z
    .string()
    .transform((s) => toSingleLine(s))
    .pipe(
      z
        .string()
        .min(min, opts?.minMessage ?? `请输入${label}`)
        .max(max, opts?.maxMessage ?? `${label}最长 ${max} 个字符`),
    );
}

// 可空单行文本列（导入列等：允许空串 ''，语义由调用方决定）：L1 单行 + 长度护栏。
// normalizeName=true 时走名称归一（导入品牌名等名称域，保证与写入口同口径，
// 否则 "正  泰" 会绕过名称去重入库）。
export function boundedTextField(label: string, max: number, normalizeName = false) {
  return z
    .string()
    .transform((s) => (normalizeName ? normalizeNameText(s) : toSingleLine(s)))
    .pipe(z.string().max(max, `${label}最长 ${max} 个字符`));
}

// 查询关键词（2026-10-25 P5；2026-11-01 修为 L1 单行）：空串语义不变（falsy = 不过滤，
// 服务端各消费点核实过）；max 缺省不设限（保持各入参原上限语义，brand/unit/category 的
// 100 在调用处传）。分词族消费端（splitKeywords）本就免疫，此处统一双保险。
// 必须走 L1 而不是"剥不可见"：粘贴 Excel 两列关键词（`可乐\nKELE\t插座`）曾被剥成
// `可乐KELE插座` 一条词，永远搜不到。
// 超长必须带中文文案（2026-10-26）：裸 max 会吐 zod 英文原文，而它经
// ZodValidationPipe 原样进用户可见 message，前端 defineApi 也直接 toast 它
export function searchKeyword(max?: number) {
  const base = z.string().transform((s) => toSingleLine(s));
  return (max != null ? base.pipe(z.string().max(max, `关键字最长 ${max} 个字符`)) : base).optional();
}
