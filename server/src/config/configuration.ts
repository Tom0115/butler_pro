
import { REQUEST_TIMEOUT_MS } from '../common/interceptors/timeout.interceptor.js';


function parsePort(raw: string | undefined): number {
  if (raw === undefined || raw.trim() === '') return 3000;
  const port = Number(raw.trim());
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`启动失败：PORT 不是合法端口（收到 ${JSON.stringify(raw)}，应为 1~65535 的整数）`);
  }
  return port;
}


function parsePoolMax(raw: string | undefined): number {
  if (raw === undefined || raw.trim() === '') return 10;
  const max = Number(raw.trim());
  if (!Number.isInteger(max) || max < 1 || max > 100) {
    throw new Error(`启动失败：DB_POOL_MAX 不是合法连接数（收到 ${JSON.stringify(raw)}，应为 1~100 的整数）`);
  }
  return max;
}




function parseDbConnectTimeout(raw: string | undefined): number {
  if (raw === undefined || raw.trim() === '') return 2000;
  const ms = Number(raw.trim());
  if (!Number.isInteger(ms) || ms < 50 || ms > 60_000) {
    throw new Error(`启动失败：DB_CONNECT_TIMEOUT_MS 不合法（收到 ${JSON.stringify(raw)}，应为 50~60000 的整数毫秒）`);
  }
  return ms;
}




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

    dbPoolMax: parsePoolMax(process.env.DB_POOL_MAX),

    dbConnectTimeoutMs: parseDbConnectTimeout(process.env.DB_CONNECT_TIMEOUT_MS),

    requestTimeoutMs: parseRequestTimeout(process.env.REQUEST_TIMEOUT_MS),
    jwtSecret,

    trustProxy: process.env.TRUST_PROXY === 'true',

    httpsEnabled: process.env.HTTPS_ENABLED === 'true',
  };
};
