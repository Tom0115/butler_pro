// text-field 单测（随 pnpm test:packages）：净化语义与校验边界
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hasSearchableChar, stripInvisible, toMultiLine, toSingleLine } from '../core/text-clean.js';
import {
  importColumn,
  nullableTextAreaField,
  nullableTextField,
  nullableTightTextField,
  requiredTextField,
  searchKeyword,
  tightTextField,
} from '../core/text-field.js';

const brandName = requiredTextField('品牌名称', 50);
const usernameLike = requiredTextField('用户名', 50, { min: 1, minMessage: '请输入用户名' });
const specText = nullableTextField('规格', 50);

test('nullableTextField：可空短文本卫生——剥除 + trim + 空→null + 超长拒', () => {
  assert.equal(specText.parse(' \u200B500g\u200B '), '500g');
  assert.equal(specText.parse('   '), null);
  assert.equal(specText.parse(''), null);
  assert.equal(specText.parse(null), null);
  assert.equal(specText.safeParse('x'.repeat(51)).success, false);
  const bad = specText.safeParse('x'.repeat(51));
  assert.ok(bad.success === false && bad.error.issues[0].message === '规格最长 50 个字符');
});

test('stripInvisible：比对侧（server normalizeForDup）复用的字符集契约', () => {
  assert.equal(stripInvisible('可\u200B乐\u2060\u0000'), '可乐');
  assert.equal(stripInvisible('\u202E方向覆盖\u202C'), '方向覆盖');
  assert.equal(stripInvisible('🐛与文字保留'), '🐛与文字保留');
});

test('stripInvisible：非字符串入参归一空串（沿用防 500 语义）', () => {
  assert.equal(stripInvisible(undefined), '');
  assert.equal(stripInvisible(123 as unknown), '');
});

test('stripInvisible：保留 ZWJ/ZWNJ，仅剥 U+200B 等零宽字符（2026-10-28 修正）', () => {
  const family = '👨\u200D👩\u200D👧';
  assert.equal(stripInvisible(family), family);
  assert.equal(stripInvisible('a\u200Bb\u200Ec\u200Fd'), 'abcd');
});

test('toSingleLine：制表/换行转空格、连续空白折叠、保留 ZWJ/ZWNJ', () => {
  assert.equal(toSingleLine(' 正\t泰 '), '正 泰');
  assert.equal(toSingleLine('正\n\n泰'), '正 泰');
  assert.equal(toSingleLine('正\u3000泰'), '正 泰');
  assert.equal(toSingleLine('a\u200Cb'), 'a\u200Cb'); // ZWNJ 保留
  assert.equal(toSingleLine('a\u200Db'), 'a\u200Db'); // ZWJ 保留
  assert.equal(toSingleLine(undefined), '');
});

test('requiredTextField：名称内部连续空白折叠为单个半角空格（2026-10-28）', () => {
  const brandName = requiredTextField('品牌名称', 50);
  assert.equal(brandName.parse('正        泰'), '正 泰');
  assert.equal(brandName.parse('正　泰'), '正 泰'); // 全角空格 U+3000
  assert.equal(brandName.parse('正\u00A0泰'), '正 泰'); // 不换行空格 U+00A0
  assert.equal(brandName.parse('  正  泰  '), '正 泰');
  // 单个空格与英文名保持原样
  assert.equal(brandName.parse('正泰 CHINT'), '正泰 CHINT');
  assert.equal(brandName.parse('Schneider Electric'), 'Schneider Electric');
  // 制表/换行先转单个空格再折叠（不再与前后词粘连）；NUL 等其余控制符照删
  assert.equal(brandName.parse('A\x00B\nC\tD'), 'AB C D');
  assert.equal(brandName.parse('正\t泰'), '正 泰');
});

