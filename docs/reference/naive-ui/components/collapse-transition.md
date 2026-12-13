# 折叠渐变 Collapse Transition

一个没什么封装的 collapse item。

## 演示

### 基本用法

```vue
<script lang="ts" setup>
import { ref } from 'vue'

const show = ref(true)
</script>

<template>
  <n-space vertical>
    <n-switch v-model:value="show">
      <template #checked>
        展开
      </template>
      <template #unchecked>
        折叠
      </template>
    </n-switch>
    <n-collapse-transition :show="show">
      感知度，方法论，组合拳，引爆点，点线面，精细化，差异化，平台化，结构化，影响力，耦合性，便捷性，一致性，端到端，短平快，护城河，体验感，颗粒度
    </n-collapse-transition>
  </n-space>
</template>
```

## API

### CollapseTransition Props

| 名称 | 类型 | 默认值 | 说明 | 版本 |
| --- | --- | --- | --- | --- |
| appear | `boolean` | `false` | 是否在首次出现时播放动画 |  |
| display-directive | `'if' \| 'show'` | `'if'` | 内置元素渲染使用的指令，`if` 使用 `v-if`，`show` 使用 `v-show` | 2.45.0 |
| show | `boolean` | `true` | 是否展示内容 |  |

### CollapseTransition Slots

| 名称    | 参数 | 说明       |
| ------- | ---- | ---------- |
| default | `()` | 渐变的内容 |

---

<!-- Source: https://www.naiveui.com/zh-CN/components/discrete.md -->

