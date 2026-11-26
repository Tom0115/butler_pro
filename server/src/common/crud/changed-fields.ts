export function changedFields<TField extends PropertyKey>(
  fields: readonly TField[],
  dto: { [K in TField]?: unknown },
  before: { [K in TField]?: unknown },
): Set<TField> {
  return new Set(fields.filter((key) => dto[key] !== undefined && dto[key] !== before[key]));
}
