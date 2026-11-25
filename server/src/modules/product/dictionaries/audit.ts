export type BrandAuditRow = { name: string; status: string; remark: string | null };

export function brandAuditSnapshot(row: BrandAuditRow): Record<string, unknown> {
  return { name: row.name, status: row.status, remark: row.remark };
}

export type UnitAuditRow = { name: string; status: string };

export function unitAuditSnapshot(row: UnitAuditRow): Record<string, unknown> {
  return { name: row.name, status: row.status };
}

export type BrandDeleteBeforeRow = BrandAuditRow & { version: number };

export type UnitDeleteBeforeRow = UnitAuditRow & { version: number };
