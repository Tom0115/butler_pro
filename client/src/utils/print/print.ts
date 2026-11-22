import { SALES_ORDER_STATUS, SALE_RETURN_STATUS } from '@butler/api-contracts';
import { salesApi, saleReturnApi } from '@/api/sales';
import { getClodop, clodopAvailable } from './clodop';
import { buildDeliveryNoteTask } from './delivery-note';
import { buildReturnNoteTask } from './return-note';

// 打印门面（2026-09-28 适配层）：调用方只说"打这张单"，引擎选择在此收口——
// C-Lodop 服务在（clodopAvailable）走静默打印；不在则由调用方走浏览器打印降级
//（Print.vue / PrintReturn.vue，入口各自持有开窗手势）。引擎可替换：模板消费
// canonical DTO，换引擎只动本目录。

// 送货单偏移校准：与浏览器打印（Print.vue 的 usePrintOffset）共用同一份存储，
// 一次校准两引擎同值（正 = 下/右，毫米）
export const DELIVERY_OFFSET_KEY = 'delivery-print-offset';
// 退货凭证偏移：与 PrintReturn.vue 的 usePrintOffset 同键，两引擎同值
export const RETURN_OFFSET_KEY = 'return-print-offset';

// C-Lodop 引擎侧设置（与浏览器侧校准分开存）：指定打印机名（空 = 系统默认）
const CLODOP_SETTINGS_KEY = 'butler-print-clodop';

function readOffset(key: string): { x: number; y: number } {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return { x: 0, y: 0 };
    const o = JSON.parse(raw) as { x?: number; y?: number };
    return { x: o.x ?? 0, y: o.y ?? 0 };
  } catch {
    return { x: 0, y: 0 };
  }
}

function readPrinterName(): string {
  try {
    const raw = localStorage.getItem(CLODOP_SETTINGS_KEY);
    if (!raw) return '';
    return (JSON.parse(raw) as { printer?: string }).printer ?? '';
  } catch {
    return '';
  }
}

export type PrintOutcome = 'printed' | 'unavailable' | 'failed';

// 送货单静默打印：取详情（模板消费 canonical DTO，与降级渲染器同源同口径）→ 组装 → 送打。
// 'unavailable' = 服务掉线（调用方降级开打印页）；'failed' = 送打异常（同降级 + 提示）
export async function printDeliveryViaClodop(orderId: number): Promise<PrintOutcome> {
  const lodop = getClodop();
  if (!lodop) return 'unavailable';
  try {
    const d = await salesApi.salesDetail({ id: orderId });
    if (d.status !== SALES_ORDER_STATUS.COMPLETED) return 'failed'; // 仅已出库可打印（与 Print.vue 同门）
    const printer = readPrinterName();
    if (printer) lodop.SET_PRINTER_INDEXA(printer);
    buildDeliveryNoteTask(lodop, d, readOffset(DELIVERY_OFFSET_KEY));
    lodop.PRINT();
    return 'printed';
  } catch {
    return 'failed';
  }
}

// 退货凭证静默打印（2026-10-10 对齐送货单双引擎）：仅已确认单可打（与 PrintReturn.vue 同门）
export async function printReturnViaClodop(returnId: number): Promise<PrintOutcome> {
  const lodop = getClodop();
  if (!lodop) return 'unavailable';
  try {
    const d = await saleReturnApi.saleReturnDetail({ id: returnId });
    if (d.status !== SALE_RETURN_STATUS.COMPLETED) return 'failed';
    const printer = readPrinterName();
    if (printer) lodop.SET_PRINTER_INDEXA(printer);
    buildReturnNoteTask(lodop, d, readOffset(RETURN_OFFSET_KEY));
    lodop.PRINT();
    return 'printed';
  } catch {
    return 'failed';
  }
}

export { clodopAvailable };