test('searchKeyword：剥不可见 + trim，缺省 undefined，缺省档 100，max 可覆盖（2026-10-25 P5；2026-11-30 统一档）', () => {
  assert.equal(searchKeyword().parse(' 农\u200B心 '), '农心');
  assert.equal(searchKeyword().parse(''), '');
  assert.equal(searchKeyword().parse(undefined), undefined);
  assert.equal(searchKeyword().safeParse('x'.repeat(100)).success, true);
  assert.equal(searchKeyword().safeParse('x'.repeat(101)).success, false);
  assert.equal(searchKeyword(5).safeParse('x'.repeat(6)).success, false);
  assert.equal(searchKeyword(5).safeParse('x'.repeat(5)).success, true);
});

// 超长文案（2026-10-26）：这个 message 会原样进用户可见输出（服务端 ZodValidationPipe
// 拼进 BizException.message；前端 defineApi 直接 toast），裸 max 会吐 zod 英文原文
test('searchKeyword：超长给中文文案，不是 zod 英文原文', () => {
  const bad = searchKeyword().safeParse('x'.repeat(101));
  assert.ok(bad.success === false);
  assert.equal(bad.error.issues[0].message, '关键字最长 100 个字符');
});

test('净化：零宽字符被剥（视觉相同 → 字节相同的重档防线）', () => {
  const r = brandName.parse('施\u200B耐德');
  assert.equal(r, '施耐德');
});

test('净化：制表/换行转空格、NUL 剥除，emoji 与各国文字保留', () => {
  assert.equal(brandName.parse('A\x00B\nC\tD'), 'AB C D');
  assert.equal(brandName.parse('🐛牌'), '🐛牌');
  assert.equal(brandName.parse('正泰 CHINT'), '正泰 CHINT');
});

test('长度按 Unicode 码点计（zod v4，与 PG varchar 一致）：26 码点/51 UTF-16 单元的 emoji 名仍过 max 50——此例即两种计数的判别用例（2026-12-09 钉）', () => {
  const emoji = 'A' + '🐛'.repeat(24);
  assert.equal(emoji.length, 49);
  assert.equal([...emoji].length, 25);
  assert.equal(brandName.safeParse(emoji).success, true);
  const codepointCounted = 'A' + '🐛'.repeat(25);
  assert.equal([...codepointCounted].length, 26);
  assert.equal(codepointCounted.length, 51);
  assert.equal(brandName.safeParse(codepointCounted).success, true);
  const family = '👨\u200D👩\u200D👧';
  assert.equal(brandName.parse(`家${family}`), `家${family}`);
});

test('requiredTextField：剥不可见 + trim + min/max，文案可定制（2026-10-28 收口手写副本）', () => {
  const code = requiredTextField('商品编码', 32, {
    minMessage: '请输入商品编码',
    maxMessage: '商品编码最长 32 位',
  });
  assert.equal(code.parse(' \u200BX-1\u200B '), 'X-1');
  const empty = code.safeParse('\u200B');
  assert.ok(empty.success === false && empty.error.issues[0].message === '请输入商品编码');
  const long = code.safeParse('x'.repeat(33));
  assert.ok(long.success === false && long.error.issues[0].message === '商品编码最长 32 位');
  const uname = requiredTextField('用户名', 50, {
    min: 2,
    minMessage: '用户名至少 2 位',
    maxMessage: '用户名最长 50 位',
  });
  assert.ok(uname.safeParse('x').success === false);
  assert.equal(uname.safeParse('x').error?.issues[0].message, '用户名至少 2 位');
});

test('importColumn：允许空串（导入列口径），normalizeName 开关切名称归一（2026-10-28）', () => {
  assert.equal(importColumn('规格', 50).parse('  \u200B500g '), '500g');
  assert.equal(importColumn('规格', 50).parse('   '), '');
  assert.equal(importColumn('品牌名', 50).parse(' 正\t泰 '), '正 泰');
  // 非名称列也走 L1 单行（2026-11-01）：制表变空格而不是被删掉，`正\t泰` 不等于 `正泰`
  assert.equal(importColumn('品牌名', 50).parse(' 正\t泰 '), '正 泰');
});

