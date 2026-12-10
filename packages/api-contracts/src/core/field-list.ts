import type { z } from 'zod';
import { idField, versionField } from './number-field.js';

const AT_LEAST_ONE_FIELD_MESSAGE = '至少要提交一个要改动的字段';

export function fieldList<
  Shape extends z.core.$ZodShape,
  Config extends z.core.$ZodObjectConfig,
  const Ex extends readonly (keyof Shape & string)[],
>(
  schema: z.ZodObject<Shape, Config>,
  ...exclude: Ex
): ReadonlyArray<Exclude<keyof Shape & string, Ex[number]>> {
  const skip = new Set<PropertyKey>(exclude);
  return Object.keys(schema.shape).filter(
    (key): key is Exclude<keyof Shape & string, Ex[number]> => !skip.has(key),
  );
}

export function defineUpdateBody<
  Shape extends z.core.$ZodShape,
  Config extends z.core.$ZodObjectConfig,
  Extra extends z.core.$ZodLooseShape,
>(saveSchema: z.ZodObject<Shape, Config>, extra: Extra) {
  const body = saveSchema.partial().extend({ ...extra, id: idField(), version: versionField() });
  const fields = fieldList(body, 'id', 'version');
  const schema = body.refine(
    (value) => fields.some((field) => value[field] !== undefined),
    { message: AT_LEAST_ONE_FIELD_MESSAGE, path: ['name'] },
  );
  return { fields, schema };
}
