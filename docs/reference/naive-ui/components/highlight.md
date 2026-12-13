# 高亮文本 Highlight

用过搜索引擎的都知道这个是做什么的。

自 `2.40.0` 开始提供。

## 演示

### 基础

```vue
<script lang="ts" setup>
const text
  = 'Naive UI 是一个 Vue3 的组件库，它比较完整，主题可调，用 TypeScript 写的，快。'
const patterns = ['Naive UI', 'Vue3', 'TypeScript', '快']
</script>

<template>
  <n-highlight :text="text" :patterns="patterns" />
</template>
```

### 样式

换个样式，让高亮更加醒目。

```vue
<script lang="ts" setup>
import { useThemeVars } from 'naive-ui'

const themeVars = useThemeVars()
const text = 'Naive UI 全量使用 TypeScript 编写，和你的 TypeScript 项目无缝衔接'
const patterns = ['Naive UI', 'TypeScript']
</script>

<template>
  <n-highlight
    :text="text"
    :patterns="patterns"
    :highlight-style="{
      padding: '0 6px',
      borderRadius: themeVars.borderRadius,
      display: 'inline-block',
      color: themeVars.baseColor,
      background: themeVars.primaryColor,
      transition: `all .3s ${themeVars.cubicBezierEaseInOut}`,
    }"
  />
</template>
```

### 区分大小写

默认情况下，高亮是不区分大小写，你可以通过 `case-sensitive` 属性来开启区分大小写模式。

```vue
<script lang="ts" setup>
const text = 'Naive UI 全量使用 TypeScript 编写，和你的 TypeScript 项目无缝衔接'
const patterns = ['Naive UI', 'typeScript']
</script>

<template>
  <n-highlight :text="text" :patterns="patterns" :case-sensitive="true" />
</template>
```

### 高亮标签

通过 `highlight-tag` 属性可以指定高亮文本的标签。

```vue
<script lang="ts" setup>
const text
  = 'Naive UI 是一个 Vue3 的组件库，它比较完整，主题可调，用 TypeScript 写的，快。'
const patterns = ['Naive UI', 'Vue3', 'TypeScript', '快']
</script>

<template>
  <n-highlight
    :text="text"
    highlight-tag="span"
    :patterns="patterns"
    highlight-style="text-decoration: underline"
  />
</template>
```

## API

### Highlight Props

| 名称 | 类型 | 默认值 | 说明 | 版本 |
| --- | --- | --- | --- | --- |
| auto-espace | `boolean` | `true` | 自动转义。默认情况下，`patterns` 中的元素会被转化为正则表达式进行匹配，这个过程中需要进行自动转义，正则表达式最终匹配的是元素的字面内容，例如 `\(` 匹配的就是 `\(`。如果你需要 `n-highlight` 组件去匹配使用 `patterns` 中元素本身构造的正则表达式，例如 `\(` 匹配的是 `(`，则可以设为 `false`。如果你看不懂这些，不要改这个设置。 | 2.40.0 |
| case-sensitive | `boolean` | `false` | 区分大小写 | 2.40.0 |
| highlight-class | `string` | `undefined` | 高亮内容的类名 | 2.40.0 |
| highlight-style | `Object \| string` | `undefined` | 高亮内容的样式 | 2.40.0 |
| highlight-tag | `string` | `'mark'` | 高亮内容的 HTML 元素类型 | 2.40.0 |
| patterns | `string[]` | `undefined` | 需要高亮的文本内容 | 2.40.0 |
| text | `string` | `undefined` | 文本 | 2.40.0 |

---

<!-- Source: https://www.naiveui.com/zh-CN/components/heatmap.md -->