test('净化后 trim：剥完露出的首尾空白一并去掉', () => {
  assert.equal(brandName.parse('\u200B  德力西  \uFEFF'), '德力西');
});

test('剥后为空被 min 拦（全零宽输入 = 空名）', () => {
  assert.equal(brandName.safeParse('\u200B\u200B').success, false);
});

test('长度边界：50 个汉字过、51 拒；文案含 label', () => {
  assert.equal(brandName.safeParse('牌'.repeat(50)).success, true);
  assert.equal(brandName.safeParse('牌'.repeat(51)).success, false);
  const bad = brandName.safeParse('');
  assert.equal(bad.success, false);
  assert.ok(bad.success === false && bad.error.issues[0].message.includes('品牌'));
});

// 备注等 textarea 多行域（2026-10-28）：nullableTextField 会把 \n 一起剥掉，
// 导致用户敲的回车全丢；nullableTextAreaField 必须保留正文换行。
test('nullableTextAreaField：保留正文换行（textarea 域），CRLF/CR 统一为 LF', () => {
  const remark = nullableTextAreaField('备注', 200);
  assert.equal(remark.parse('第一行\n第二行'), '第一行\n第二行');
  assert.equal(remark.parse('第一行\r\n第二行\r第三行'), '第一行\n第二行\n第三行');
});

test('nullableTextAreaField：其余不可见字符照剥、制表变空格、首尾换行与空白 trim、空→null', () => {
  const remark = nullableTextAreaField('备注', 200);
  // 制表变空格（2026-11-01 L1b）：旧版把 \t 当不可见字符删掉，`内容\t仍保留` 会粘成
  // `内容仍保留`；制表在文本里是分隔符，删了就改写了词边界。
  assert.equal(remark.parse('\n  内容\u200B\u0000\t仍保留  \n'), '内容 仍保留');
  assert.equal(remark.parse('a\tb'), 'a b');
  assert.equal(remark.parse('\n\n  \n'), null);
  assert.equal(remark.parse(''), null);
  assert.equal(remark.parse(null), null);
});

test('nullableTextAreaField：长度上限按字符计（含换行），超长给中文文案', () => {
  const remark = nullableTextAreaField('备注', 10);
  assert.equal(remark.safeParse('一二三四五\n六七八九').success, true);
  const bad = remark.safeParse('x'.repeat(11));
  assert.ok(bad.success === false && bad.error.issues[0].message === '备注最长 10 个字符');
});

test('toMultiLine：非字符串入参归一空串（沿用 stripInvisible 的防 500 语义）', () => {
  assert.equal(toMultiLine(undefined), '');
  assert.equal(toMultiLine(123 as unknown), '');
});

// 粘贴粘词（2026-11-01 修）：stripInvisible 是"删除"语义，单行字段直接吃换行/制表会把
// 两个词粘成一个——粘贴 Excel 两列关键词（`可乐\nKELE\t插座`）曾变成 `可乐KELE插座`
// 一条词，splitKeywords 按空白切不开，于是永远搜不到。L1 必须"先变空格再压空白"。
test('L1 单行：粘贴进来的换行/制表变空格，不粘词（2026-11-01）', () => {
  assert.equal(toSingleLine('公牛\n插座'), '公牛 插座');
  assert.equal(toSingleLine('A\tB\r\nC'), 'A B C');
  assert.equal(nullableTextField('规格', 50).parse('公牛\n插座'), '公牛 插座');
  assert.equal(requiredTextField('用户名', 50).parse('a\tb'), 'a b');
  // 关键词是最容易踩的入口：Excel 多列复制
  assert.equal(searchKeyword().parse('可乐\nKELE\t插座'), '可乐 KELE 插座');
  // 多行字段只把制表变空格、保留换行
  assert.equal(toMultiLine('a\tb\nc'), 'a b\nc');
});

