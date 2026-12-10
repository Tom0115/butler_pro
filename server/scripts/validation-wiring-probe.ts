
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';


import 'reflect-metadata';
import { ConfigService } from '@nestjs/config';
import { RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import * as contracts from '@butler/api-contracts';
import { USER_STATUS } from '@butler/api-contracts';
import type { z } from 'zod';

type AppModuleCtor = new (...args: never[]) => unknown;

interface ProbeUser {
  id: bigint;
  username: string;
  name: string;
  tokenVersion: number;
  status: string;
}

type PrismaServiceShape = {
  user: {
    findUnique(args: {
      where: { username: string };
      select: Record<string, boolean>;
    }): Promise<ProbeUser | null>;
  };
};

type PrismaServiceCtor = new (...args: never[]) => PrismaServiceShape;

const { AppModule } = require('../dist/app.module.js') as { AppModule: AppModuleCtor };
const { PrismaService } = require('../dist/common/prisma/prisma.service.js') as {
  PrismaService: PrismaServiceCtor;
};

const BODY_LIMIT = '2mb';

const REQUEST_TIMEOUT_MS = 20_000;

const MIN_PROBED = 59;
const MIN_ENDPOINTS = 59;

const MIN_NESTED = 4;

const ENGLISH_RE =
  /Too big|Too small|Invalid |Unrecognized|expected|received|must be|characters|elements|multiple of|one of/i;
const CJK_RE = /[\u4e00-\u9fa5]/;

const POISONS: readonly unknown[] = [
  12345,
  'POISON_STR',
  true,
  {},
  [],
  null,
  [12345],
  { poison: 1 },
  -1,
  1.5,
];

interface EndpointLike {
  method: string;
  path: string;
  bodySchema?: unknown;
}

interface ZodDefLike {
  type: string;
  shape?: Record<string, unknown>;
  innerType?: unknown;
  in?: unknown;
  element?: unknown;
  discriminator?: string;
  options?: unknown[];
  values?: unknown[];
}

function unwrapSchema(schema: unknown): ZodDefLike | null {
  let cur = schema as { _zod?: { def?: ZodDefLike } } | undefined;
  for (let i = 0; i < 12; i++) {
    const def = cur?._zod?.def;
    if (!def) return null;
    if (def.type !== 'pipe' && def.type !== 'default' && def.type !== 'optional' && def.type !== 'nullable') {
      return def;
    }
    const next = def.type === 'pipe' ? def.in : def.innerType;
    if (!next) return null;
    cur = next as typeof cur;
  }
  return null;
}

function objectShape(schema: unknown): Record<string, unknown> | null {
  const def = unwrapSchema(schema);
  return def?.type === 'object' && def.shape ? def.shape : null;
}

function collectEndpoints(): Array<{ key: string; endpoint: EndpointLike }> {
  const out: Array<{ key: string; endpoint: EndpointLike }> = [];
  const seen = new Set<string>();
  for (const [groupName, group] of Object.entries(contracts)) {
    if (!/Contracts$/.test(groupName)) continue;
    if (!group || typeof group !== 'object') continue;
    for (const [name, ep] of Object.entries(group as unknown as Record<string, EndpointLike>)) {
      if (ep?.method !== 'POST' || !ep.bodySchema) continue;
      const sig = `${ep.method} ${ep.path}`;
      if (seen.has(sig)) continue;
      seen.add(sig);
      out.push({ key: `${groupName}.${name}`, endpoint: ep });
    }
  }
  return out;
}

interface ModulesContainerLike {
  getModules(): Map<string, { controllers: Map<unknown, { instance?: object }> }>;
}

function joinRoute(prefix: string, handlerPath: string): string {
  return `/${[prefix, handlerPath]
    .flatMap((segment) => segment.split('/'))
    .filter((segment) => segment.length > 0)
    .join('/')}`;
}

function routeMetadataString(value: unknown, owner: string, kind: string): string {
  if (value === undefined) return '';
  if (typeof value !== 'string') {
    throw new Error(`契约↔路由双射：${owner} 的 ${kind} 元数据不是字符串（${String(value)}）——装饰器形态超出枚举器假设，请扩展`);
  }
  return value;
}

function collectNestRoutes(app: NestExpressApplication): Map<string, string> {
  const modules = (app as unknown as { container: ModulesContainerLike }).container.getModules();
  const routes = new Map<string, string>();
  for (const [moduleToken, module] of modules) {
    for (const [controllerToken, wrapper] of module.controllers) {
      const cls =
        typeof controllerToken === 'function'
          ? controllerToken
          : (wrapper.instance as { constructor?: unknown } | undefined)?.constructor;
      if (typeof cls !== 'function') continue;
      const owner = `${String(moduleToken)}.${cls.name ?? '<anonymous>'}`;
      const prefix = routeMetadataString(Reflect.getMetadata(PATH_METADATA, cls), owner, '控制器前缀');
      const proto = (cls as { prototype: Record<string, unknown> }).prototype;
      for (const name of Object.getOwnPropertyNames(proto)) {
        const handler = proto[name] as object;
        const bit = Reflect.getMetadata(METHOD_METADATA, handler);
        if (typeof bit !== 'number') continue;
        const rawPath = Reflect.getMetadata(PATH_METADATA, handler);
        const handlerPaths = Array.isArray(rawPath) ? rawPath.map(String) : [routeMetadataString(rawPath, `${owner}.${name}`, '路由路径')];
        const method = String(RequestMethod[bit] ?? `METHOD_${bit}`);
        for (const handlerPath of handlerPaths) {
          routes.set(`${method} /api${joinRoute(prefix, handlerPath)}`, owner);
        }
      }
    }
  }
  return routes;
}

function collectContractRouteSigs(): Map<string, string> {
  const sigs = new Map<string, string>();
  for (const [groupName, group] of Object.entries(contracts)) {
    if (!/Contracts$/.test(groupName)) continue;
    if (!group || typeof group !== 'object') continue;
    for (const [name, ep] of Object.entries(group as unknown as Record<string, EndpointLike>)) {
      if (!ep || typeof ep.method !== 'string' || typeof ep.path !== 'string') continue;
      const sig = `${ep.method} /api${ep.path}`;
      if (!sigs.has(sig)) sigs.set(sig, `${groupName}.${name}`);
    }
  }
  return sigs;
}

function assertRouteBijection(app: NestExpressApplication): number {
  const contractSigs = collectContractRouteSigs();
  const nestRoutes = collectNestRoutes(app);
  const missingInNest = [...contractSigs.keys()].filter((sig) => !nestRoutes.has(sig));
  const unregistered = [...nestRoutes.keys()].filter((sig) => !contractSigs.has(sig));
  if (missingInNest.length > 0 || unregistered.length > 0) {
    for (const sig of missingInNest) console.error(`  FAIL 契约声明但 Nest 未注册：${sig}（${contractSigs.get(sig)}）`);
    for (const sig of unregistered) console.error(`  FAIL Nest 已注册但契约未登记：${sig}（${nestRoutes.get(sig)}）`);
    throw new Error(
      `契约↔路由双射断裂：契约缺 Nest 注册 ${missingInNest.length} 条、Nest 黑户路由 ${unregistered.length} 条`,
    );
  }
  return contractSigs.size;
}

function findPoisonBody(schema: z.ZodType): { body: Record<string, unknown>; field: string } | null {
  const shape = objectShape(schema);
  if (!shape) return null;
  for (const field of Object.keys(shape)) {
    for (const poison of POISONS) {
      const body = { [field]: poison };
      const parsed = schema.safeParse(body);
      if (!parsed.success && parsed.error.issues.some((issue) => issue.path[0] === field)) {
        return { body, field };
      }
    }
  }
  return null;
}

function literalValue(schema: unknown): unknown {
  const def = unwrapSchema(schema);
  if (def?.type === 'literal' && Array.isArray(def.values) && def.values.length > 0) {
    return def.values[0];
  }
  return undefined;
}

function arrayElementTemplates(
  schema: unknown,
): Array<{ base: Record<string, unknown>; shape: Record<string, unknown> }> {
  const def = unwrapSchema(schema);
  if (!def || def.type !== 'array' || !def.element) return [];
  const elDef = unwrapSchema(def.element);
  if (!elDef) return [];
  if (elDef.type === 'object' && elDef.shape) {
    return [{ base: {}, shape: elDef.shape }];
  }
  if (elDef.type === 'union' && typeof elDef.discriminator === 'string' && Array.isArray(elDef.options)) {
    const disc = elDef.discriminator;
    const out: Array<{ base: Record<string, unknown>; shape: Record<string, unknown> }> = [];
    for (const opt of elDef.options) {
      const shape = objectShape(opt);
      if (!shape) continue;
      const val = literalValue(shape[disc]);
      if (val !== undefined) out.push({ base: { [disc]: val }, shape });
    }
    return out;
  }
  return [];
}

function findNestedPoison(
  schema: z.ZodType,
): { body: Record<string, unknown>; arrayField: string; pathPrefix: string } | null {
  const shape = objectShape(schema);
  if (!shape) return null;
  for (const arrayField of Object.keys(shape)) {
    const templates = arrayElementTemplates(shape[arrayField]);
    for (const { base, shape: elementShape } of templates) {
      for (const sub of Object.keys(elementShape)) {
        if (sub in base) continue;
        for (const poison of POISONS) {
          const body = { [arrayField]: [{ ...base, [sub]: poison }] };
          const parsed = schema.safeParse(body);
          if (!parsed.success) {
            const prefix = `${arrayField}.0.${sub}`;
            if (parsed.error.issues.some((issue) => issue.path.join('.') === prefix)) {
              return { body, arrayField, pathPrefix: prefix };
            }
          }
        }
      }
    }
  }
  return null;
}

interface PostResult {
  status: number;
  payload: Record<string, unknown>;
}

async function post(base: string, path: string, body: unknown, token: string): Promise<PostResult> {
  const res = await fetch(`${base}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  return { status: res.status, payload: (await res.json()) as Record<string, unknown> };
}

function messageTextOnly(message: string): string {
  return message
    .split('；')
    .map((segment) => segment.replace(/^[^：:]*[：:]\s*/, ''))
    .join('；');
}

function inspect(result: PostResult, expectedPath: string): string | null {
  const { status, payload } = result;
  if (status !== 200) return `HTTP ${status}（业务校验失败应为 200 + 业务码）`;
  if (payload.code !== 'VALIDATION_FAILED') return `code=${String(payload.code)}（应为 VALIDATION_FAILED）`;
  const message = typeof payload.message === 'string' ? payload.message : '';
  if (!CJK_RE.test(message)) return `message 不是中文：${message}`;
  const textOnly = messageTextOnly(message);
  if (ENGLISH_RE.test(textOnly)) return `message 含 zod 英文原文：${message}`;
  if (payload.data !== null) return 'data 应为 null（校验失败无数据）';
  const details = payload.details;
  if (!Array.isArray(details) || details.length === 0) return 'details 缺失或为空数组';
  for (const d of details) {
    const item = d as { field?: unknown; message?: unknown };
    if (typeof item.field !== 'string' || typeof item.message !== 'string') {
      return `details 元素形状不符：${JSON.stringify(d)}`;
    }
  }
  const fields = details.map((d) => (d as { field: string }).field);
  const hit = fields.some((f) => f === expectedPath || f.startsWith(`${expectedPath}.`));
  if (!hit) {
    return `错误没挂在投毒位置 ${expectedPath} 上，实际 details=${JSON.stringify(fields)}`;
  }
  return null;
}

async function main() {
  const endpoints = collectEndpoints();
  if (endpoints.length < MIN_ENDPOINTS) {
    throw new Error(
      `契约枚举只拿到 ${endpoints.length} 个 POST 端点（应 ≥ ${MIN_ENDPOINTS}）——枚举逻辑已失效，拒绝以零用例形式"通过"`,
    );
  }

  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    logger: ['error'],
    bodyParser: false,
  });
  app.useBodyParser('json', { limit: BODY_LIMIT });
  app.setGlobalPrefix('api');
  await app.init();
  await app.listen(0);
  const address = app.getHttpServer().address();
  if (!address || typeof address === 'string') throw new Error('监听随机端口失败');
  const base = `http://127.0.0.1:${address.port}/api`;

  const prisma = app.get(PrismaService);
  const { signAccessToken } = require('../dist/common/security/access-token.js') as {
    signAccessToken: (secret: string, claims: { sub: string; tokenVersion: number }) => Promise<string>;
  };
  const jwtSecret = app.get(ConfigService, { strict: false }).getOrThrow<string>('jwtSecret');

  try {

    const bijectionCount = assertRouteBijection(app);

    const adminName = process.env.PROBE_USERNAME ?? 'admin';
    const user = await prisma.user.findUnique({
      where: { username: adminName },
      select: { id: true, username: true, name: true, tokenVersion: true, status: true },
    });
    if (!user) throw new Error(`探针需要账号 ${adminName}（可用 PROBE_USERNAME 覆盖），库中不存在`);
    if (user.status !== USER_STATUS.ENABLED) throw new Error(`账号 ${adminName} 状态不是启用`);

    const token = await signAccessToken(jwtSecret, {
      sub: String(user.id),
      tokenVersion: user.tokenVersion,
    });

    let probed = 0;
    let nestedProbed = 0;
    const failures: string[] = [];

    for (const { key, endpoint } of endpoints) {
      const schema = endpoint.bodySchema as z.ZodType;
      const poison = findPoisonBody(schema);
      if (!poison) {
        failures.push(
          `${key}: 造不出被契约拒绝的 body —— 零参端点必须省略 body（不声明 bodySchema，见 backend.md 契约模式），非空入参必须可投毒`,
        );
        continue;
      }

      const result = await post(base, endpoint.path, poison.body, token);
      const problem = inspect(result, poison.field);
      if (problem) {
        failures.push(`${key} ${endpoint.path} [投毒 ${poison.field}]: ${problem}`);
      }
      probed++;

      const nested = findNestedPoison(schema);
      if (nested) {
        const nestedResult = await post(base, endpoint.path, nested.body, token);
        const nestedProblem = inspect(nestedResult, nested.pathPrefix);
        if (nestedProblem) {
          failures.push(
            `${key} ${endpoint.path} [投毒 ${nested.pathPrefix}]: 明细错误路径未保留下标 —— ${nestedProblem}`,
          );
        }
        nestedProbed++;
      }
    }

    if (probed < MIN_PROBED) {
      failures.push(`实际探测 ${probed} 个端点，低于阈值 ${MIN_PROBED}`);
    }
    if (nestedProbed < MIN_NESTED) {
      failures.push(`实际探测 ${nestedProbed} 个带明细数组的端点，低于阈值 ${MIN_NESTED}`);
    }
    if (failures.length > 0) {
      for (const f of failures) console.error(`  FAIL ${f}`);
      console.error(`probe:validation FAIL — ${failures.length} 个端点未通过（探测 ${probed}）`);
      process.exit(1);
    }

    console.log(
      `probe:validation PASS — ${probed} 个 POST 端点全部返回 200 + VALIDATION_FAILED，中文文案、details 字段定位、data:null 均成立；
  其中 ${nestedProbed} 个带明细数组的端点另行验证了 items.N.field 下标路径不被拍平；
  契约↔Nest 路由双射 ${bijectionCount} 条全等（method+path 集合级，双向零缺失零黑户）`,
    );
  } finally {
    await app.close();
  }
}

main().catch((err) => {
  console.error('probe:validation FAIL —', err instanceof Error ? err.message : err);
  process.exit(1);
});
