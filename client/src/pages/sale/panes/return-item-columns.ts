import type { ProColumn } from '@/components/ui/pro-table';
import type { SaleReturnDto } from '@butler/api-contracts';
import { money } from '@/utils/format';

// 退货明细 display 列单源（2026-10-10 自 ReturnDetail.vue 上提：详情页与列表明细底窗
// 同族同源，对齐销售 item-columns 模式）：#/商品名称/编码/规格/单位/数量/退回单价/
// 税率/税额/金额。空快照由服务端回退档案值，空位显示 —；弱值降噪经槽位降档（税率 0/
// 税额 0 是"有值但无业务含义"的默认值）——槽位在消费方模板提供
const dash = (v: unknown) => (v == null || v === '' ? '—' : String(v));
type ReturnItem = SaleReturnDto['items'][number];

export function returnItemColumns(): ProColumn[] {
  return [
    { key: 'productName', title: '商品名称', minWidth: 180 },
    { key: 'productCode', title: '编码', width: 100, format: (r) => dash((r as ReturnItem).productCode) },
    { key: 'spec', title: '规格型号', width: 130, format: (r) => dash((r as ReturnItem).spec) },
    { key: 'unitName', title: '单位', width: 60, align: 'center', format: (r) => dash((r as ReturnItem).unitName) },
    { key: 'qty', title: '数量', width: 90, align: 'right' },
    { key: 'preDiscountUnitPrice', title: '折前价', width: 96, align: 'right', format: (r) => ((r as ReturnItem).preDiscountUnitPrice == null ? '' : money((r as ReturnItem).preDiscountUnitPrice as string)) },
    { key: 'finalUnitPrice', title: '退回单价', width: 100, align: 'right', format: (r) => money((r as ReturnItem).finalUnitPrice as string) },
    { key: 'taxRate', title: '税率', width: 80, align: 'right', slot: 'taxRate' },
    { key: 'taxAmount', title: '税额', width: 100, align: 'right', slot: 'taxAmount' },
    { key: 'lineAmount', title: '金额', width: 110, align: 'right', format: (r) => money((r as ReturnItem).lineAmount as string) },
    { key: 'remark', title: '备注', width: 120, format: (r) => dash((r as ReturnItem).remark) },
  ];
}
