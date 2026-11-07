

const DURATION_BUCKETS_MS = [5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000, 10000] as const;

interface HistogramState {
  buckets: number[];
  sum: number;
  count: number;
}

const counters = new Map<string, number>();
const histograms = new Map<string, HistogramState>();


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

    for (let i = 0; i < DURATION_BUCKETS_MS.length; i++) {
      if (ms <= DURATION_BUCKETS_MS[i]!) h.buckets[i]! += 1;
    }
  },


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


    for (const [name, entries] of groupBy(counters)) {
      if (!emittedTypes.has(name)) {
        lines.push(`# TYPE ${name} counter`);
        emittedTypes.add(name);
      }
      for (const [key, val] of entries) lines.push(`${key} ${val}`);
    }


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


  reset(): void {
    counters.clear();
    histograms.clear();
  },
};
