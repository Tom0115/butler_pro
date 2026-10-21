// 集中解析 env 并做启动期校验（fail fast：关键配置缺失/不合法直接拒绝启动，
// 杜绝"空字符串 JWT_SECRET 静默签发可伪造 token"这类事故，见 backend.md 配置读取）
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
    port: parseInt(process.env.PORT ?? '3000', 10),
    databaseUrl,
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