// NFC（2026-11-01）：`é` 的分解式与合成式肉眼一样、字节不同；不合成会存成两份。
// NFC 是可逆规范化（不改可见字形），与"折全角"（改字符）不是一类东西。
test('L0 通用：NFC 合成 + 剥不可见 + trim（2026-11-01）', () => {
  assert.equal(toSingleLine('e\u0301clair'), '\u00e9clair');
  assert.equal(toSingleLine('  \u200B内容\u200B  '), '内容');
  assert.equal(toMultiLine('e\u0301'), '\u00e9');
});

test('幂等：同一个值洗两遍不变（清洗不许"越洗越短"）', () => {
  const samples = [' 正  泰 ', 'A\tB\nC', '可乐（大瓶）', 'ＴＣＬ 电视', '  \u200Bx\u200B '];
  for (const s of samples) {
    assert.equal(toSingleLine(toSingleLine(s)), toSingleLine(s), `单行 ${JSON.stringify(s)}`);
    assert.equal(toMultiLine(toMultiLine(s)), toMultiLine(s), `多行 ${JSON.stringify(s)}`);
  }
});

// 名称不再有"至少一个可检索字符"这道门（2026-11-01 删除）：三形态索引的 raw 保留符号，
// 纯符号名（`★★★`）也能被精确阶段搜到，门守的危害（建档成功但永远搜不到）已不存在；
// 剩下的"难辨认"是业务/界面的事，不该让建档失败。商品编码仍用同一判定（见 product.test.ts）。
test('requiredTextField：纯符号 / 纯 emoji 名称照存（名称无检索门）', () => {
  for (const ok of ['!!!', '（）', '🐛', '🍺🍺']) {
    assert.equal(brandName.parse(ok), ok, `${ok} 应原样通过`);
  }
  // 判定函数本身还在（编码门用）：词内容白名单（\p{L}\p{N}，单源 2026-11-29）之外的字符返回 false
  assert.equal(hasSearchableChar('牌'), true);
  assert.equal(hasSearchableChar('A'), true);
  assert.equal(hasSearchableChar('Ω'), true);
  assert.equal(hasSearchableChar('🐛'), false);
  assert.equal(hasSearchableChar('한글'), true, '韩文属字母（\\p{L}）');
  assert.equal(hasSearchableChar('٣'), true, '阿拉伯数字属数字（\\p{N}）');
  assert.equal(hasSearchableChar('①'), true, '圈号属数字（\\p{No}），收编≠NFKC 替换');
  assert.equal(hasSearchableChar('!!!'), false);
  assert.equal(hasSearchableChar('　'), false, '全角空格是墙不是词内容');
  assert.equal(hasSearchableChar('【】'), false);
  // 必填与长度照旧，且留空只报「请输入」一条
  const empty = brandName.safeParse('   ');
  assert.ok(!empty.success);
  assert.deepEqual(empty.error.issues.map((i) => i.message), ['请输入品牌名称']);
  assert.equal(usernameLike.parse('!!!'), '!!!');
  assert.ok(!usernameLike.safeParse('').success);
  assert.ok(!usernameLike.safeParse('a'.repeat(51)).success);
});

