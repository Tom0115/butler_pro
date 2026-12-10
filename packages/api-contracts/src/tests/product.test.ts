// 改价正数校验回归锁（金额比较由 money-kernel Decimal 完成）：
// 关键锁的不是"0 被拒"而是"垃圾输入不炸"——zod v4 链式 refine 前道失败不短路，
// dec() 对非金额文本抛 MoneyError，若裸用会把 VALIDATION_FAILED 炸成 500。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  AUTO_CODE_MAX_DIGITS,
  AUTO_CODE_PREFIX,
  AUTO_CODE_RESERVED_MESSAGE,
  AUTO_CODE_RESERVED_PATTERN,
  AUTO_CODE_WATERMARK_PATTERN,
  CODE_NEEDS_CHAR_MESSAGE,
  CODE_SPACE_MESSAGE,
  IDENTIFIER_CHARSET_MESSAGE,
  normalizeCodeInput,
} from '../product/code.js';
import { PRODUCT_BATCH_IDS_MAX } from '../product/constants.js';
import {
  STOCK_RANGE_MESSAGE_TEXT,
  ProductBatchCategorySchema,
  ProductBatchIdsSchema,
  ProductBatchStatusSchema,
  ProductCreateSchema,
  ProductDeleteSchema,
  ProductUpdatePriceSchema,
  ProductUpdateSchema,
} from '../product/save.js';
import { ProductImportRowDtoSchema } from '../product/import/row.js';
import { validationSummary } from '../core/validation.js';
import type { z } from 'zod';

const parse = (input: unknown) => ProductUpdatePriceSchema.safeParse(input);

// 建档最小合法体（其余字段全走默认）
const baseSave = { code: 'E2E-TEST-1', unitId: '1', salePrice: '5' } as const;

test('商品名卫生：剥不可见字符与首尾空白后入库（requiredTextField 接入，2026-10-25）', () => {
  const r = ProductCreateSchema.safeParse({ ...baseSave, name: ' \u200B可乐\u200B ' });
  assert.ok(r.success);
  assert.equal(r.data.name, '可乐');
});

test('商品名剥完为空 → 拒绝（请输入商品名称）', () => {
  const r = ProductCreateSchema.safeParse({ ...baseSave, name: '\u200B\u200B' });
  assert.ok(!r.success && r.error.issues.some((i) => i.message === '请输入商品名称'));
});

test('规格卫生（nullableTextField，2026-10-25）：剥除+trim 入库、空归一 null，三入口同源', () => {
  // 保存：脏规格净化，空白规格归 null；契约不填缺省（2026-11-26 起缺席=undefined，建档收口层兜 null）
  const saved = ProductCreateSchema.parse({ ...baseSave, name: '测试品', spec: ' \u200B500g\u200B ' });
  assert.equal(saved.spec, '500g');
  assert.equal(ProductCreateSchema.parse({ ...baseSave, name: '测试品', spec: '   ' }).spec, null);
  assert.equal(ProductCreateSchema.parse({ ...baseSave, name: '测试品' }).spec, undefined);
  // 编辑差量：undefined = 不改动；脏值净化；显式 null = 清空（version 为必填乐观锁令牌，2026-10-31）
  const updBase = { id: '1', version: 0, ...baseSave, name: '测试品' };
  assert.equal(ProductUpdateSchema.parse(updBase).spec, undefined);
  assert.equal(ProductUpdateSchema.parse({ ...updBase, spec: ' 777g ' }).spec, '777g');
  assert.equal(ProductUpdateSchema.parse({ ...updBase, spec: null }).spec, null);
  // 导入行：'' 口径（unitName/salePrice 为行必填项）
  assert.equal(
    ProductImportRowDtoSchema.parse({ name: '测试品', unitName: '个', salePrice: '5', spec: ' \u200B500g ' }).spec,
    '500g',
  );
  assert.equal(
    ProductImportRowDtoSchema.parse({ name: '测试品', unitName: '个', salePrice: '5', spec: '   ' }).spec,
    '',
  );
});

test('库存上下限：min>max 拒绝；值相等（含字形差异）与单边空通过（Decimal 比较）', () => {
  const bad = ProductCreateSchema.safeParse({ ...baseSave, name: '测试品', minStock: '5', maxStock: '3' });
  assert.ok(!bad.success && bad.error.issues.some((i) => i.message === STOCK_RANGE_MESSAGE_TEXT));
  assert.equal(ProductCreateSchema.safeParse({ ...baseSave, name: '测试品', minStock: '3.00', maxStock: '3' }).success, true);
  assert.equal(ProductCreateSchema.safeParse({ ...baseSave, name: '测试品', minStock: '2' }).success, true);
});

