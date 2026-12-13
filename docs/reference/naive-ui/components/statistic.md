# 统计数据 Statistic

和它看起来一样简单。

## 演示

### 基础用法

```vue
<script lang="ts" setup>
import { MdSave } from '@vicons/ionicons4'
</script>

<template>
  <n-row>
    <n-col :span="12">
      <n-statistic label="统计数据" :value="99">
        <template #prefix>
          <n-icon>
            <MdSave />
          </n-icon>
        </template>
        <template #suffix>
          / 100
        </template>
      </n-statistic>
    </n-col>
    <n-col :span="12">
      <n-statistic label="活跃用户">
        1,234,123
      </n-statistic>
    </n-col>
  </n-row>
</template>
```

## API

### Statistic Props

| 名称 | 类型 | 默认值 | 说明 | 版本 |
| --- | --- | --- | --- | --- |
| label | `string` | `undefined` | 展示的 `label` 信息 |  |
| tabular-nums | `boolean` | `false` | 是否让数字等宽 | 2.23.2 |
| value | `string \| number` | `undefined` | 统计数据的值 |  |

### Statistic Slots

| 名称    | 参数 | 说明     |
| ------- | ---- | -------- |
| default | `()` | 值       |
| label   | `()` | 标签     |
| prefix  | `()` | 值的前缀 |
| suffix  | `()` | 值的后缀 |

---

<!-- Source: https://www.naiveui.com/zh-CN/components/table.md -->

