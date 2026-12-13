# 评分 Rate

没有把握的话不要给星星换颜色，那会是个灾难。

## 演示

### 基础用法

```vue
<template>
  <n-rate />
</template>
```

### 尺寸

有 `small`、`medium` 和 `large` 尺寸。

```vue
<template>
  <n-space align="center">
    <n-rate size="small" />
    <n-rate size="medium" />
    <n-rate size="large" />
  </n-space>
</template>
```

### 颜色

灾难就是这么发生的。

```vue
<template>
  <n-rate color="#4fb233" />
</template>
```

### 图标

默认插槽的内容会被用作图标。

```vue
<script lang="ts" setup>
import { CashOutline as CashIcon } from '@vicons/ionicons5'
</script>

<template>
  <n-rate>
    <n-icon size="20">
      <CashIcon />
    </n-icon>
  </n-rate>
</template>
```

### 允许半颗

```vue
<template>
  <n-rate allow-half />
</template>
```

### 只读

```vue
<template>
  <n-rate readonly :default-value="3" />
</template>
```

### 可清空

设定 `clearable` 后 `n-rate` 可清空，在你点击当前值对应的图标后值会被设为 `null`。

```vue
<template>
  <n-rate clearable allow-half />
</template>
```

### 监听悬浮变化

通过 `on-update:hover-value` 监听悬浮图标个数的变化。

```vue
<script setup lang="ts">
import { useMessage } from 'naive-ui'

const message = useMessage()
function handleUpdateHoverValue(value: number | null): void {
  message.info(`悬浮图标个数：${value}`)
}
</script>

<template>
  <n-rate allow-half @update:hover-value="handleUpdateHoverValue" />
</template>
```

## API

### Rate Props

| 名称 | 类型 | 默认值 | 说明 | 版本 |
| --- | --- | --- | --- | --- |
| allow-half | `boolean` | `false` | 允许只激活一半图标 |  |
| clearable | `boolean` | `false` | 是否可清空，在点击当前值对应的图标后值会被设为 `null` | 2.33.0 |
| color | `string` | `undefined` | 已激活图标颜色（支持形如 `#FFF`， `#FFFFFF`， `yellow`，`rgb(0, 0, 0)` 的颜色） |  |
| count | `number` | `5` | 图标个数 |  |
| default-value | `number \| null` | `null` | 默认已激活图标个数，2.33.0 前默认值为 `0` | 2.33.0 开始支持 `null` |
| readonly | `boolean` | `false` | 只读，交互失效 |  |
| size | `'small' \| 'medium' \| 'large' \| number` | `'medium'` | 图标尺寸 |  |
| value | `number \| null` | `undefined` | 已激活图标个数 |  |
| on-clear | `() => void` | `undefined` | 清除当前值的回调 | 2.33.0 |
| on-update:hover-value | `(value: number \| null) => void` | `undefined` | 悬浮图标个数改变时触发 | 2.45.0 |
| on-update:value | `(value: number) => void` | `undefined` | 激活图标个数改变时触发 |  |

### Rate Slots

| 名称    | 参数                        | 说明       |
| ------- | --------------------------- | ---------- |
| default | `(info: { index: number })` | 评分的图标 |

---

<!-- Source: https://www.naiveui.com/zh-CN/components/select.md -->