test('库存阈值/期初是数量量纲且非负（2026-11-27 统一）：负值拒收，非负由契约保证', () => {
  const negMin = ProductCreateSchema.safeParse({ ...baseSave, name: '测试品', minStock: '-1' });
  assert.ok(!negMin.success && negMin.error.issues.some((i) => i.message === '库存下限不能为负'));
  const negMax = ProductCreateSchema.safeParse({ ...baseSave, name: '测试品', maxStock: '-0.50' });
  assert.ok(!negMax.success && negMax.error.issues.some((i) => i.message === '库存上限不能为负'));
  const negQty = ProductCreateSchema.safeParse({ ...baseSave, name: '测试品', initialQty: '-1' });
  assert.ok(!negQty.success && negQty.error.issues.some((i) => i.message === '期初库存不能为负'));
  assert.equal(
    ProductCreateSchema.safeParse({
      ...baseSave,
      name: '测试品',
      minStock: '1.5',
      maxStock: '20',
      initialQty: '0',
    }).success,
    true,
  );
  const rowNeg = ProductImportRowDtoSchema.safeParse({
    name: '测试品',
    unitName: '个',
    salePrice: '5',
    minStock: '-2',
  });
  assert.ok(!rowNeg.success && rowNeg.error.issues.some((i) => i.message === '库存下限不能为负'));
  assert.equal(
    ProductImportRowDtoSchema.safeParse({
      name: '测试品',
      unitName: '个',
      salePrice: '5',
      minStock: '0',
      maxStock: '10',
    }).success,
    true,
  );
});

test('商品编码留空即自动（2026-10-31）：新建可省/空白归一 undefined，编辑仍必填', () => {
  // 新建：不传 code 或只填空白 → undefined（服务端在建档事务内分配流水号），不是空串
  const createBase = { unitId: '1', salePrice: '5', name: '测试品' };
  assert.equal(ProductCreateSchema.parse(createBase).code, undefined);
  assert.equal(ProductCreateSchema.parse({ ...createBase, code: '   ' }).code, undefined);
  // 手填仍是原样（剥不可见 + trim），长度上限与必填版同源
  assert.equal(ProductCreateSchema.parse({ ...createBase, code: ' MOD-1 ' }).code, 'MOD-1');
  const tooLong = ProductCreateSchema.safeParse({ ...createBase, code: 'x'.repeat(33) });
  assert.ok(!tooLong.success && tooLong.error.issues.some((i) => i.message === '商品编码最长 32 位'));
  // 编辑：code 可缺省（= 不改编码，2026-11-06 真差量）；传了仍要过字符集/长度，空串不是「不改」而是非法编码
  const updBase = { id: '1', version: 0 };
  assert.equal(ProductUpdateSchema.safeParse(updBase).success, false); // 除 id/version 一个字段都不给 → 至少一项
  assert.equal(ProductUpdateSchema.safeParse({ ...updBase, code: '' }).success, false);
  assert.equal(ProductUpdateSchema.parse({ ...updBase, code: ' MOD-1 ' }).code, 'MOD-1');
});

test('商品编辑真差量（2026-11-06）：四大业务字段都可省，未传键不出现在解析结果里', () => {
  const parsed = ProductUpdateSchema.parse({ id: '1', version: 3, name: '新名称' });
  assert.equal(parsed.name, '新名称');
  // 没传的键必须是 undefined（不是被 default 填成旧值/空值）——这正是「只发改动键就不会覆盖别人」的前提
  assert.equal(parsed.salePrice, undefined);
  assert.equal(parsed.unitId, undefined);
  assert.equal(parsed.code, undefined);
  assert.equal(parsed.status, undefined);
  assert.equal(parsed.remark, undefined);
  // 只改状态、只改价格、只改单位都各自成立
  assert.equal(ProductUpdateSchema.safeParse({ id: '1', version: 3, status: 'disabled' }).success, true);
  assert.equal(ProductUpdateSchema.safeParse({ id: '1', version: 3, salePrice: '0' }).success, true);
  assert.equal(ProductUpdateSchema.safeParse({ id: '1', version: 3, unitId: '2' }).success, true);
  // 只有 id/version 仍必须拒（避免空 patch 白涨版本）
  const empty = ProductUpdateSchema.safeParse({ id: '1', version: 3 });
  assert.ok(!empty.success && empty.error.issues.some((i) => i.message === '至少要提交一个要改动的字段'));
});

