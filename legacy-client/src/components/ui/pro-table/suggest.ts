import type { ProSuggest } from './types';

// 声明带 Item 类型推导的候选配置：列定义里存的是擦除后的 ProSuggest（表格不关心 Item 是
// 什么），消费方写 search/render/onPick 时仍有完整的 Item 类型提示。
// 命中高亮渲染工具在同目录 highlight.ts（splitKeywords/highlightText，ProSuggestLayer 消费）
export function defineSuggest<Item>(config: ProSuggest<Item>): ProSuggest {
  return config as unknown as ProSuggest;
}
