import { Component, createRef, type ComponentRef, type RefObject } from 'react';
import { AutoComplete, Button, InputNumber } from 'antd';
import { DeleteOutlined } from '@ant-design/icons';
import type { ICellRenderer, ICellRendererParams } from 'ag-grid-community';
import { money } from '../../utils/format';
import { cmpMoney, discountPriceText, lineAmountText } from '../../utils/money';
import { AgTable, type AgTableColumn } from '../../components/ag-table';
import type { PosLine } from './use-sale-lines';

type InputNumberRef = ComponentRef<typeof InputNumber>;

interface PosLineTableProps {
  lines: PosLine[];
  /** 商品候选（远程搜索结果） */
  productOptions: Array<{ value: number; label: string }>;
  onProductSearch: (text: string) => void;
  /** 数量输入框 ref 表（选中商品后焦点跳数量） */
  qtyRefs: RefObject<Map<number, { focus: () => void }>>;
  patch: (key: number, part: Partial<PosLine>) => void;
  pickProduct: (key: number, productId: number) => void;
  onRateChange: (key: number, listPrice: string, rate: number | null) => void;
  onUnitPriceChange: (key: number, listPrice: string, price: string | null) => void;
  removeLine: (key: number) => void;
}

/** 经 cellRendererParams 注入列级行为的参数 */
interface PosCellShared {
  productOptions: Array<{ value: number; label: string }>;
  onProductSearch: (text: string) => void;
  patch: (key: number, part: Partial<PosLine>) => void;
  pickProduct: (key: number, productId: number) => void;
}

/** 数值格（数量/单价/折扣率）专用参数 */
interface PosNumberCellShared extends PosCellShared {
  read: (row: PosLine) => string | number | null;
  write: (row: PosLine, v: string | number | null) => void;
  stringMode?: boolean;
  min?: string | number;
  max?: string | number;
  /** 数量列传 qtyRefs：mount 时注册 focus 句柄（选中商品后焦点跳数量） */
  qtyRefs?: RefObject<Map<number, { focus: () => void }>>;
}

type PosCellParams = ICellRendererParams<PosLine> & { colDef: { cellRendererParams?: Partial<PosCellShared> } };

function sharedOf(p: PosCellParams): Partial<PosCellShared> {
  return p.colDef.cellRendererParams ?? {};
}

/**
 * 数值输入格（数量/单价/折扣率）。
 * 行内任意一格 patch 都会触发 AG Grid 行刷新；函数式 cellRenderer 会被销毁重建导致
 * 打字丢焦点——必须用类 renderer 且 refresh 返回 true 保持 DOM。
 *
 * 打字期间冻结受控 value（frozenValue = 聚焦时的显示值，此后不再变化）：
 * rc-input-number 的受控同步 effect 在 value prop 变化时会把输入框文本重灌为
 * 格式化值（按 precision 补齐小数）——而打字期间 store 经"patch → AG Grid 刷新"
 * 回流的 value 必然滞后一拍，一旦回灌就吞掉未落框的键入（"12.5" 打成 "1.00.5"）。
 * 冻结后 value prop 在整个聚焦会话内恒定，文本完全由键入驱动；
 * 失焦（或行刷新时已非聚焦）再交还 store 的 canonical 文本。
 */
class PosNumberCell extends Component<PosCellParams> implements ICellRenderer {
  private p: PosCellParams;
  private numRef = createRef<InputNumberRef>();
  private wrapRef = createRef<HTMLSpanElement>();
  // 聚焦期间冻结的受控 value；undefined = 非聚焦，跟随 store（read(row)）。
  // 合法取值含 null（空值输入格），与"未聚焦"哨兵 undefined 区分
  private frozenValue: string | number | null | undefined;

  constructor(props: PosCellParams) {
    super(props);
    this.p = props;
  }

  private get shared(): PosNumberCellShared {
    return sharedOf(this.p) as PosNumberCellShared;
  }