test('商品删除要版本令牌：缺 version 直接拒（与品牌/单位/分类同口径）', () => {
  assert.equal(ProductDeleteSchema.safeParse({ id: '1' }).success, false);
  assert.equal(ProductDeleteSchema.safeParse({ id: '1', version: 0 }).success, true);
  assert.equal(ProductDeleteSchema.safeParse({ id: '1', version: -1 }).success, false);
});

test('自动编码保留段（2026-10-31；编辑语义 2026-11-01 收紧）：新建手填 P+数字一律拒；编辑放行原码、改到保留段由服务层拒', () => {
  const createBase = { unitId: '1', salePrice: '5', name: '测试品' };
  const updBase = { id: '1', version: 0, unitId: '1', salePrice: '5', name: '测试品' };
  for (const code of ['P1001', 'p1001', 'P1', 'p0007']) {
    const c = ProductCreateSchema.safeParse({ ...createBase, code });
    assert.ok(
      !c.success && c.error.issues.some((i) => i.message === AUTO_CODE_RESERVED_MESSAGE),
      `新建 ${code} 应被拒`,
    );
  }
  // 编辑不拦保留段（契约层）：自动分配的商品编码正是 P+数字，回传原码必须能过契约，
  // 否则自动码商品完全无法编辑；「改成新的保留段值」由服务层比对 before.code 后拒
  //（product-update.service.ts resolveProductCode 的保留段门）。
  assert.equal(ProductUpdateSchema.parse({ ...updBase, code: 'P1001' }).code, 'P1001');
  assert.equal(ProductUpdateSchema.safeParse({ ...updBase, code: 'A B' }).success, false);
  // 只拦"P + 纯数字"：带分隔符/字母的、纯数字的（存量手填码）都放行
  for (const code of ['P-1001', 'PK1001', '1001', 'P1A', 'AP1001']) {
    assert.equal(
      ProductCreateSchema.safeParse({ ...createBase, code }).success,
      true,
      `${code} 应放行`,
    );
  }
  // 自动分配产出必然落在这段里（前缀与判定同一来源，防两处各写一个字面量）
  assert.ok(AUTO_CODE_RESERVED_PATTERN.test(`${AUTO_CODE_PREFIX}1001`));
  // 水位扫描形态字节钉死（18 位是 ::bigint 溢出安全界，改坏会崩 resync）
  assert.equal(AUTO_CODE_WATERMARK_PATTERN, `^${AUTO_CODE_PREFIX}[0-9]{1,${AUTO_CODE_MAX_DIGITS}}$`);
  assert.equal(AUTO_CODE_WATERMARK_PATTERN, '^P[0-9]{1,18}$');
  // RESERVED 是全量判定、WATERMARK 是其 18 位截断安全子集
  const watermarkRe = new RegExp(AUTO_CODE_WATERMARK_PATTERN);
  assert.ok(watermarkRe.test('P' + '9'.repeat(18)));
  assert.ok(!watermarkRe.test('P' + '9'.repeat(19)));
  assert.ok(AUTO_CODE_RESERVED_PATTERN.test('P' + '9'.repeat(19)));
});

