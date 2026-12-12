import { writeCell, isBaselineBlank } from './cell';
import type { ProColumn, ProRow } from './types';

/**
 * 单元格展示派生的纯函数族：浏览文本 / 编辑初值代理 / title / 零值警示 / 低于下限警示。
 * 只读行数据与列声明，不持状态；entry 语义（基线视同空、锁定格）由 isEntry 开关给出。
 */
export function createCellView(options: {
  isEntry: boolean;
  isLockedCell: (row: ProRow, col: ProColumn) => boolean;
}) {
  const { isEntry } = options;

  // 基线视同空（2026-10-05 第四面对齐）：列声明 baselineBlankWhen 的行上值=基线 → 按
  // 空呈现。三面在此收口：浏览文本、警示（零值/下限）、编辑初值（editValue 代理）；
  // 值层不动。比较含归一形态（cell.ts 单源）
  function cellText<Row extends ProRow>(row: Row, col: ProColumn): string {
    if (isEntry && isBaselineBlank(col, row)) return '';
    const v = row[col.key];
    return col.format ? col.format(row) : v == null ? '' : String(v);
  }

  // 编辑初值对齐基线视同空：无效行的基线值进编辑态从空开始（假数据不上输入框）。
  // 代理对象走原生 v-model 语法（保留 IME 组合守卫）：读 = 门控值，写 = 直写行真值
  function editValue<Row extends ProRow>(row: Row, col: ProColumn): { value: string | null } {
    const blank = isEntry && isBaselineBlank(col, row);
    return {
      get value() {
        return blank ? '' : ((row[col.key] as string | null) ?? null);
      },
      set value(v: string | null) {
        writeCell(row, col.key, v);
      },
    };
  }

  // 展示态 title：硬锁定格带归属说明；普通格全文兜底（列宽拖拽后看全）
  function displayTitle<Row extends ProRow>(row: Row, col: ProColumn): string | undefined {
    const text = cellText(row, col);
    if (isEntry && options.isLockedCell(row, col)) {
      return text ? `${text}\n（由档案带出，不可编辑）` : '由档案带出，不可编辑';
    }
    return text || undefined;
  }

  // 金额列零值警示（warnZero）：原值为 0 时浏览态染红（判原值不判显示文本，空白不标）；
  // 基线视同空不触发——红 0 是"真实录了 0"（赠品/漏价）的确认提示，无效行的基线不是决定
  function isZeroValue<Row extends ProRow>(row: Row, col: ProColumn): boolean {
    if (!col.warnZero) return false;
    if (isEntry && isBaselineBlank(col, row)) return false;
    const v = row[col.key];
    return v != null && v !== '' && Number(v) === 0;
  }

  // 低于下限警示（warnBelow）：谓词返回文案即染红（与零值同视觉通道），文案进 title；
  // 基线视同空同样豁免
  function warnBelowText<Row extends ProRow>(row: Row, col: ProColumn): string | null {
    if (isEntry && isBaselineBlank(col, row)) return null;
    return col.warnBelow?.(row) ?? null;
  }

  return { cellText, editValue, displayTitle, isZeroValue, warnBelowText };
}
