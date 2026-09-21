import type { EntrySuggest } from './types';

// 声明带 Item 类型推导的候选配置：列定义里存的是擦除后的 EntrySuggest（表格不关心 Item 是什么），
// 消费方写 search/render/onPick 时仍有完整的 Item 类型提示。
// 命中高亮渲染工具在同目录 highlight.ts（splitKeywords/highlightText，EntrySuggestLayer 消费）
export function defineSuggest<Item>(config: EntrySuggest<Item>): EntrySuggest {
  return config as unknown as EntrySuggest;
}
