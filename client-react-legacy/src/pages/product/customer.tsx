import { PartnerManagePage } from './partner-page';

/** 客户管理（REQUIREMENTS 3.1/5.7；散客不建档，M4 开单时 customer_id 空 = 散客）——共享实现见 partner-page.tsx */
export default function CustomerPage() {
  return <PartnerManagePage kind="customer" />;
}
