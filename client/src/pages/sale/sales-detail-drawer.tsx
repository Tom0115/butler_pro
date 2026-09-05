import { Descriptions, Drawer, Table, Tag, Typography } from 'antd';
import { useQuery } from '@tanstack/react-query';
import {
  PAYMENT_METHOD_NAMES,
  SALES_ORDER_STATUS_NAMES,
  type SalesOrderDto,
} from '@butler/api-contracts';
import { salesApi } from '../../api/sales';
import { money } from '../../utils/format';
import { SALES_STATUS_COLOR } from './constants';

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
          <Table<NonNullable<SalesOrderDto['items']>[number]>
            rowKey="id"
            size="small"
            pagination={false}
            dataSource={detailQuery.data.items}
            columns={[
              { title: '商品', dataIndex: 'productName', ellipsis: true },
              { title: '数量', dataIndex: 'qty', width: 80 },
              { title: '成交价', dataIndex: 'unitPrice', width: 90, render: money },
              { title: '折扣', dataIndex: 'discountRate', width: 70, render: (v) => `${v}%` },
              { title: '金额', dataIndex: 'amount', width: 100, render: money },
            ]}
          />
        </>
      )}
    </Drawer>
  );
}
