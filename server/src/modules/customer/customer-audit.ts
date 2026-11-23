export type CustomerAuditRow = {
  name: string;
  status: string;
  contact: string | null;
  phone: string | null;
  address: string | null;
  email: string | null;
  wechat: string | null;
  taxNo: string | null;
  bankName: string | null;
  bankAccount: string | null;
  remark: string | null;
};

export type CustomerDeleteBeforeRow = CustomerAuditRow & { version: number };

export function customerAuditSnapshot(row: CustomerAuditRow): Record<string, unknown> {
  return {
    name: row.name,
    status: row.status,
    contact: row.contact,
    phone: row.phone,
    address: row.address,
    email: row.email,
    wechat: row.wechat,
    taxNo: row.taxNo,
    bankName: row.bankName,
    bankAccount: row.bankAccount,
    remark: row.remark,
  };
}
