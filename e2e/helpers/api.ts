import type { Page } from '@playwright/test';
import { productContracts, type InferBody } from '@butler/api-contracts';

// ---------------------------------------------------------------------------
// 契约化 API 帮手（2026-10-26）：write-paths / brand-rules / sale-search /
// return-flow 四个 API 级护栏族共用的页内 fetch。
//
// 此前每族各写一份 api()、URL 散写字符串、body 无类型——契约字段改名时 e2e 手拼
// body 漂移成 VALIDATION_FAILED 假失败（坑 102，结构性必然再犯）。现在：
// - path 取自契约端点常量（不再散写 URL）；
// - body 类型按契约推导（InferBody）——字段改名/类型变更在本仓 `pnpm typecheck`
//   （e2e/tsconfig.json，已并入根 typecheck 链）直接编译报错。
//
// 返回值刻意保持宽形（data: any）：护栏断言的是业务数字与状态，不验 wire 形状
// ——响应侧契约校验是 defineApi 的职责，这里不重复。
//
// 依赖：@butler/api-contracts 从根 node_modules 解析（根 devDependencies 的
// workspace 链接），exports 指向 dist——跑 e2e 前确保契约包已 build
// （pnpm dev 的 tsup watch 或 pnpm gate:full 的前置 build 都会保证）。
// ---------------------------------------------------------------------------

export interface ApiResult {
  code: string;
  data: any;
  message?: string;
  details?: unknown;
  httpStatus: number;
}

/** 页内带登录态按契约调 API（token 在 localStorage，storageState 已恢复）。
 * 泛型按形状约束（path + 可选 bodySchema）而非裸 Endpoint——后者泛型默认值
 * undefined 会让具体端点不满足；e2e 也不引 zod 类型（根依赖无 zod） */
export async function api<E extends { path: string; bodySchema?: unknown }>(
  page: Page,
  endpoint: E,
  body?: InferBody<E>,
): Promise<ApiResult> {
  return page.evaluate(
    async ({ p, b }) => {
      const auth = JSON.parse(localStorage.getItem('butler-auth') || '{}');
      const res = await fetch(`/api${p}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${auth.token}` },
        body: JSON.stringify(b),
      });
      // 先取文本再解析：dev server 重启窗口/连接被重置时 body 可能是空的，
      // 裸 res.json() 会抛 SyntaxError（"Unexpected end of JSON input"），把一次
      // 环境抖动伪装成业务失败、还看不出是哪个端点。这里回一个可读哨兵，
      // 断言失败时的 message 直接说明「没拿到响应」，不重试（重试会重复写入）
      const text = await res.text();
      if (!text) return { code: 'EMPTY_RESPONSE', message: `HTTP ${res.status} 空响应`, data: null, httpStatus: res.status };
      try {
        return { ...JSON.parse(text), httpStatus: res.status };
      } catch {
        return { code: 'INVALID_JSON', message: `HTTP ${res.status} 非 JSON 响应`, data: text, httpStatus: res.status };
      }
    },
    { p: endpoint.path, b: body },
  );
}

/** 商品删除（契约要求 version 令牌，2026-11-06 起）：先按 id 取详情拿版本，再删。e2e 清理专用。 */
export async function deleteProductById(page: Page, id: number): Promise<ApiResult> {
  const detail = await api(page, productContracts.productDetail, { id });
  const version = Number(detail.data?.version);
  if (!Number.isFinite(version)) return detail; // 已经不在了，等同于删完
  return api(page, productContracts.productDelete, { id, version });
}
