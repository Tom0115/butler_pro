// 进程内指标注册表（零依赖，输出标准 Prometheus 文本）：只有 counter/histogram、桶固定；标签只许 route 模板，绝不把含 id 的 URL 当标签

const DURATION_BUCKETS_MS = [5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000, 10000] as const;

interface HistogramState {
  buckets: number[]; // 各桶累计计数（le 语义）
  sum: number;
  count: number;
}

const counters = new Map<string, number>();
const histograms = new Map<string, HistogramState>();

// 标签序列化为稳定的 key（顺序固定，避免同义标签生成多条序列）
function labelKey(labels: Record<string, string | number>): string {
  return Object.keys(labels)
    .sort()
    .map((k) => `${k}="${String(labels[k]).replace(/["\\\n]/g, '_')}"`)
    .join(',');
}

export const metrics = {
  inc(name: string, labels: Record<string, string | number> = {}, value = 1): void {
    const key = `${name}{${labelKey(labels)}}`;
    counters.set(key, (counters.get(key) ?? 0) + value);
  },

  observe(name: string, ms: number, labels: Record<string, string | number> = {}): void {
    const key = `${name}{${labelKey(labels)}}`;
    let h = histograms.get(key);
    if (!h) {
      h = { buckets: DURATION_BUCKETS_MS.map(() => 0), sum: 0, count: 0 };
      histograms.set(key, h);
    }
    h.count += 1;
    h.sum += ms;
    // 累计桶：值 <= 桶上界则计入该桶及之后所有桶（le 语义）
    for (let i = 0; i < DURATION_BUCKETS_MS.length; i++) {
      if (ms <= DURATION_BUCKETS_MS[i]!) h.buckets[i]! += 1;
    }
  },

  // 渲染成 Prometheus 文本格式（text/plain; version=0.0.4）
  render(extraGauges: Record<string, number | string> = {}): string {
    const lines: string[] = [];
    const emittedTypes = new Set<string>();

    const groupBy = <T>(map: Map<string, T>) => {
      const out = new Map<string, Array<[string, T]>>();
      for (const [key, val] of map) {
        const name = key.slice(0, key.indexOf('{'));
        const arr = out.get(name) ?? [];
        arr.push([key, val]);
        out.set(name, arr);
      }
      return out;
    };

    // 计数器
    for (const [name, entries] of groupBy(counters)) {
      if (!emittedTypes.has(name)) {
        lines.push(`# TYPE ${name} counter`);
        emittedTypes.add(name);
      }
      for (const [key, val] of entries) lines.push(`${key} ${val}`);
    }

    // 直方图
    for (const [name, entries] of groupBy(histograms)) {
      if (!emittedTypes.has(name)) {
        lines.push(`# TYPE ${name} histogram`);
        emittedTypes.add(name);
      }
      for (const [key, h] of entries) {
        const labelsInner = key.slice(key.indexOf('{') + 1, -1);
        const prefix = labelsInner ? `${labelsInner},` : '';
        for (let i = 0; i < DURATION_BUCKETS_MS.length; i++) {
          lines.push(`${name}_bucket{${prefix}le="${DURATION_BUCKETS_MS[i]}"} ${h.buckets[i]}`);
        }
        lines.push(`${name}_bucket{${prefix}le="+Inf"} ${h.count}`);
        lines.push(`${name}_sum{${labelsInner}} ${h.sum}`);
        lines.push(`${name}_count{${labelsInner}} ${h.count}`);
      }
    }

    // 采集时读取的 gauge（不存储，因为它们的真相在别处：DB / process）
    const gaugeHelp: Record<string, string> = {
      process_resident_memory_bytes: 'process resident memory in bytes',
      process_uptime_seconds: 'process uptime in seconds',
      nodejs_heap_used_bytes: 'V8 heap used in bytes',
      butler_db_pool_total: 'pg pool total connections',
      butler_db_pool_idle: 'pg pool idle connections',
      butler_db_pool_waiting: 'pg pool waiting requests',
    };
    for (const [name, value] of Object.entries(extraGauges)) {
      lines.push(`# TYPE ${name} gauge`);
      if (gaugeHelp[name]) lines.push(`# HELP ${name} ${gaugeHelp[name]}`);
      lines.push(`${name} ${value}`);
    }

    return lines.join('\n') + '\n';
  },

  // 测试用：清空（避免用例间互相影响）
  reset(): void {
    counters.clear();
    histograms.clear();
  },
};