// 全角字母数字在 L0 统一转半角（2026-11-01 定稿，用户拍板"从源头掐烂"）：全角 `Ａ`-`Ｚ`/
// `ａ`-`ｚ`/`０`-`９` 对任何字段都没有正面价值（打字机等宽对齐与老输入法的遗留，今天只来自
// 误触 Shift+空格 或从 Word/PDF 旧表粘贴），所以在唯一入口转干净。好处是 `ＴＣＬ` 与 `TCL`
// 不可能各存一条，`lower(name)` 唯一索引覆盖全部形态；代价是用户看到的值会被改写（可见变化），
// 这是本轮唯一接受的写法级改写。全角标点与全角空格不在此列（前者是中文书写习惯，后者由 L1 压半角）。
test('L0/L1：全角字母数字转半角，全角标点与全角空格不转（2026-11-01）', () => {
  assert.equal(toSingleLine('ＴＣＬ 电视'), 'TCL 电视');
  assert.equal(toSingleLine('第１２３号'), '第123号');
  assert.equal(toSingleLine('ＡＢＣ　开关'), 'ABC 开关'); // 全角空格 → 半角空格（L1 压空白）
  assert.equal(toSingleLine('１２Ｖ 电池'), '12V 电池');
  // 全角标点不动（中文书写习惯）
  assert.equal(toSingleLine('可乐（大瓶）'), '可乐（大瓶）');
  // 名称入库走同一套：全角被转，不再有"两个档案"
  assert.equal(toSingleLine('ＴＣＬ 电视'), 'TCL 电视');
  assert.equal(brandName.parse('ＴＣＬ'), 'TCL');
  assert.equal(brandName.parse('第１２３号'), '第123号');
  assert.equal(brandName.parse('可乐（大瓶）'), '可乐（大瓶）');
  // 空白压缩保留（2026-11-01 用户拍定）
  assert.equal(brandName.parse('正　　泰'), '正 泰');
  assert.equal(brandName.parse('正\t泰'), '正 泰');
});

test('tightTextField：去全部空白（含全角空格/制表），必填与长度护栏保留', () => {
  const f = tightTextField('用户名', 50);
  assert.equal(f.parse(' john doe '), 'johndoe');
  assert.equal(f.parse('a\tb'), 'ab');
  assert.equal(f.parse('a　b'), 'ab'); // 全角空格
  assert.ok(!f.safeParse('   ').success);
  assert.ok(!f.safeParse('a'.repeat(51)).success);
  assert.ok(!tightTextField('用户名', 50, { min: 2, minMessage: '用户名至少 2 位' }).safeParse('a').success);
});

test('nullableTightTextField：去全部空白，空→null，超长拒', () => {
  const f = nullableTightTextField('电话', 20);
  assert.equal(f.parse(' 138 0000 0000 '), '13800000000');
  assert.equal(f.parse('   '), null);
  assert.equal(f.parse(''), null);
  assert.equal(f.parse(null), null);
  assert.ok(!f.safeParse('1'.repeat(21)).success);
});

test('requiredTextField：min>1 缺省文案是「至少 N 个字符」（2026-12-09，此前误给「请输入」）', () => {
  const f = requiredTextField('用户名', 50, { min: 2 });
  const bad = f.safeParse('x');
  assert.ok(!bad.success);
  assert.equal(bad.error.issues[0].message, '用户名至少 2 个字符');
  assert.equal(f.safeParse('xy').success, true);
});

test('不可见字符集登记表单源：同一字符单行/多行两侧同步剥除（双正则由登记表派生，2026-12-09 收口手抄副本）', () => {
  for (const ch of ['\u0000', '\u200b', '\u202e', '\u2060', '\ufeff', '\u0085']) {
    assert.equal(toSingleLine(`a${ch}b`), 'ab', `单行 ${JSON.stringify(ch)}`);
    assert.equal(toMultiLine(`a${ch}b`), 'ab', `多行 ${JSON.stringify(ch)}`);
  }
  assert.equal(toMultiLine('a\nb'), 'a\nb');
  assert.equal(toMultiLine('a\r\nb\rc'), 'a\nb\nc');
});

test('管线顺序：NFC 先于断行归一（§E「NFC 最先」，2026-12-09 起代码字面遵守）', () => {
  assert.equal(toSingleLine('e\u0301\nclair'), '\u00e9 clair');
  assert.equal(toMultiLine('e\u0301\r\nclair'), '\u00e9\nclair');
});
