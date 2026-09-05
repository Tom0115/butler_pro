import { Descriptions, Drawer, Table, Tag, Typography } from 'antd';
import { useQuery } from '@tanstack/react-query';
import {
  PURCHASE_ORDER_STATUS_NAMES,
  type PurchaseOrderItemDto,
} from '@butler/api-contracts';
import { purchaseApi } from '../../api/purchase';
import { money } from '../../utils/format';
import { PURCHASE_STATUS_COLOR } from './constants';

/** 采购单详情抽屉：单据头 + 明细 + 入库批次（3.2） */
export function PurchaseDetailDrawer({
  detailId,
  onClose,
}: {
  detailId: number | null;
  onClose: () => void;
}) {
  const detailQuery = useQuery({
    queryKey: ['purchase', 'detail', detailId],
    queryFn: () => purchaseApi.purchaseDetail({ id: detailId! }),
    enabled: detailId != null,
  });

  return (
    <Drawer
      title={detailQuery.data ? `采购单 ${detailQuery.data.orderNo}` : '采购单详情'}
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
              { key: 's', label: '供应商', children: detailQuery.data.supplierName },
              {
                key: 'st',
                label: '状态',
                children: (
                  <Tag color={PURCHASE_STATUS_COLOR[detailQuery.data.status]}>
                    {PURCHASE_ORDER_STATUS_NAMES[detailQuery.data.status]}
                  </Tag>
                ),
              },
              { key: 'd', label: '单据日期', children: detailQuery.data.orderDate },
              { key: 'e', label: '预计到货', children: detailQuery.data.expectedArrivalDate ?? '—' },
              { key: 't', label: '金额', children: money(detailQuery.data.totalAmount) },
              { key: 'f', label: '运费', children: money(detailQuery.data.freight) },
              { key: 'l', label: '物流单号', children: detailQuery.data.logisticsNo ?? '—' },
              { key: 'c', label: '开单人', children: detailQuery.data.creatorName },
              { key: 'r', label: '备注', children: detailQuery.data.remark ?? '—', span: 2 },
              ...(detailQuery.data.cancelReason
                ? [{ key: 'cr', label: '取消原因', children: detailQuery.data.cancelReason, span: 2 }]
                : []),
            ]}
          />
          <Typography.Title level={5} style={{ marginTop: 16 }}>
            明细
          </Typography.Title>
          <Table<PurchaseOrderItemDto>
            rowKey="id"
            size="small"
            pagination={false}
            dataSource={detailQuery.data.items ?? []}
            columns={[
              { title: '商品', dataIndex: 'productName', ellipsis: true },
              { title: '编码', dataIndex: 'productCode', width: 70 },
              {
                title: '订购/已收',
                key: 'qty',
                width: 110,
                render: (_v, r) => `${r.orderedQty} / ${r.receivedQty}`,
              },
              { title: '单价', dataIndex: 'unitPrice', width: 90, render: money },
              { title: '金额', dataIndex: 'amount', width: 100, render: money },
            ]}
          />
          {(detailQuery.data.receipts ?? []).length > 0 && (
            <>
              <Typography.Title level={5} style={{ marginTop: 16 }}>
                入库批次
              </Typography.Title>
              {(detailQuery.data.receipts ?? []).map((rc) => (
                <div key={rc.id} style={{ marginBottom: 12 }}>
                  <Typography.Text strong>
                    {rc.receiptNo}
                  </Typography.Text>
                  <Typography.Text type="secondary" style={{ marginLeft: 8 }}>
                    {rc.createdAt} · {rc.operatorName} · 合计 {money(rc.totalAmount)}（运费 {money(rc.freight)}）
                  </Typography.Text>
                  <Table
                    rowKey={(r) => `${rc.id}-${r.productId}`}
                    size="small"
                    pagination={false}
                    style={{ marginTop: 4 }}
                    dataSource={rc.items}
                    columns={[
                      { title: '商品', dataIndex: 'productName', ellipsis: true },
                      { title: '数量', dataIndex: 'qty', width: 80 },
                      { title: '单价', dataIndex: 'unitPrice', width: 90, render: money },
                      { title: '金额', dataIndex: 'amount', width: 100, render: money },
                    ]}
                  />
                </div>
              ))}
            </>
          )}
        </>
      )}
    </Drawer>
  );
}
