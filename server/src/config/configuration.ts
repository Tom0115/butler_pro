// 集中解析 env 并做启动期校验（fail fast：关键配置缺失/非法直接拒绝启动，杜绝空 JWT_SECRET 静默签发可伪造 token）
import { REQUEST_TIMEOUT_MS } from '../common/interceptors/timeout.interceptor.js';

// 端口解析：parseInt 遇“80a”/“abc”得到 8080/NaN，NaN 要等 listen() 才炸 ERR_SOCKET_BAD_PORT 且不指向 PORT，故在配置层拒绝
function parsePort(raw: string | undefined): number {
  if (raw === undefined || raw.trim() === '') return 3000;
  const port = Number(raw.trim());
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`启动失败：PORT 不是合法端口（收到 ${JSON.stringify(raw)}，应为 1~65535 的整数）`);
  }
  return port;
}

// 连接池上限可配（此前写死 pg 默认的 10，容量只能改代码）：上限夹在 1~100，太大会打满 PG 的 max_connections（默认 100，还要留给运维连接）；10 对「单实例 + 内网小店」恰好够用，调大必须有明确理由
function parsePoolMax(raw: string | undefined): number {
  if (raw === undefined || raw.trim() === '') return 10;
  const max = Number(raw.trim());
  if (!Number.isInteger(max) || max < 1 || max > 100) {
    throw new Error(`启动失败：DB_POOL_MAX 不是合法连接数（收到 ${JSON.stringify(raw)}，应为 1~100 的整数）`);
  }
  return max;
}

// 取连接的排队上限（2026-11-03）：pg 默认 connectionTimeoutMillis=0 表示**无限等**——池被长事务占满时，
// 请求在客户端队列里排到天荒地老，而这段时间连一条 SQL 都没发出去，PG 的 statement_timeout 管不着。
// 2s 是「正常排队也能过（本地取连接 ~0.2ms）」与「宁可快失败也别占着浏览器 45s」的折中
function parseDbConnectTimeout(raw: string | undefined): number {
  if (raw === undefined || raw.trim() === '') return 2000;
  const ms = Number(raw.trim());
  if (!Number.isInteger(ms) || ms < 50 || ms > 60_000) {
    throw new Error(`启动失败：DB_CONNECT_TIMEOUT_MS 不合法（收到 ${JSON.stringify(raw)}，应为 50~60000 的整数毫秒）`);
  }
  return ms;
}

// 请求预算（2026-11-03）：45s 现在从请求进入中间件起算，守卫/拦截器/handler 共用这一个截止时间。
// 只允许在 1ms~600s 之间改：太小会把正常请求打穿（probe:request-budget 正是用 1ms 验「预算耗尽不执行」），
// 太大则失去「不让请求在没人收结果时继续占用连接」的意义。默认值与 TimeoutInterceptor 同源，避免两处漂移
function parseRequestTimeout(raw: string | undefined): number {
  if (raw === undefined || raw.trim() === '') return REQUEST_TIMEOUT_MS;
  const ms = Number(raw.trim());
  if (!Number.isInteger(ms) || ms < 1 || ms > 600_000) {
    throw new Error(
      `启动失败：REQUEST_TIMEOUT_MS 不合法（收到 ${JSON.stringify(raw)}，应为 1~600000 的整数毫秒）`,
    );
  }
  return ms;
}

export default () => {
  const jwtSecret = process.env.JWT_SECRET;
  const databaseUrl = process.env.DATABASE_URL;
  if (!jwtSecret || jwtSecret.length < 16) {
    throw new Error('启动失败：JWT_SECRET 未配置或长度不足 16 字符');
  }
  if (!databaseUrl || !databaseUrl.startsWith('postgresql://')) {
    throw new Error('启动失败：DATABASE_URL 未配置或不是 postgresql:// 连接串');
  }
  return {
    port: parsePort(process.env.PORT),
    databaseUrl,
    // 连接池上限（见 parsePoolMax）：指标 butler_db_pool_* 读的就是这个池
    dbPoolMax: parsePoolMax(process.env.DB_POOL_MAX),
    // 取连接排队上限（见 parseDbConnectTimeout）：为 0/缺失会让「池满」表现为请求无限挂起
    dbConnectTimeoutMs: parseDbConnectTimeout(process.env.DB_CONNECT_TIMEOUT_MS),
    // 请求预算（见 parseRequestTimeout）：中间件、TimeoutInterceptor 与幂等守卫共用这一个值
    requestTimeoutMs: parseRequestTimeout(process.env.REQUEST_TIMEOUT_MS),
    jwtSecret,
    // 生产 nginx 反代时置 true（.env），使 req.ip 还原真实客户端 IP（限流/日志依赖）
    trustProxy: process.env.TRUST_PROXY === 'true',
    // 站点是否走 HTTPS，默认否——默认部署形态是「内网 IP + 80 纯 HTTP」；只在此项为 true 时才发 HSTS 与 CSP 的 upgrade-insecure-requests，HTTP 站点发这两个会让浏览器把同源子资源改写成 https 而服务端没有 TLS → 整站资源加载失败；公网 + Let's Encrypt 部署时置 true
    httpsEnabled: process.env.HTTPS_ENABLED === 'true',
  };
};
