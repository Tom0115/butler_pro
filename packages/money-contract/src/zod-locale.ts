import { z } from 'zod';

// 可选：仅当宿主未配置 zod 中文词条时调用；本包默认不改全局配置，避免覆盖 api-contracts 的自定义中文词条
export function configureMoneyContractLocale(): void {
  z.config({ localeError: z.locales.zhCN().localeError });
}
