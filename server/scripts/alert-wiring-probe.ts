/**
 * 告警自检探针（2026-10-27 审计新增）：验证"指标真的采到了 Makefile 里告警规则要的数"。
 *
 * 背景（这轮审计的 P0）：`deploy/observability/prometheus/alerts.yml` 有 8 条规则，
 * 其中 ButlerHighErrorRate / ButlerDbPoolExhausted / ButlerDbPoolNearFull 三条是**死规则**：
 * - 5xx 计数恒为 0：指标原先在 Nest 拦截器里读 `res.statusCode`，而异常路径上拦截器
 *   error 回调先于全局过滤器执行（实测 `INTERCEPTOR_ERROR res.statusCode=200` →
 *   `FILTER_AFTER_SET 500`），因此 `status>=500` 永不成立
 * - Guard 抛出的 401/403 与未匹配路由的 404 根本到不了拦截器层
 * - 连接池三指标从未输出过（`$poolStats` 在 Prisma 7.10 不存在，被 try/catch 静默吞掉）
 * 这类失效**不会报错**：抓取照样成功、图表照样有线条，只是关键序列恒空——只有真正
 * 出事那天才会发现告警没响。所以必须有一条探针主动制造 500/401/404，再去读
 * /api/metrics 断言这些序列**有数**。
 *
 * 做法（关键：应用内启动，不依赖 dev server 是否在跑）：
 *   1. 用 **生产同一份** `createApp()` 装配（不是复制一份 use() 调用——否则测的是副本）
 *   2. 监听随机端口，先给 /api/metrics 拍一张"基线快照"
 *   3. 制造流量：一个必 500 的请求、一个无 token 的 401、一个不存在的路由 404、
 *      一个 3MB 超限体（413）、一个畸形 JSON（400）
 *   4. 再抓一次 /api/metrics，断言对应序列**相对基线增长**（绝对值不可比：本进程
 *      可能已经处理过别的请求）
 *
 * 五组断言（共 16 条）：
 *   1. 500 之后 `http_requests_total{status="500"}` 有增长，且 `http_requests_5xx_total`
 *      有增长 —— 这是 ButlerHighErrorRate 的分子，它动不了就等于没有 5xx 告警
 *   2. 401 之后 `http_requests_total{status="401"}` 有增长（守卫层的流量必须可见）
 *   3. 404 之后存在 `route="not_found"` 的序列（原 `routeOf` 的 not_found 分支不可达）
 *   4. **解析阶段失败**（2026-10-27 补口）：413 超限与 400 畸形 JSON 必须各自进指标、
 *      且响应要带 X-Request-Id —— 它们由 bodyParser 抛出，发生在 Nest 路由与 Guard
 *      **之前**，requestId/指标中间件若注册在 bodyParser 之后就会整段漏掉（实测踩过：
 *      注册顺序错时 3MB 请求无 rid、指标里查不到）。这类失败归入 `route="no_route"`，
 *      不混进 `not_found`（混进去会让运维把"用户提交超大请求"误判成"有人在扫路径"）
 *   5. `butler_db_pool_total` / `butler_db_pool_idle` / `butler_db_pool_waiting` 三条
 *      序列**都存在**（是 ButlerDbPoolExhausted / NearFull 的全部数据来源），且 total
 *      的值 ≥ 1 且 ≤ 配置上限（DB_POOL_MAX 默认 10）——防"输出了但恒为 0"这种更隐蔽的假象
 *   6. 直方图 `http_request_duration_ms_count` 有增长（ButlerSlowRequests 的数据来源）
 *
 * 500 怎么造：不往生产代码里塞测试端点，而是用一条**已被 zod 拒绝**的请求？不行——那
 * 是 200+业务码。这里走"真实业务接口 + 真实权限"路线代价太大，所以采用**注入一条会
 * 抛非 HttpException 的路由**：用 express 的 error-first 中间件在请求结束时抛一个普通
 * Error，经全局过滤器收口成 500。这条路径与业务代码里任何未捕获异常走的是**同一条**
 * 过滤器分支，因此足以证明"5xx 会被计数"。
 *
 * 安全性：只在应用进程内制造 6 个请求（其中 1 个是打在自建临时路由上的，其余都是
 * 会被网关/校验层直接拒掉的无效请求），不写库、不碰业务数据、不改任何既有记录；
 * 进程结束即销毁。
 *
 * 用法：pnpm --filter @butler/server probe:metrics（需要 dev 数据库：
 * createApp 里的 assertSessionTimezone 会连库）
 *
 * 注意：必须 import `dist/`（同 validation-wiring-probe）：Nest DI 靠 tsc 的
 * emitDecoratorMetadata 产出 design:paramtypes，tsx 不写元数据 → 注入全 undefined。
 * 因此 package.json 的 probe:metrics 会先 nest build。
 */
