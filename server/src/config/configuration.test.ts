import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import configuration from './configuration.js';


const KEYS = ['PORT', 'DB_POOL_MAX', 'DB_CONNECT_TIMEOUT_MS', 'JWT_SECRET', 'DATABASE_URL'] as const;
const saved: Record<string, string | undefined> = {};

const VALID_SECRET = 'x'.repeat(32);
const VALID_DB = 'postgresql://u:p@localhost:5432/db';

function setEnv(env: Partial<Record<(typeof KEYS)[number], string>>): void {
  for (const k of KEYS) delete process.env[k];
  process.env.JWT_SECRET = VALID_SECRET;
  process.env.DATABASE_URL = VALID_DB;
  for (const [k, v] of Object.entries(env)) if (v !== undefined) process.env[k] = v;
}

describe('configuration()', () => {
  beforeEach(() => {
    for (const k of KEYS) saved[k] = process.env[k];
  });
  afterEach(() => {
    for (const k of KEYS) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  });

  it('缺省值：PORT=3000、DB_POOL_MAX=10、TRUST_PROXY/HTTPS_ENABLED=false', () => {
    setEnv({});
    delete process.env.TRUST_PROXY;
    delete process.env.HTTPS_ENABLED;
    const c = configuration();
    assert.equal(c.port, 3000);
    assert.equal(c.dbPoolMax, 10);
    assert.equal(c.trustProxy, false);
    assert.equal(c.httpsEnabled, false);
  });

  it('合法 PORT/DB_POOL_MAX 被采用', () => {
    setEnv({ PORT: '8080', DB_POOL_MAX: '20' });
    const c = configuration();
    assert.equal(c.port, 8080);
    assert.equal(c.dbPoolMax, 20);
  });

  it('PORT 非法值抛带变量名的中文错（不能等到 listen 才炸）', () => {
    for (const bad of ['abc', '80a', '0', '65536', '-1', '3.14']) {
      setEnv({ PORT: bad });
      assert.throws(
        () => configuration(),
        (err: unknown) => {
          assert.ok(err instanceof Error);
          assert.match(err.message, /PORT/, `报错必须点名 PORT，实际：${err.message}`);
          assert.match(err.message, /启动失败/);
          return true;
        },
        `PORT=${bad} 应被拒绝`,
      );
    }
  });

  it('PORT 边界值 1 与 65535 可用', () => {
    setEnv({ PORT: '1' });
    assert.equal(configuration().port, 1);
    setEnv({ PORT: '65535' });
    assert.equal(configuration().port, 65535);
  });

  it('DB_POOL_MAX 越界抛带变量名的中文错', () => {
    for (const bad of ['0', '101', 'x', '2.5']) {
      setEnv({ DB_POOL_MAX: bad });
      assert.throws(
        () => configuration(),
        (err: unknown) => err instanceof Error && /DB_POOL_MAX/.test(err.message),
        `DB_POOL_MAX=${bad} 应被拒绝`,
      );
    }
  });



  it('DB_CONNECT_TIMEOUT_MS 缺省 2000，合法值被采用', () => {
    setEnv({});
    assert.equal(configuration().dbConnectTimeoutMs, 2000);

    setEnv({ DB_CONNECT_TIMEOUT_MS: '5000' });
    assert.equal(configuration().dbConnectTimeoutMs, 5000);
  });

  it('DB_CONNECT_TIMEOUT_MS 非法值抛带变量名的中文错', () => {
    for (const bad of ['0', '-1', '49', '60001', 'abc', '1.5']) {
      setEnv({ DB_CONNECT_TIMEOUT_MS: bad });
      assert.throws(
        () => configuration(),
        (err: unknown) => {
          assert.ok(err instanceof Error);
          assert.match(err.message, /DB_CONNECT_TIMEOUT_MS/, `报错必须点名变量，实际：${err.message}`);
          return true;
        },
      );
    }
  });

  it('JWT_SECRET 缺失或过短拒启（防签发可爆破 token）', () => {
    setEnv({});
    delete process.env.JWT_SECRET;
    assert.throws(() => configuration(), /JWT_SECRET/);
    setEnv({ JWT_SECRET: 'short' });
    assert.throws(() => configuration(), /JWT_SECRET/);
  });

  it('DATABASE_URL 缺失或非 postgresql:// 拒启', () => {
    setEnv({});
    delete process.env.DATABASE_URL;
    assert.throws(() => configuration(), /DATABASE_URL/);
    setEnv({ DATABASE_URL: 'mysql://u:p@h/db' });
    assert.throws(() => configuration(), /DATABASE_URL/);
  });
});
