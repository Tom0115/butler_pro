import { saleReturnApi, salesApi } from '@/api/sales';
import { queryClient } from '@/api/query-client';
import { toastWarning } from '@/api/toast';

// 打印状态回写（2026-10-07 送货单打印状态）：三个打印入口（列表行 / 详情 / 开单后）共用。
// C-Lodop 成功与降级开打印页都记——浏览器打印无回执，按意图口径（服务端同款语义）；
// 回写失败只提示不阻断：打印本身已发生/已引导，状态位允许滞后由下次打印补记。
// 成功后按模块失效 sale 缓存（列表"打印"列与"未打印"筛选即时生效）
export function markSalePrinted(id: number) {
  void salesApi.salesMarkPrinted({ id }).then(
    () => void queryClient.invalidateQueries({ queryKey: ['sale'] }),
    () => toastWarning('打印状态记录失败，列表标记可能滞后'),
  );
}

// 退货凭证打印状态回写（2026-10-09，与 markSalePrinted 同口径）：入口 = 退货列表行 /
// 退货详情；开打印页即记（意图口径），失败提示不阻断
export function markReturnPrinted(id: number) {
  void saleReturnApi.saleReturnMarkPrinted({ id }).then(
    () => void queryClient.invalidateQueries({ queryKey: ['sale'] }),
    () => toastWarning('打印状态记录失败，列表标记可能滞后'),
  );
}