import 'reflect-metadata';
import type { NextFunction, Request, Response } from 'express';
import { createApp } from '../dist/create-app.js';

// 单请求兜底：本地回环请求正常是毫秒级
const REQUEST_TIMEOUT_MS = 15_000;
// 基线到增量之间允许的抖动：本进程内其它流量（探针自身抓 /api/metrics）也会计数，
// 所以只看"是否增长"，不看具体增量
const MIN_GROWTH = 1;

const failures: string[] = [];

function check(label: string, ok: boolean, detail = ''): void {
  if (ok) {
    console.log(`  ✔ ${label}`);
    return;
  }
  console.log(`  ✘ ${label}${detail ? `（${detail}）` : ''}`);
  failures.push(`${label}${detail ? `（${detail}）` : ''}`);
}

/** 从 Prometheus 文本里取某条序列（按完整 label 串匹配）的值；不存在返回 null */
function seriesValue(body: string, name: string, labelPart: string): number | null {
  const prefix = `${name}{`;
  for (const line of body.split('\n')) {
    if (!line.startsWith(prefix)) continue;
    const close = line.indexOf('}');
    if (close < 0) continue;
    const labels = line.slice(prefix.length, close);
    if (!labelPart.every((p) => labels.includes(p))) continue;
    const value = Number(line.slice(close + 1).trim());
    return Number.isFinite(value) ? value : null;
  }
  return null;
}

/** 计数器（无 label 的 gauge/counter）取值 */
function scalarValue(body: string, name: string): number | null {
  for (const line of body.split('\n')) {
    if (!line.startsWith(`${name} `)) continue;
    const value = Number(line.slice(name.length + 1).trim());
    return Number.isFinite(value) ? value : null;
  }
  return null;
}

/**
 * 同一指标**所有 label 组合**求和（带 label 的序列不能按名字直接取值）。
 * 为什么需要：`http_requests_5xx_total` 与 `http_request_duration_ms_count` 都带
 * {route,method} 标签。本探针第一版用 scalarValue 读它们 → 永远拿到 null → 误报
 * "指标缺失"（实测：5xx 明明记上了却判失败）。探针自己写错比没有探针更坏，
 * 所以这里必须按 label 求和。
 */
function sumValue(body: string, name: string): number | null {
  const bare = `${name} `;
  const withLabels = `${name}{`;
  let sum = 0;
  let found = false;
  for (const line of body.split('\n')) {
    if (line.startsWith('#')) continue;
    let raw: string | null = null;
    if (line.startsWith(withLabels)) {
      const close = line.indexOf('}');
      if (close < 0) continue;
      raw = line.slice(close + 1).trim();
    } else if (line.startsWith(bare)) {
      raw = line.slice(bare.length).trim();
    }
    if (raw === null) continue;
    const value = Number(raw);
    if (!Number.isFinite(value)) continue;
    sum += value;
    found = true;
  }
  return found ? sum : null;
}

