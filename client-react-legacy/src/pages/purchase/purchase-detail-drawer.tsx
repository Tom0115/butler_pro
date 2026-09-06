import { Drawer, Descriptions, Tag, Typography } from 'antd';
import type { ValueGetterParams } from 'ag-grid-community';
import { useQuery } from '@tanstack/react-query';
import {
  PURCHASE_ORDER_STATUS_NAMES,
  type PurchaseOrderItemDto,
  type PurchaseReceiptItemDto,
} from '@butler/api-contracts';
import { purchaseApi } from '../../api/purchase';
import { money } from '../../utils/format';
import { PURCHASE_STATUS_COLOR } from './constants';
import { AgTable, type AgTableColumn } from '../../components/ag-table';

/** 抽屉内无定高容器：autoHeight 随内容增长，由抽屉体滚动 */
const AUTO_HEIGHT = { domLayout: 'autoHeight' } as const;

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

  const itemColumns: AgTableColumn<PurchaseOrderItemDto>[] = [
    { field: 'productName', headerName: '商品', flex: 1, minWidth: 140, tooltipField: 'productName' },
    { field: 'productCode', headerName: '编码', width: 70 },
    {
      colId: 'qty',
      headerName: '订购/已收',
      width: 110,
      valueGetter: (p: ValueGetterParams<PurchaseOrderItemDto>) =>
        p.data ? `${p.data.orderedQty} / ${p.data.receivedQty}` : '',
    },
    { field: 'unitPrice', headerName: '单价', width: 90, valueFormatter: (p) => money(p.value) },
    { field: 'amount', headerName: '金额', width: 100, valueFormatter: (p) => money(p.value) },
  ];

  const receiptItemColumns: AgTableColumn<PurchaseReceiptItemDto>[] = [
    { field: 'productName', headerName: '商品', flex: 1, minWidth: 140, tooltipField: 'productName' },
    { field: 'qty', headerName: '数量', width: 80 },
    { field: 'unitPrice', headerName: '单价', width: 90, valueFormatter: (p) => money(p.value) },
    { field: 'amount', headerName: '金额', width: 100, valueFormatter: (p) => money(p.value) },
  ];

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
          <AgTable<PurchaseOrderItemDto>
            rowKey="id"
            size="small"
            gridOptions={AUTO_HEIGHT}
            columns={itemColumns}
            rowData={detailQuery.data.items ?? []}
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
                  <AgTable<PurchaseReceiptItemDto>
                    rowKey={(r) => `${rc.id}-${r.productId}`}
                    size="small"
                    style={{ marginTop: 4 }}
                    gridOptions={AUTO_HEIGHT}
                    columns={receiptItemColumns}
                    rowData={rc.items}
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