test('编码严格归一化（2026-11-01）：全角段转半角 → 禁空白 → 字符集 → 至少一个字符', () => {
  const createBase = { unitId: '1', salePrice: '5', name: '测试品' };
  const updBase = { id: '1', version: 0, unitId: '1', salePrice: '5', name: '测试品' };
  const create = (code: string) => ProductCreateSchema.safeParse({ ...createBase, code });
  const msgOf = (code: string) => {
    const r = create(code);
    return r.success ? `OK:${r.data.code}` : r.error.issues.map((i) => i.message).join(' | ');
  };
  const spaceMessage = `商品编码${CODE_SPACE_MESSAGE}`;
  const charsetMessage = `商品编码${IDENTIFIER_CHARSET_MESSAGE}`;
  const needsCharMessage = `商品编码${CODE_NEEDS_CHAR_MESSAGE}`;

  // ① 全角段（U+FF01–FF5E）整段折半角：`Ａ－１` 与 `A-1` 必须是同一个码
  assert.equal(msgOf('Ａ－１'), 'OK:A-1');
  assert.equal(msgOf('ＡＢＣ（1）'), 'OK:ABC(1)');
  assert.equal(msgOf('ＡＢＣ'), 'OK:ABC');

  // ② 空白形态统一后一律拒（半角空格 / 全角空格 / 制表 / 换行同一个文案）
  for (const code of ['A B', 'ABC　开关', 'A\tB', 'A\nB']) {
    assert.equal(msgOf(code), spaceMessage, `${JSON.stringify(code)} 应报不能含空格`);
  }
  // 首尾空白仍按 trim 静默吃掉（没人故意带首尾空格），不算内部空白
  assert.equal(msgOf('  A-1  '), 'OK:A-1');
  assert.equal(msgOf('A\u00A0B'), spaceMessage, 'nbsp 穿过归一，由空白门拒');
  assert.equal(msgOf('A\uFEFFB'), 'OK:AB', 'BOM 在归一中被剥除');

  // ③ 白名单外的字符：希腊字母、带重音字母、兼容字符、其他语种（全角标点已转掉，不再是拒因）
  for (const code of ['Ω1', 'é1', '①', '㎏', 'Ж1']) {
    assert.equal(msgOf(code), charsetMessage, `${code} 应被字符集拒`);
  }

  // ④ 纯符号不再放行：编码是身份，至少要有一个字母/数字/汉字（否则建了也永远搜不到）
  for (const code of ['!!!', '...', '---', '()']) {
    assert.equal(msgOf(code), needsCharMessage, `${code} 应报至少一个字符`);
  }

  // ⑤ 长度按归一后算：32 通过、33 拒（`Ａ` 折成 `A` 后不占两位）
  assert.equal(create('A'.repeat(32)).success, true);
  assert.equal(msgOf('A'.repeat(33)), '商品编码最长 32 位');
  assert.equal(create('Ａ'.repeat(32)).success, true);

  // ⑥ 保留段：全角形态归一后仍撞 P+数字（不会被静默建成系统号）
  for (const code of ['Ｐ1001', 'P１００１', 'Ｐ１００１', 'ｐ1001']) {
    const c = create(code);
    assert.ok(
      !c.success && c.error.issues.some((i) => i.message === AUTO_CODE_RESERVED_MESSAGE),
      `新建 ${code} 应被保留段拒`,
    );
    // 编辑回传自动码是允许的（自动码商品必须可编辑）
    assert.equal(ProductUpdateSchema.safeParse({ ...updBase, code }).success, true, `编辑 ${code} 应放行`);
  }

  // ⑦ 幂等：归一后再归一必须不变（规则只在 normalizeCodeInput 里一处实现）
  for (const code of ['Ａ－１', '  A-1  ', '货架A-01', '\u200BX-1\u200B']) {
    const once = normalizeCodeInput(code);
    assert.equal(normalizeCodeInput(once), once, `${JSON.stringify(code)} 归一不幂等`);
  }
  // 零宽照旧剥除（粘贴常见）
  assert.equal(msgOf('\u200BX-1\u200B'), 'OK:X-1');
});

test('编辑不再有确认放行口（2026-11-02 唯一性交给数据库唯一索引）：confirmed 作为未知字段被拒收', () => {
  const base = { id: '1', version: 0, ...baseSave, name: '测试品' };
  const parsed = ProductUpdateSchema.safeParse({ ...base, confirmed: true });
  assert.ok(!parsed.success);
  assert.ok(parsed.error.issues.some((i) => i.code === 'unrecognized_keys' && i.keys.includes('confirmed')));
});

test('编辑乐观锁令牌（2026-10-31）：version 必填且非负整数', () => {
  // 缺省必须被拒——若给 default(0)，旧表单不回传令牌会永远命中 CAS，等于静默关掉防护（坑 74 口径）
  const noVersion = ProductUpdateSchema.safeParse({ id: '1', ...baseSave, name: '测试品' });
  assert.ok(!noVersion.success && noVersion.error.issues.some((i) => i.path.join('.') === 'version'));
  const base = { id: '1', ...baseSave, name: '测试品' };
  assert.equal(ProductUpdateSchema.parse({ ...base, version: 0 }).version, 0);
  assert.equal(ProductUpdateSchema.parse({ ...base, version: 7 }).version, 7);
  assert.equal(ProductUpdateSchema.safeParse({ ...base, version: -1 }).success, false);
  assert.equal(ProductUpdateSchema.safeParse({ ...base, version: 1.5 }).success, false);
});

