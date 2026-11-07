
import 'reflect-metadata';
import type { NextFunction, Request, Response } from 'express';
import { createApp } from '../dist/create-app.js';


const REQUEST_TIMEOUT_MS = 15_000;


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


function scalarValue(body: string, name: string): number | null {
  for (const line of body.split('\n')) {
    if (!line.startsWith(`${name} `)) continue;
    const value = Number(line.slice(name.length + 1).trim());
    return Number.isFinite(value) ? value : null;
  }
  return null;
}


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

    const before = await scrape(base);

    const before500 = seriesValue(before, 'http_requests_total', ['status="500"']) ?? 0;
    const before5xx = sumValue(before, 'http_requests_5xx_total') ?? 0;
    const before401 = seriesValue(before, 'http_requests_total', ['status="401"']) ?? 0;
    const before404 = seriesValue(before, 'http_requests_total', ['status="404"']) ?? 0;
    const before413 = seriesValue(before, 'http_requests_total', ['status="413"']) ?? 0;
    const before400 = seriesValue(before, 'http_requests_total', ['status="400"']) ?? 0;
    const beforeCount = sumValue(before, 'http_request_duration_ms_count') ?? 0;



    await fetch(`${origin}/__probe_boom__`, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) })
      .then((r) => r.text())
      .catch(() => '');


    await fetch(`${base}/product/list`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ page: 1, pageSize: 10 }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
      .then((r) => r.text())
      .catch(() => '');


    await fetch(`${base}/__probe_no_such_route__`, {
      method: 'POST',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
      .then((r) => r.text())
      .catch(() => '');





    const overLimit = await fetch(`${base}/product/import`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },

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


    await new Promise((resolve) => setTimeout(resolve, 100));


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
