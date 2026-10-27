// 集中解析 env 并做启动期校验（fail fast：关键配置缺失/不合法直接拒绝启动，
// 杜绝"空字符串 JWT_SECRET 静默签发可伪造 token"这类事故，见 backend.md 配置读取）

// 端口解析（2026-10-27 审计补口）：`parseInt(process.env.PORT)` 遇到 "80a"/"abc"
// 会得到 8080/NaN——NaN 直到 listen() 才炸成 `ERR_SOCKET_BAD_PORT: options.port
// should be >= 0 and < 65536`，报错完全不指向 PORT 这个变量。这里改在配置层拒绝。
function parsePort(raw: string | undefined): number {
  if (raw === undefined || raw.trim() === '') return 3000;
  const port = Number(raw.trim());
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`启动失败：PORT 不是合法端口（收到 ${JSON.stringify(raw)}，应为 1~65535 的整数）`);
  }
  return port;
}

// 连接池上限（2026-10-27 审计补口）：此前写死 pg 默认的 10，容量只能改代码。
// 上限夹在 1~100：太大会把 PG 的 max_connections 打满（默认 100，还要留给运维连接），
// 而且 pg 的默认 10 对「单实例 + 内网小店」恰好够用，调大必须有明确理由。
function parsePoolMax(raw: string | undefined): number {
  if (raw === undefined || raw.trim() === '') return 10;
  const max = Number(raw.trim());
  if (!Number.isInteger(max) || max < 1 || max > 100) {
    throw new Error(`启动失败：DB_POOL_MAX 不是合法连接数（收到 ${JSON.stringify(raw)}，应为 1~100 的整数）`);
  }
  return max;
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
    jwtSecret,
    // 生产 nginx 反代时置 true（.env），使 req.ip 还原真实客户端 IP（限流/日志依赖）
    trustProxy: process.env.TRUST_PROXY === 'true',
    // 站点是否走 HTTPS（2026-10-21）：默认**否**——本项目默认部署形态是「内网 IP + 80
    // 纯 HTTP」（见 DEPLOY.md）。只在此项为 true 时才发 HSTS 与 CSP 的
    // upgrade-insecure-requests：HTTP 站点发这两个会让浏览器把同源子资源请求改写成
    // https://，而服务端没有 TLS → 整站资源加载失败。公网 + Let's Encrypt 部署时置 true。
    httpsEnabled: process.env.HTTPS_ENABLED === 'true',
  };
};