test('商品域收尾卫生（2026-10-25 P1）：编码/备注/别名条目三处同源剥除', () => {
  // 编码：剥除 + trim 后过原有长度/必填护栏
  const saved = ProductCreateSchema.parse({ ...baseSave, name: '测试品', code: ' \u200BX-1\u200B ' });
  assert.equal(saved.code, 'X-1');
  // 备注：剥完为空归 null（null 语义不变），脏值净化
  assert.equal(ProductCreateSchema.parse({ ...baseSave, name: '测试品', remark: '   ' }).remark, null);
  assert.equal(ProductCreateSchema.parse({ ...baseSave, name: '测试品', remark: ' 赠\u200B品 ' }).remark, '赠品');
  // 别名条目：剥除后过禁逗号护栏；剥完为空拒（中文文案）
  const withAlias = ProductCreateSchema.safeParse({ ...baseSave, name: '测试品', aliases: [' 肥宅\u200B水 '] });
  assert.ok(withAlias.success);
  assert.deepEqual(withAlias.success && withAlias.data.aliases, ['肥宅水']);
  const emptyAlias = ProductCreateSchema.safeParse({ ...baseSave, name: '测试品', aliases: ['\u200B'] });
  assert.ok(!emptyAlias.success && emptyAlias.error.issues.some((i) => i.message === '别名不能为空'));
  // 导入行：全列剥除（品牌名/分类路径示例）
  const row = ProductImportRowDtoSchema.parse({
    name: '测试品', unitName: '个', salePrice: '5',
    brandName: ' 农\u200B心 ', categoryPath: ' 食品/饮料 ', code: ' X-2 ', aliases: ' a,b ',
  });
  assert.equal(row.brandName, '农心');
  assert.equal(row.categoryPath, '食品/饮料');
  assert.equal(row.code, 'X-2');
  assert.equal(row.aliases, 'a,b');
});

// 0 是合法售价（赠品/清仓/待定价）：改价与建档/编辑表单同一下界，负价才非法（2026-11-02 统一）
test('改价：零值各形态通过（与建档表单同下界）', () => {
  for (const v of ['0', '0.0', '0.00']) {
    const r = parse({ id: '1', salePrice: v, expectedSalePrice: '1.00' });
    assert.equal(r.success, true, `${v} 应通过`);
  }
});

test('改价：正数文本通过', () => {
  for (const v of ['0.01', '5', '12.3', '9999999999.99']) {
    assert.equal(
      parse({ id: '1', salePrice: v, expectedSalePrice: '1.00' }).success,
      true,
      `${v} 应通过`,
    );
  }
});

test('改价：负数拒绝（售价不能为负，前道防线）', () => {
  const r = parse({ id: '1', salePrice: '-5' });
  assert.ok(!r.success && r.error.issues.some((i) => i.message === '售价不能为负'));
});

test('改价：垃圾文本 safeParse 不抛（refine 全函数锁，防 500 回归）', () => {
  for (const v of ['abc', '', '1e3', 'NaN', 'Infinity']) {
    let threw = false;
    let ok = true;
    try {
      ok = parse({ id: '1', salePrice: v }).success;
    } catch {
      threw = true;
    }
    assert.equal(threw, false, `${v} 不得让 safeParse 抛异常`);
    assert.equal(ok, false, `${v} 应判失败`);
  }
});

test('改价：number 类型拒绝；两价都缺报「请填写新价格」', () => {
  assert.ok(!parse({ id: '1', salePrice: 5 }).success);
  const r = parse({ id: '1' });
  assert.ok(!r.success && r.error.issues.some((i) => i.message === '请填写新价格'));
});

// 批量入参是**集合**语义（2026-11-04 商品域审查 F2）：重复 id 不去重会让 skipped 与审计把同一行
// 说两遍，也会让「单次最多 200 个」的名额被重复项占掉 → 契约末尾按集合去重（idListField）
test('批量 ids：重复 id 按集合去重（保持首次出现顺序）', () => {
  const r = ProductBatchIdsSchema.parse({ ids: ['3', '1', '3', '1', '2'] });
  assert.deepEqual(r.ids, ['3', '1', '2']);
  // 去重发生在上限判定之后：200 个不同 id 仍合法，去重不得让「>200」被静默放过
  const many = Array.from({ length: PRODUCT_BATCH_IDS_MAX }, (_, i) => String(i + 1));
  assert.equal(ProductBatchIdsSchema.parse({ ids: many }).ids.length, PRODUCT_BATCH_IDS_MAX);
  assert.equal(ProductBatchIdsSchema.safeParse({ ids: [...many, String(PRODUCT_BATCH_IDS_MAX + 1)] }).success, false);
  assert.equal(ProductBatchIdsSchema.safeParse({ ids: [] }).success, false);
});

