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
  };
};