  componentDidMount(): void {
    const key = this.p.data?.key;
    if (key != null) this.shared.qtyRefs?.current?.set(key, { focus: () => this.numRef.current?.focus() });
  }

  componentWillUnmount(): void {
    const key = this.p.data?.key;
    if (key != null) this.shared.qtyRefs?.current?.delete(key);
  }

  refresh(params: PosCellParams): boolean {
    this.p = params;
    // 聚焦中不打断打字（value 已冻结，重渲染无收益）；
    // 非聚焦才跟随 store 重渲染（其他格改动引起的行刷新也要回显）
    if (this.wrapRef.current?.contains(document.activeElement)) return true;
    this.frozenValue = undefined;
    this.forceUpdate();
    return true;
  }

  private handleFocus = () => {
    // 聚焦瞬间冻结当前显示值；此后打字期间 value prop 恒定，
    // rc 受控同步 effect 不触发，不重灌文本
    if (this.frozenValue === undefined && this.p.data) {
      this.frozenValue = this.shared.read(this.p.data);
    }
  };

  private handleChange = (v: string | number | null) => {
    const row = this.p.data;
    if (row) this.shared.write(row, v);
  };

  private handleBlur = () => {
    // 失焦交还受控（canonical 文本）。本回调先于 rc 失焦 flush 触发；flush 补发的
    // onChange 只写 store，行刷新（已非聚焦）后显示即跟随 canonical 值
    if (this.frozenValue === undefined) return;
    this.frozenValue = undefined;
    this.forceUpdate();
  };

  render() {
    const row = this.p.data;
    if (!row) return null;
    const { read, stringMode, min, max } = this.shared;
    return (
      <span ref={this.wrapRef}>
        <InputNumber
          ref={this.numRef}
          stringMode={stringMode}
          min={min}
          max={max}
          precision={2}
          style={{ width: '100%' }}
          value={this.frozenValue !== undefined ? this.frozenValue : read(row)}
          onFocus={this.handleFocus}
          onChange={this.handleChange}
          onBlur={this.handleBlur}
        />
      </span>
    );
  }
}

/**
 * 商品搜索格（AutoComplete + 异步候选）。
 * 输入态为非受控（value=undefined），refresh 后原地 reconcile 不丢焦点不丢已输文本；
 * 回车选中首条兜底沿用 9.9 ⑭（aria-activedescendant 为空或 -1 时显式选首条）。
 */
class PosProductCell extends Component<PosCellParams> implements ICellRenderer {
  private p: PosCellParams;

  constructor(props: PosCellParams) {
    super(props);
    this.p = props;
  }

  refresh(params: PosCellParams): boolean {
    this.p = params;
    this.forceUpdate();
    return true;
  }

  render() {
    const row = this.p.data;
    if (!row) return null;
    const { productOptions, onProductSearch, patch, pickProduct } = sharedOf(this.p) as PosCellShared;
    return (
      <div
        onKeyDown={(e) => {
          // 回车选中首条（3.3 键盘流）：异步选项到达后 rc-select 不自动高亮首条
          // （aria-activedescendant=-1），原生 Enter 落空——此时显式选首条兜底；
          // 已有激活项（aria 指向具体选项）时交给原生路径，不双重触发
          if (e.key !== 'Enter' || productOptions.length === 0) return;
          const activeEl = document.activeElement as HTMLElement | null;
          const active = activeEl?.getAttribute('aria-activedescendant') ?? '';
          if (active && !active.endsWith('-1')) return;
          e.preventDefault();
          pickProduct(row.key, productOptions[0].value);
        }}
      >
        <AutoComplete
          style={{ width: '100%' }}
          value={row.productId != null ? `${row.code} ${row.name}` : undefined}
          options={productOptions}
          onSearch={(t) => {
            onProductSearch(t);
            if (row.productId != null) patch(row.key, { productId: undefined });
          }}
          onSelect={(v) => pickProduct(row.key, Number(v))}
          onFocus={() => onProductSearch('')}
        />
      </div>
    );
  }
}

