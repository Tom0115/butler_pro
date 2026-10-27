import { z } from 'zod';

// ---------------------------------------------------------------------------
// zod 全局中文词条（2026-10-26 自研，取代直接挂官方 zhCN）
//
// zod 的 issue.message 会原样进用户可见输出——服务端 ZodValidationPipe 把它拼进
// BizException 的 message/details，前端 defineApi 校验失败直接 toast 它。zod 默认
// 吐英文原文；官方 zhCN 词条是机翻质量（字符串长度报"数值过大：期望 string <=100
// 字符"、缺字段报"实际接收 undefined"、正则校验把 pattern 整串甩给用户）。
//
// 本文件的做法：**覆写机翻味的词条，其余委托官方 zhCN 兜底**。叠加后的效果：
// - 任何裸 min/max/int/enum/format 永远输出自然中文（显式 message 仍优先，机制保证）；
// - 将来 zod 升级新增 issue code，落不到覆写表就走官方中文，不会静默漏英文；
// - schema 里"不写 message"从此是合法状态，显式文案降级为可选润色（全仓扫描测试
//   schema-sweep.test.ts 兜住"任何漏网英文"）。
//
// 为什么放契约包而不是各端 main.ts：schema 在契约包里定义与执行，语言就该跟着
// schema 走；两端各写一行等于两处可漂移的配置，且将来新端（脚本、后台任务）默认漏掉。
//
// 副作用模块：本文件被 index.ts 转发导出（排在最前），加载即生效。勿加
// sideEffects:false 到包 package.json（会让打包器把本文件摇掉，配置静默失效）。
// ---------------------------------------------------------------------------

// 覆写表用到的 issue 字段（结构化最小集；zod 的 RawIssue 恒可赋值给它）
interface LocaleIssue {
  readonly code?: string;
  readonly input?: unknown;
  readonly expected?: string;
  readonly origin?: string;
  readonly minimum?: number | bigint;
  readonly maximum?: number | bigint;
  readonly inclusive?: boolean;
  readonly exact?: boolean;
  readonly values?: readonly unknown[];
  readonly keys?: readonly string[];
  readonly divisor?: number;
  readonly format?: string;
  readonly prefix?: string;
  readonly suffix?: string;
  readonly includes?: string;
}

// zod 的类型期待值 → 中文（invalid_type 的 expected 侧）
const TYPE_NAMES: Record<string, string> = {
  string: '字符串',
  number: '数字',
  int: '整数',
  bigint: '大整数',
  boolean: '布尔值',
  date: '日期',
  array: '数组',
  object: '对象',
  tuple: '数组',
  record: '对象',
  map: '映射',
  set: '集合',
  file: '文件',
  null: '空值',
  undefined: '未提供',
  symbol: '符号',
  function: '函数',
  nan: 'NaN',
  void: '空',
  never: '任何值',
  nonoptional: '非空值',
};

// 格式校验 → 中文名（invalid_format 的字典分支）
const FORMAT_NAMES: Record<string, string> = {
  email: '邮箱',
  url: '网址',
  uuid: 'UUID',
  datetime: '日期时间',
  date: '日期',
  time: '时间',
  duration: '时长',
  ipv4: 'IPv4 地址',
  ipv6: 'IPv6 地址',
  base64: 'base64',
  emoji: '表情符号',
  e164: '电话号码',
  credit_card: '银行卡号',
  json_string: 'JSON',
};

// 收到的值 → 中文类型名（invalid_type 的 received 侧；不依赖 zod 内部 util）
function parsedTypeName(v: unknown): string {
  if (v === null) return '空值';
  if (v === undefined) return '未提供';
  if (Array.isArray(v)) return '数组';
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? '无效日期' : '日期';
  if (v instanceof Map) return '映射';
  if (v instanceof Set) return '集合';
  switch (typeof v) {
    case 'string':
      return '字符串';
    case 'number':
      return Number.isNaN(v) ? 'NaN' : '数字';
    case 'boolean':
      return v ? '布尔值 true' : '布尔值 false';
    case 'bigint':
      return '大整数';
    case 'symbol':
      return '符号';
    case 'function':
      return '函数';
    case 'object':
      return '对象';
    default:
      return String(typeof v);
  }
}

function typeName(expected: string): string {
  return TYPE_NAMES[expected] ?? expected;
}

// 枚举/literal 值的展示形态：字符串带引号，其余原样
function enumText(v: unknown): string {
  return typeof v === 'string' ? `"${v}"` : String(v);
}

