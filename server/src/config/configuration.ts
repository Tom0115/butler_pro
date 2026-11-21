function parseIntEnv(
  raw: string | undefined,
  env: string,
  fallback: number,
  min: number,
  max: number,
): number {
  if (raw === undefined || raw.trim() === '') return fallback;
  const value = Number(raw.trim());
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(`启动失败：${env} 不合法（收到 ${JSON.stringify(raw)}，应为 ${min}~${max} 的整数）`);
  }
  return value;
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
    port: parseIntEnv(process.env.PORT, 'PORT', 3000, 1, 65535),
    databaseUrl,

    dbPoolMax: parseIntEnv(process.env.DB_POOL_MAX, 'DB_POOL_MAX', 10, 1, 100),

    dbConnectTimeoutMs: parseIntEnv(process.env.DB_CONNECT_TIMEOUT_MS, 'DB_CONNECT_TIMEOUT_MS', 2000, 50, 60_000),

    jwtSecret,

    httpsEnabled: process.env.HTTPS_ENABLED === 'true',
  };
};