/** 开单行表格（3.3 手写单据式行内交互，键盘流：回车选中 → 焦点跳数量） */
export function PosLineTable({
  lines,
  productOptions,
  onProductSearch,
  qtyRefs,
  patch,
  pickProduct,
  onRateChange,
  onUnitPriceChange,
  removeLine,
}: PosLineTableProps) {
  const shared: PosCellShared = {
    productOptions,
    onProductSearch,
    patch,
    pickProduct,
  };

  const columns: AgTableColumn<PosLine>[] = [
    {
      colId: 'product',
      headerName: '商品名称（输入回车选中）',
      width: 300,
      cellRenderer: PosProductCell,
      cellRendererParams: shared,
    },
    { field: 'spec', headerName: '规格型号', width: 110, valueFormatter: (p) => p.value ?? '—' },
    {
      colId: 'qty',
      headerName: '数量',
      width: 100,
      cellRenderer: PosNumberCell,
      cellRendererParams: {
        ...shared,
        qtyRefs,
        stringMode: true,
        min: '0',
        read: (row: PosLine) => row.qty,
        write: (row: PosLine, v: string | number | null) => patch(row.key, { qty: v == null ? null : String(v) }),
      } satisfies PosNumberCellShared,
    },
    { field: 'unitName', headerName: '单位', width: 60, valueFormatter: (p) => p.value ?? '—' },
    {
      colId: 'listPrice',
      headerName: '单价',
      width: 110,
      cellRenderer: PosNumberCell,
      cellRendererParams: {
        ...shared,
        stringMode: true,
        min: '0',
        read: (row: PosLine) => (cmpMoney(row.listPrice, 0) === 0 ? null : row.listPrice),
        write: (row: PosLine, v: string | number | null) =>
          patch(row.key, {
            listPrice: v == null ? '0' : String(v),
            unitPrice: discountPriceText(v == null ? '0' : String(v), row.discountRate),
          }),
      } satisfies PosNumberCellShared,
    },
    {
      colId: 'discountRate',
      headerName: '折扣率',
      width: 90,
      cellRenderer: PosNumberCell,
      cellRendererParams: {
        ...shared,
        min: 0.01,
        max: 100,
        read: (row: PosLine) => row.discountRate,
        write: (row: PosLine, v: string | number | null) =>
          onRateChange(row.key, row.listPrice, typeof v === 'number' ? v : null),
      } satisfies PosNumberCellShared,
    },
    {
      colId: 'unitPrice',
      headerName: '折后单价',
      width: 110,
      cellRenderer: PosNumberCell,
      cellRendererParams: {
        ...shared,
        stringMode: true,
        min: '0',
        read: (row: PosLine) => row.unitPrice,
        write: (row: PosLine, v: string | number | null) =>
          onUnitPriceChange(row.key, row.listPrice, v == null ? null : String(v)),
      } satisfies PosNumberCellShared,
    },
    {
      colId: 'amount',
      headerName: '金额',
      width: 110,
      cellClass: 'ag-right-aligned-cell',
      headerClass: 'ag-right-aligned-header',
      valueGetter: (p) =>
        p.data && p.data.productId != null
          ? lineAmountText(p.data.unitPrice ?? '0', p.data.qty ?? '0')
          : '0.00',
      cellRenderer: (p: ICellRendererParams<PosLine, string>) => (
        <span style={{ fontWeight: 600 }}>{money(p.value)}</span>
      ),
    },
    {
      colId: 'actions',
      headerName: '',
      width: 40,
      resizable: false,
      cellRenderer: (p: ICellRendererParams<PosLine>) => (
        <Button
          type="text"
          size="small"
          danger
          icon={<DeleteOutlined />}
          onClick={() => p.data && removeLine(p.data.key)}
        />
      ),
    },
  ];

  return (
    <AgTable<PosLine>
      rowKey="key"
      size="small"
      gridOptions={{ domLayout: 'autoHeight' }}
      columns={columns}
      rowData={lines}
    />
  );
}