test('写契约 strict：未知字段拒收并给出字段级中文定位（2026-12-01）', () => {
  const fieldsOf = (
    schema: { safeParse: (value: unknown) => z.ZodSafeParseResult<unknown> },
    body: unknown,
  ) => {
    const result = schema.safeParse(body);
    assert.ok(!result.success);
    return validationSummary(result.error).details.map((d) => d.field);
  };

  const updateUnknown = ProductUpdateSchema.safeParse({ id: '1', version: 0, salePirce: '21.00' });
  assert.ok(!updateUnknown.success);
  const updateSummary = validationSummary(updateUnknown.error);
  assert.deepEqual(updateSummary.details[0], { field: 'salePirce', message: '出现未知字段：salePirce' });
  assert.ok(updateSummary.message.startsWith('salePirce: 出现未知字段：salePirce'));

  assert.ok(!ProductUpdateSchema.safeParse({ id: '1', version: 0, name: '新名', salePirce: '21.00' }).success);
  assert.ok(fieldsOf(ProductUpdateSchema, { id: '1', version: 0, initialQty: '5' }).includes('initialQty'));
  assert.ok(
    fieldsOf(ProductCreateSchema, { name: '测试品', unitId: '1', salePrice: '5', purhcasePrice: '9' }).includes(
      'purhcasePrice',
    ),
  );
  assert.ok(
    fieldsOf(ProductCreateSchema, { name: '测试品', unitId: '1', salePrice: '5', status: 'disabled' }).includes('status'),
  );
  assert.ok(
    fieldsOf(ProductUpdatePriceSchema, { id: '1', salePrice: '21', expectedSaleprice: '19.9' }).includes(
      'expectedSaleprice',
    ),
  );
  const multi = fieldsOf(ProductUpdateSchema, { id: '1', version: 0, foo: 1, bar: 2 });
  assert.deepEqual(multi.slice(0, 2), ['foo', 'bar']);
  assert.equal(multi.filter((field) => field === 'foo' || field === 'bar').length, 2);

  assert.equal(ProductUpdateSchema.safeParse({ id: '1', version: 0, name: '新名' }).success, true);
  assert.equal(ProductCreateSchema.safeParse({ name: '测试品', unitId: '1', salePrice: '5' }).success, true);
  assert.equal(
    ProductUpdatePriceSchema.safeParse({ id: '1', salePrice: '21', expectedSalePrice: '19.9' }).success,
    true,
  );
  assert.equal(ProductUpdatePriceSchema.safeParse({ id: '1', salePrice: '21' }).success, false);
  assert.equal(ProductUpdatePriceSchema.safeParse({ id: '1', purchasePrice: '21' }).success, false);
  assert.equal(ProductUpdatePriceSchema.safeParse({ id: '1', purchasePrice: null }).success, false);
});

test('商品批量/删除契约 strict：未知字段拒收（Wave 1）', () => {
  assert.ok(!ProductBatchIdsSchema.safeParse({ ids: ['1'], extra: 1 }).success);
  assert.ok(!ProductBatchCategorySchema.safeParse({ ids: ['1'], categoryId: null, extra: 1 }).success);
  assert.ok(!ProductBatchStatusSchema.safeParse({ ids: ['1'], status: 'disabled', extra: 1 }).success);
  assert.ok(!ProductDeleteSchema.safeParse({ id: '1', version: 0, extra: 1 }).success);

  assert.equal(ProductBatchIdsSchema.safeParse({ ids: ['1'] }).success, true);
  assert.equal(ProductBatchCategorySchema.safeParse({ ids: ['1'], categoryId: null }).success, true);
  assert.equal(ProductBatchStatusSchema.safeParse({ ids: ['1'], status: 'disabled' }).success, true);
  assert.equal(ProductDeleteSchema.safeParse({ id: '1', version: 0 }).success, true);
});
