import type { ProColumn } from '@/components/ui/pro-table';
import { money } from '@/utils/format';

// 销售明细 12 列（2026-10-07 doc-table 退役时从 Detail.vue 提为共享——单据详情页与
// 列表底窗同族同源）。弱值降噪列（折扣率 100/税率 0/税额 0）以 slot 交付：
// discountRate / taxRate / taxAmount——消费方模板里用 text-weak span 承接
// （"有值但无业务含义"的默认值降档，与全站弱值语义一致）。

// 数量去尾零（'3.00' → '3'，与开单页合计条同观感）
export function qtyText(q: string): string {
  return String(Number(q));
}

export function saleItemColumns(): ProColumn[] {
  return [
    {
      key: 'productName',
      title: '商品名称',
      minWidth: 200,
      format: (row) => String(row.productName ?? ''),
    },
    { key: 'productCode', title: '编码', width: 100, format: (row) => String(row.productCode ?? '') },
    { key: 'spec', title: '规格型号', width: 130, format: (row) => String(row.spec ?? '') },
    {
      key: 'unitName',
      title: '单位',
      width: 56,
      align: 'center',
      format: (row) => String(row.unitName ?? ''),
    },
    { key: 'qty', title: '数量', width: 80, align: 'right', format: (row) => qtyText(row.qty as string) },
    {
      key: 'catalogUnitPrice',
      title: '档案售价',
      width: 96,
      align: 'right',
      format: (row) => (row.catalogUnitPrice == null ? '' : money(row.catalogUnitPrice as string)),
    },
    {
      key: 'preDiscountUnitPrice',
      title: '折前价',
      width: 96,
      align: 'right',
      format: (row) => (row.preDiscountUnitPrice == null ? '' : money(row.preDiscountUnitPrice as string)),
    },
    { key: 'discountRate', title: '折扣率', width: 80, align: 'right', slot: 'discountRate' },
    {
      key: 'finalUnitPrice',
      title: '折后单价',
      width: 100,
      align: 'right',
      format: (row) => money(row.finalUnitPrice as string),
    },
    { key: 'taxRate', title: '税率', width: 72, align: 'right', slot: 'taxRate' },
    { key: 'taxAmount', title: '税额', width: 92, align: 'right', slot: 'taxAmount' },
    { key: 'lineAmount', title: '金额', width: 110, align: 'right', format: (row) => money(row.lineAmount as string) },
  ];
}