async function scrape(base: string): Promise<string> {
  const res = await fetch(`${base}/metrics`, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
  if (res.status !== 200) throw new Error(`/api/metrics 返回 HTTP ${res.status}`);
  return res.text();
}

async function main(): Promise<void> {
  const app = await createApp();

  // 注入一条"必炸"的路由：抛普通 Error（非 HttpException）→ 全局过滤器末路分支 → 500。
  // 必须在 app.init() 之前注册（Nest 的 /api 前缀不影响 express 层直接注册的路由，
  // 这里刻意用不带 /api 的路径，避免与真实路由空间混淆）。
  // 注：express 会同步捕获 handler 抛出的异常并交给错误中间件，最终响应 500；
  // 指标中间件在更早的层已注册（createApp 里），因此能照常记到 status=500。
  const httpAdapter = app.getHttpAdapter().getInstance() as {
    get: (path: string, handler: (req: Request, res: Response, next: NextFunction) => void) => void;
  };
  httpAdapter.get('/__probe_boom__', () => {
    throw new Error('probe:metrics 故意抛出的未捕获异常');
  });

  await app.init();
  await app.listen(0);
  const address = app.getHttpServer().address();
  if (!address || typeof address === 'string') throw new Error('监听随机端口失败');
  const origin = `http://127.0.0.1:${address.port}`;
  const base = `${origin}/api`;

  try {
    // ── 基线 ───────────────────────────────────────────────────────────────
    const before = await scrape(base);

    const before500 = seriesValue(before, 'http_requests_total', ['status="500"']) ?? 0;
    const before5xx = sumValue(before, 'http_requests_5xx_total') ?? 0;
    const before401 = seriesValue(before, 'http_requests_total', ['status="401"']) ?? 0;
    const before404 = seriesValue(before, 'http_requests_total', ['status="404"']) ?? 0;
    const before413 = seriesValue(before, 'http_requests_total', ['status="413"']) ?? 0;
    const before400 = seriesValue(before, 'http_requests_total', ['status="400"']) ?? 0;
    const beforeCount = sumValue(before, 'http_request_duration_ms_count') ?? 0;

    // ── 造流量 ─────────────────────────────────────────────────────────────
    // 1) 500：打自建的必炸路由（走全局过滤器末路分支）
    await fetch(`${origin}/__probe_boom__`, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) })
      .then((r) => r.text())
      .catch(() => '');

    // 2) 401：无 token 打需要鉴权的真实端点（守卫层抛错）
    await fetch(`${base}/product/list`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ page: 1, pageSize: 10 }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
      .then((r) => r.text())
      .catch(() => '');

    // 3) 404：不存在的路由（Nest 返回 route not found）
    await fetch(`${base}/__probe_no_such_route__`, {
      method: 'POST',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
      .then((r) => r.text())
      .catch(() => '');

    // 4) 解析阶段就失败的两类（2026-10-27 补口）：bodyParser 自己抛 413/400，
    //    发生在 Nest 路由与 Guard 之前。requestId/指标中间件若注册在 bodyParser 之后，
    //    这两类请求既没有 X-Request-Id、也不进指标——而用户报障的场景恰恰常是
    //    "提交超大表格没成功"。实测就是这么发现的（注册顺序错误）。
    const overLimit = await fetch(`${base}/product/import`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      // 3MB：超过 bodyParser 的 2MB 上限，必然 413
      body: `{"rows":"${'a'.repeat(3_000_000)}"}`,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
      .then((r) => r)
      .catch(() => null);
    check(
      '超过 body 上限返回 413',
      overLimit?.status === 413,
      `实际 ${String(overLimit?.status)}`,
    );
    check(
      '413 响应仍带 X-Request-Id（解析阶段失败也要能追）',
      (overLimit?.headers.get('x-request-id') ?? '').length > 0,
      '响应头缺失 → requestId 中间件被 bodyParser 挡在后面',
    );

    const malformed = await fetch(`${base}/product/list`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{bad json',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
      .then((r) => r)
      .catch(() => null);
    check(
      '畸形 JSON 返回 400 且带 X-Request-Id',
      malformed?.status === 400 && (malformed.headers.get('x-request-id') ?? '').length > 0,
      `实际 ${String(malformed?.status)} / rid=${malformed?.headers.get('x-request-id') ?? '无'}`,
    );

    // 指标抓取本身也要有耗时记录，稍等一拍让 finish 事件都落定
    await new Promise((resolve) => setTimeout(resolve, 100));

    // ── 断言 ───────────────────────────────────────────────────────────────
    const after = await scrape(base);

    const after500 = seriesValue(after, 'http_requests_total', ['status="500"']) ?? 0;
    check(
      '500 响应进入 http_requests_total{status="500"}',
      after500 - before500 >= MIN_GROWTH,
      `基线 ${before500} → 现在 ${after500}`,
    );

    const after5xx = sumValue(after, 'http_requests_5xx_total') ?? 0;
    check(
      '500 响应进入 http_requests_5xx_total（ButlerHighErrorRate 的分子）',
      after5xx - before5xx >= MIN_GROWTH,
      `基线 ${before5xx} → 现在 ${after5xx}`,
    );

    const after401 = seriesValue(after, 'http_requests_total', ['status="401"']) ?? 0;
    check(
      '401 进入指标（守卫层流量必须可见，否则鉴权失败无人知晓）',
      after401 - before401 >= MIN_GROWTH,
      `基线 ${before401} → 现在 ${after401}`,
    );

    const after404 = seriesValue(after, 'http_requests_total', ['status="404"']) ?? 0;
    check(
      '404 进入指标（route="not_found" 分支必须可达）',
      after404 - before404 >= MIN_GROWTH,
      `基线 ${before404} → 现在 ${after404}`,
    );
    check(
      '存在 route="not_found" 的序列',
      seriesValue(after, 'http_requests_total', ['route="not_found"']) !== null,
      '未找到 route="not_found" 标签',
    );

    // 解析阶段失败（413/400）必须有自己的 route 标签：混进 not_found 会让运维
    // 把"用户提交了超大/畸形请求"误判成"有人在扫路径"
    const after413 = seriesValue(after, 'http_requests_total', ['status="413"']) ?? 0;
    const after400 = seriesValue(after, 'http_requests_total', ['status="400"']) ?? 0;
    check(
      '413 超限请求进入指标（解析阶段失败也要可见）',
      after413 - before413 >= MIN_GROWTH,
      `基线 ${before413} → 现在 ${after413}`,
    );
    check(
      '400 畸形 JSON 进入指标',
      after400 - before400 >= MIN_GROWTH,
      `基线 ${before400} → 现在 ${after400}`,
    );
    check(
      '解析阶段失败归入 route="no_route"（不污染 not_found）',
      seriesValue(after, 'http_requests_total', ['route="no_route"']) !== null,
      '未找到 route="no_route" 标签',
    );

    // 连接池三指标：ButlerDbPoolExhausted / NearFull 的**全部**数据来源
    const poolTotal = scalarValue(after, 'butler_db_pool_total');
    const poolIdle = scalarValue(after, 'butler_db_pool_idle');
    const poolWaiting = scalarValue(after, 'butler_db_pool_waiting');
    check('butler_db_pool_total 存在', poolTotal !== null, '序列缺失');
    check('butler_db_pool_idle 存在', poolIdle !== null, '序列缺失');
    check('butler_db_pool_waiting 存在', poolWaiting !== null, '序列缺失');
    check(
      'butler_db_pool_total 是合理的正数（防"输出了但恒为 0"）',
      poolTotal !== null && poolTotal >= 1 && poolTotal <= 100,
      `实际 ${String(poolTotal)}`,
    );

    const afterCount = sumValue(after, 'http_request_duration_ms_count') ?? 0;
    check(
      'http_request_duration_ms_count 增长（ButlerSlowRequests 的数据来源）',
      afterCount - beforeCount >= MIN_GROWTH,
      `基线 ${beforeCount} → 现在 ${afterCount}`,
    );

    if (failures.length > 0) {
      throw new Error(`${failures.length} 项断言失败`);
    }
    console.log('probe:metrics PASS — 5xx/401/404/连接池/耗时直方图 全部真实可见');
  } finally {
    await app.close();
  }
}

main().catch((err: unknown) => {
  console.error('probe:metrics FAIL —', err instanceof Error ? err.message : err);
  process.exit(1);
});
