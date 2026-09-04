import { useState } from 'react';
import {
  App,
  Alert,
  Button,
  Modal,
  Space,
  Table,
  Typography,
  Upload,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { DownloadOutlined, UploadOutlined } from '@ant-design/icons';
import { useMutation } from '@tanstack/react-query';
import * as XLSX from 'xlsx';
import { productApi } from '../../api/product';
import { moneyText } from '../../utils/money';

/**
 * 商品 Excel 批量导入（REQUIREMENTS 3.1，M2 附带）：
 * 前端 xlsx 解析 → JSON rows 提交（契约 /product/import）→ 逐行反馈成功/失败原因。
 * 模板下载同样前端生成（列表导出同栈，9.3 导出约定）。
 */

/** 模板列（顺序即模板列序；解析按列名映射，与契约 ProductImportRowSchema 对应） */
const TEMPLATE_COLUMNS = [
  ['编码', '名称', '别名', '分类', '品牌', '规格', '单位', '成本价', '销售价', '期初库存', '库存下限', '库存上限'],
  ['', '农夫山泉红盖水', '农夫,红盖水', '饮料/水', '农夫山泉', '550ml×24/箱', '箱', 28, 45, 10, 5, 100],
  ['', '康师傅方便面', '酸菜面', '食品', '', '袋', '袋', 2.5, 4, 50, 10, 200],
] as unknown[][];

const FIELD_BY_COLUMN: Record<string, string> = {
  编码: 'code',
  名称: 'name',
  别名: 'aliases',
  分类: 'categoryPath',
  品牌: 'brandName',
  规格: 'spec',
  单位: 'unitName',
  成本价: 'costPrice',
  销售价: 'salePrice',
  期初库存: 'initialQty',
  库存下限: 'minStock',
  库存上限: 'maxStock',
};

/** 解析出的单行（未定字段类型，交契约 zod 校验收口） */
type ParsedRow = Record<string, string | number | undefined> & { __row: number };

/** 模板单元格 → canonical 金额/数量文本（9.10 string 模式）：空/非法为 undefined
 *  （非法形态不静默归 0，交后端逐行反馈"须为数字"） */
function toMoneyText(v: string | number | undefined): string | undefined {
  const raw = typeof v === 'number' ? (Number.isFinite(v) ? v.toString() : '') : (v?.trim() ?? '');
  if (raw === '') return undefined;
  return /^-?\d+(\.\d{1,2})?$/.test(raw) ? moneyText(raw) : undefined;
}

function downloadTemplate() {
  const ws = XLSX.utils.aoa_to_sheet(TEMPLATE_COLUMNS);
  ws['!cols'] = TEMPLATE_COLUMNS[0].map(() => ({ wch: 14 }));
  const guide = XLSX.utils.aoa_to_sheet([
    ['商品批量导入模板 · 填写说明'],
    ['1. 编码：留空则自动生成流水号（从已有最大号顺延）；手填须为纯数字且不与已有重复'],
    ['2. 名称：必填'],
    ['3. 别名：多个用逗号或顿号分隔（如"农夫,红盖水"），单个别名内不能含逗号'],
    ['4. 分类：必填。填大类名，或"大类/小类"（如 饮料/水）；须与分类管理中已建的名称一致'],
    ['5. 品牌：可空；不存在会自动新建'],
    ['6. 规格：可空（如 550ml×24/箱）'],
    ['7. 单位：必填。须与单位管理中已有单位一致（如 瓶/箱/袋）'],
    ['8. 成本价：可空。作为该商品移动加权平均成本的初始值'],
    ['9. 销售价：必填'],
    ['10. 期初库存：可空。>0 时生成一笔"期初"库存流水'],
    ['11. 库存下限/上限：可空。设值后低于下限/高于上限触发库存预警'],
    ['12. 导入逐行独立处理：单行失败不影响其他行，完成后逐行反馈成功/失败原因'],
  ]);
  guide['!cols'] = [{ wch: 90 }];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, '商品导入');
  XLSX.utils.book_append_sheet(wb, guide, '填写说明');
  XLSX.writeFile(wb, '商品导入模板.xlsx');
}

/** 前端解析工作簿为行数组（第一行为表头，按列名映射；数字单元格直取，其余转字符串） */
async function parseWorkbook(file: File): Promise<ParsedRow[]> {
  const buf = await file.arrayBuffer();
  const wb = XLSX.read(buf, { type: 'array' });
  const ws = wb.Sheets[wb.SheetNames[0]];
  const grid = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, defval: null });
  if (grid.length < 2) return [];
  const headers = (grid[0] as Array<string | null>).map((h) => String(h ?? '').trim());
  const rows: ParsedRow[] = [];
  for (let i = 1; i < grid.length; i++) {
    const cells = grid[i] as Array<string | number | null>;
    // 整行全空跳过（Excel 尾部常见空行）
    if (!cells || cells.every((c) => c == null || String(c).trim() === '')) continue;
    const row: ParsedRow = { __row: rows.length + 1 };
    headers.forEach((h, idx) => {
      const field = FIELD_BY_COLUMN[h];
      if (!field) return;
      const cell = cells[idx];
      if (cell == null || String(cell).trim() === '') return;
      row[field] = typeof cell === 'number' ? cell : String(cell).trim();
    });
    rows.push(row);
  }
  return rows;
}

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
    mutationFn: (parsed: ParsedRow[]) =>
      productApi.productImport({
        rows: parsed.map((r) => ({
          code: String(r.code ?? ''),
          name: String(r.name ?? ''),
          aliases: String(r.aliases ?? ''),
          categoryPath: String(r.categoryPath ?? ''),
          brandName: String(r.brandName ?? ''),
          spec: String(r.spec ?? ''),
          unitName: String(r.unitName ?? ''),
          costPrice: toMoneyText(r.costPrice),
          salePrice: toMoneyText(r.salePrice) ?? '',
          initialQty: toMoneyText(r.initialQty),
          minStock: toMoneyText(r.minStock),
          maxStock: toMoneyText(r.maxStock),
        })),
      }),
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
