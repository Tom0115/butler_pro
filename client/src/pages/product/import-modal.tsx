import { useState } from 'react';
import { Alert, App, Button, Modal, Space, Table, Typography, Upload } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { DownloadOutlined, UploadOutlined } from '@ant-design/icons';
import { useMutation } from '@tanstack/react-query';
import { productApi } from '../../api/product';
import {
  downloadTemplate,
  parseWorkbook,
  toImportRows,
  type ParsedRow,
} from './import-xlsx';

/**
 * 商品 Excel 批量导入视图（REQUIREMENTS 3.1，M2 附带）：
 * 前端 xlsx 解析 → JSON rows 提交（契约 /product/import）→ 逐行反馈成功/失败原因。
 * 模板下载同样前端生成（列表导出同栈，9.3 导出约定）；解析/模板逻辑见 import-xlsx.ts。
 */

interface ImportRowResult {
  row: number;
  name: string;
  code: string | null;
  success: boolean;
  message: string;
}

export function ProductImportModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { message } = App.useApp();
  const [rows, setRows] = useState<ParsedRow[] | null>(null);
  const [fileName, setFileName] = useState('');
  const [result, setResult] = useState<{ results: ImportRowResult[]; successCount: number; failCount: number } | null>(null);

  const reset = () => {
    setRows(null);
    setFileName('');
    setResult(null);
  };

  const close = () => {
    reset();
    onClose();
  };

  const importMut = useMutation({
    mutationFn: (parsed: ParsedRow[]) => productApi.productImport({ rows: toImportRows(parsed) }),
    onSuccess: (data) => {
      setResult(data);
      message.success(`导入完成：成功 ${data.successCount} 行，失败 ${data.failCount} 行`);
    },
  });

  const previewColumns: ColumnsType<ParsedRow> = [
    { title: '行', dataIndex: '__row', width: 50 },
    { title: '编码', dataIndex: 'code', width: 80, render: (v) => v ?? '自动' },
    { title: '名称', dataIndex: 'name', width: 160, ellipsis: true },
    { title: '分类', dataIndex: 'categoryPath', width: 110, ellipsis: true },
    { title: '品牌', dataIndex: 'brandName', width: 90, render: (v) => v ?? '—' },
    { title: '规格', dataIndex: 'spec', width: 100, render: (v) => v ?? '—' },
    { title: '单位', dataIndex: 'unitName', width: 60 },
    { title: '销售价', dataIndex: 'salePrice', width: 80 },
    { title: '期初库存', dataIndex: 'initialQty', width: 80, render: (v) => v ?? 0 },
  ];

  const resultColumns: ColumnsType<ImportRowResult> = [
    { title: '行', dataIndex: 'row', width: 50 },
    { title: '名称', dataIndex: 'name', width: 150, ellipsis: true },
    { title: '编码', dataIndex: 'code', width: 80, render: (v) => v ?? '—' },
    {
      title: '结果',
      dataIndex: 'success',
      width: 70,
      render: (ok: boolean) => (ok ? <Typography.Text type="success">成功</Typography.Text> : <Typography.Text type="danger">失败</Typography.Text>),
    },
    { title: '说明', dataIndex: 'message', ellipsis: true, render: (v) => v || '—' },
  ];

  return (
    <Modal
      title="商品批量导入"
      open={open}
      onCancel={close}
      footer={
        result ? (
          <Button type="primary" onClick={close}>
            完成
          </Button>
        ) : (
          <Space>
            <Button onClick={close}>取消</Button>
            <Button
              type="primary"
              disabled={!rows || rows.length === 0}
              loading={importMut.isPending}
              onClick={() => rows && importMut.mutate(rows)}
            >
              开始导入（{rows?.length ?? 0} 行）
            </Button>
          </Space>
        )
      }
      width={860}
      destroyOnHidden
    >
      {!result ? (
        <>
          <Space style={{ marginBottom: 16 }} wrap>
            <Button icon={<DownloadOutlined />} onClick={downloadTemplate}>
              下载模板
            </Button>
            <Upload
              accept=".xlsx,.xls"
              maxCount={1}
              showUploadList={false}
              beforeUpload={(file) => {
                setResult(null);
                parseWorkbook(file)
                  .then((parsed) => {
                    setRows(parsed);
                    setFileName(file.name);
                    if (!parsed.length) message.warning('未解析到数据行（第一行须为表头）');
                  })
                  .catch(() => {
                    setRows(null);
                    message.error('文件解析失败，请使用导入模板填写');
                  });
                return false;
              }}
            >
              <Button type="primary" icon={<UploadOutlined />}>
                选择 Excel 文件
              </Button>
            </Upload>
          </Space>
          {rows && (
            <Alert
              type="info"
              showIcon
              style={{ marginBottom: 12 }}
              message={`已解析「${fileName}」：共 ${rows.length} 行数据。确认无误后点"开始导入"；单行失败不影响其他行。`}
            />
          )}
          <Table<ParsedRow>
            rowKey="__row"
            size="small"
            columns={previewColumns}
            dataSource={rows ?? []}
            pagination={rows && rows.length > 10 ? { pageSize: 10 } : false}
            locale={{ emptyText: '请先下载模板并选择填好的 Excel 文件' }}
          />
        </>
      ) : (
        <>
          <Alert
            type={result.failCount === 0 ? 'success' : 'warning'}
            showIcon
            style={{ marginBottom: 12 }}
            message={`导入完成：成功 ${result.successCount} 行，失败 ${result.failCount} 行${
              result.failCount > 0 ? '。可修正失败原因后重新导入失败行' : ''
            }`}
          />
          <Table<ImportRowResult>
            rowKey="row"
            size="small"
            columns={resultColumns}
            dataSource={result.results}
            pagination={result.results.length > 10 ? { pageSize: 10 } : false}
          />
        </>
      )}
    </Modal>
  );
}