// date origin 的 min/max 是 epoch 毫秒数：固定 +08 渲染（坑 72 同款——用户可见
// 时刻一律北京时间，进程 TZ 免疫；加偏移后读 UTC 字段即得墙钟，floor 到分钟）
function epochText(ms: number | bigint | undefined): string {
  const d = ms == null ? new Date(NaN) : new Date(Number(ms) + 8 * 3_600_000);
  return Number.isNaN(d.getTime()) ? String(ms) : d.toISOString().slice(0, 16).replace('T', ' ');
}

// 覆写表：命中返回中文文案；返回 undefined 交给官方 zhCN（未来新增 code 的兜底）
function override(issue: LocaleIssue): string | undefined {
  switch (issue.code) {
    case 'invalid_type': {
      if (issue.input === undefined) return '缺少必填字段';
      if (issue.input === null) return '该字段不能为空';
      return `类型不正确，应为${typeName(String(issue.expected))}，实际是${parsedTypeName(issue.input)}`;
    }
    case 'invalid_value': {
      const values = issue.values ?? [];
      if (values.length === 1) return `仅允许 ${enumText(values[0])}`;
      return `仅允许以下之一：${values.map(enumText).join('、')}`;
    }
    case 'too_big': {
      const max = issue.maximum;
      const origin = String(issue.origin ?? '');
      if (issue.exact) {
        return origin === 'string' ? `长度必须为 ${max} 个字符` : `必须正好 ${max} 项`;
      }
      switch (origin) {
        case 'string':
          return issue.inclusive ? `最多 ${max} 个字符` : `必须少于 ${max} 个字符`;
        case 'array':
        case 'set':
        case 'map':
          return issue.inclusive ? `最多 ${max} 项` : `必须少于 ${max} 项`;
        case 'file':
          return issue.inclusive ? `最大 ${max} 字节` : `必须小于 ${max} 字节`;
        case 'date':
          return issue.inclusive ? `不能晚于 ${epochText(max)}` : `必须早于 ${epochText(max)}`;
        default:
          return issue.inclusive ? `不能大于 ${max}` : `必须小于 ${max}`;
      }
    }
    case 'too_small': {
      const min = issue.minimum;
      const origin = String(issue.origin ?? '');
      if (issue.exact) {
        return origin === 'string' ? `长度必须为 ${min} 个字符` : `必须正好 ${min} 项`;
      }
      switch (origin) {
        case 'string':
          return issue.inclusive ? `最少 ${min} 个字符` : `必须多于 ${min} 个字符`;
        case 'array':
        case 'set':
        case 'map':
          return issue.inclusive ? `最少 ${min} 项` : `必须多于 ${min} 项`;
        case 'file':
          return issue.inclusive ? `最小 ${min} 字节` : `必须大于 ${min} 字节`;
        case 'date':
          return issue.inclusive ? `不能早于 ${epochText(min)}` : `必须晚于 ${epochText(min)}`;
        default:
          return issue.inclusive ? `不能小于 ${min}` : `必须大于 ${min}`;
      }
    }
    case 'invalid_format': {
      const format = String(issue.format ?? '');
      if (format === 'starts_with') return `必须以 "${issue.prefix}" 开头`;
      if (format === 'ends_with') return `必须以 "${issue.suffix}" 结尾`;
      if (format === 'includes') return `必须包含 "${issue.includes}"`;
      if (format === 'regex') return '格式不正确';
      return `${FORMAT_NAMES[format] ?? '输入'}格式不正确`;
    }
    case 'not_multiple_of':
      return `必须是 ${issue.divisor} 的倍数`;
    case 'unrecognized_keys':
      return `出现未知字段：${(issue.keys ?? []).join('、')}`;
    case 'invalid_union':
      return '输入格式不正确';
    case 'invalid_element':
      return String(issue.origin) === 'map' ? '映射中存在无效值' : '集合中存在无效值';
    case 'invalid_key':
      return String(issue.origin) === 'map' ? '映射的键不合法' : '对象的键不合法';
    default:
      return undefined;
  }
}

// 官方 zhCN 作为未覆写条目的兜底（它对未知 code 也有 default 分支，恒返回字符串）
const zhCNFallback = z.locales.zhCN().localeError;

z.config({
  localeError: (issue) => override(issue) ?? zhCNFallback(issue),
});

// 标记：本模块的唯一作用是加载副作用（上面那一段），导出此常量便于测试断言模块已加载
export const ZOD_LOCALE = 'zh-CN' as const;
