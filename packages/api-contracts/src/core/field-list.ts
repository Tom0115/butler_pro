export function fieldList<Shape extends Record<string, unknown>, const Ex extends readonly PropertyKey[]>(
  schema: { shape: Shape },
  ...exclude: Ex
): ReadonlyArray<Exclude<keyof Shape & string, Ex[number]>> {
  const skip = new Set<PropertyKey>(exclude);
  return Object.keys(schema.shape).filter(
    (key): key is Exclude<keyof Shape & string, Ex[number]> => !skip.has(key),
  );
}
