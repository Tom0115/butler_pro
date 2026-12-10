import { test } from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { defineUpdateBody, fieldList } from '../core/field-list.js';
import { requiredTextField } from '../core/text-field.js';

const AT_LEAST_ONE_MESSAGE = '至少要提交一个要改动的字段';

function makeSaveSchema() {
  return z.strictObject({
    name: requiredTextField('名称', 50),
    code: requiredTextField('编码', 100),
  });
}

test('fields 从 shape 派生：save 键 + extra 键，排除 id/version，顺序钉死', () => {
  const { fields } = defineUpdateBody(makeSaveSchema(), {
    status: z.enum(['a', 'b']).optional(),
  });
  const literalPin: ReadonlyArray<'name' | 'code' | 'status'> = fields;
  assert.ok(literalPin.length > 0);
  assert.deepEqual([...fields], ['name', 'code', 'status']);
});

test('extra 覆盖 save 同名键（extend 语义）：覆盖后的上限生效', () => {
  const { fields, schema } = defineUpdateBody(makeSaveSchema(), {
    code: requiredTextField('编码', 2).optional(),
  });
  assert.ok(fields.includes('code'));
  const tooLong = schema.safeParse({ id: '1', version: 0, code: '123' });
  assert.ok(!tooLong.success);
  const withinOverride = schema.safeParse({ id: '1', version: 0, code: '12' });
  assert.ok(withinOverride.success);
});

test('save 键规则经 partial 保留：超上限仍拒', () => {
  const { schema } = defineUpdateBody(makeSaveSchema(), {});
  const tooLongName = schema.safeParse({ id: '1', version: 0, name: '字'.repeat(51) });
  assert.ok(!tooLongName.success);
});

test('全缺省拒：只带 id/version 报「至少要提交一个要改动的字段」且挂 name 路径', () => {
  const { schema } = defineUpdateBody(makeSaveSchema(), {});
  const r = schema.safeParse({ id: '1', version: 0 });
  assert.ok(!r.success);
  assert.equal(r.error.issues[0]?.message, AT_LEAST_ONE_MESSAGE);
  assert.deepEqual(r.error.issues[0]?.path, ['name']);
});

test('任一字段存在即放行：undefined 缺席可过、字段值可过', () => {
  const { schema } = defineUpdateBody(makeSaveSchema(), {});
  assert.ok(schema.safeParse({ id: '1', version: 0, name: '单位甲' }).success);
  assert.ok(schema.safeParse({ id: '1', version: 0, code: 'C1' }).success);
});

test('id/version 必填：缺 id 缺 version 均拒', () => {
  const { schema } = defineUpdateBody(makeSaveSchema(), {});
  assert.ok(!schema.safeParse({ name: 'x' }).success);
  assert.ok(!schema.safeParse({ version: 0, name: 'x' }).success);
  assert.ok(!schema.safeParse({ id: '1', name: 'x' }).success);
});

test('终端 schema 封口：refine 后 pick 拒绝（同 SEALED 口径）', () => {
  const { schema } = defineUpdateBody(makeSaveSchema(), {});
  const pickOf = (s: z.ZodType) =>
    (s as unknown as { pick: (k: Record<string, true>) => unknown }).pick({});
  assert.throws(() => pickOf(schema));
});

test('fieldList exclude 键必须是 shape 键：拼错编译期红', () => {
  const schema = makeSaveSchema();
  assert.deepEqual(
    [...fieldList(schema, 'code')],
    ['name'],
  );
  fieldList(
    schema,
    // @ts-expect-error exclude 键不在 shape 中须编译报错
    'nane',
  );
});
