import { Descriptions, Drawer, Tag, Typography } from 'antd';
import { useQuery } from '@tanstack/react-query';
import {
  PAYMENT_METHOD_NAMES,
  SALES_ORDER_STATUS_NAMES,
  type SalesOrderDto,
} from '@butler/api-contracts';
import { salesApi } from '../../api/sales';
import { money } from '../../utils/format';
import { SALES_STATUS_COLOR } from './constants';
import { AgTable, type AgTableColumn } from '../../components/ag-table';

type SalesOrderItem = NonNullable<SalesOrderDto['items']>[number];

/** 销售单详情抽屉：单据头 + 明细（3.3） */
export function SalesDetailDrawer({
  detailId,
  onClose,
}: {
  detailId: number | null;
  onClose: () => void;
}) {
  const detailQuery = useQuery({
    queryKey: ['sale', 'detail', detailId],
    queryFn: () => salesApi.salesDetail({ id: detailId! }),
    enabled: detailId != null,
  });

  return (
    <Drawer
      title={detailQuery.data ? `销售单 ${detailQuery.data.orderNo}` : '销售单详情'}
      width={720}
      open={detailId != null}
      onClose={onClose}
    >
      {detailQuery.data && (
        <>
          <Descriptions
            size="small"
            column={2}
            items={[
              {
                key: 'c',
                label: '客户',
                children: detailQuery.data.customerName ?? '散客',
              },
              {
                key: 'st',
                label: '状态',
                children: (
                  <Tag color={SALES_STATUS_COLOR[detailQuery.data.status]}>
                    {SALES_ORDER_STATUS_NAMES[detailQuery.data.status]}
                  </Tag>
                ),
              },
              { key: 'd', label: '销售日期', children: detailQuery.data.saleDate },
              { key: 't', label: '金额', children: money(detailQuery.data.totalAmount) },
              { key: 'p', label: '已收', children: money(detailQuery.data.paidAmount) },
              {
                key: 'pm',
                label: '支付方式',
                children: PAYMENT_METHOD_NAMES[detailQuery.data.paymentMethod],
              },
              { key: 'o', label: '开单人', children: detailQuery.data.creatorName },
              { key: 'r', label: '备注', children: detailQuery.data.remark ?? '—', span: 2 },
              ...(detailQuery.data.cancelReason
                ? [{ key: 'cr', label: '作废原因', children: detailQuery.data.cancelReason, span: 2 }]
                : []),
            ]}
          />
          <Typography.Title level={5} style={{ marginTop: 16 }}>
            明细
          </Typography.Title>
          <AgTable<SalesOrderItem>
            rowKey="id"
            size="small"
            gridOptions={{ domLayout: 'autoHeight' }}
            columns={
              [
                { field: 'productName', headerName: '商品', flex: 1, minWidth: 140, tooltipField: 'productName' },
                { field: 'qty', headerName: '数量', width: 80 },
                { field: 'unitPrice', headerName: '成交价', width: 90, valueFormatter: (p) => money(p.value) },
                { field: 'discountRate', headerName: '折扣', width: 70, valueFormatter: (p) => `${p.value}%` },
                { field: 'amount', headerName: '金额', width: 100, valueFormatter: (p) => money(p.value) },
              ] satisfies AgTableColumn<SalesOrderItem>[]
            }
            rowData={detailQuery.data.items}
          />
        </>
      )}
    </Drawer>
  );
}
