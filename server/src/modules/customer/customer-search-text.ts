import { buildSearchBag } from '../../common/utils/search-forms.js';

// 客户 search_text：名称 + 联系人 + 电话
export function buildCustomerSearchText(parts: {
  name: string;
  contact?: string | null;
  phone?: string | null;
}): string {
  return buildSearchBag([parts.name, parts.contact, parts.phone], 'full');
}
