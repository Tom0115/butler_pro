# 骨架屏 Skeleton

可以闪的占位符。

## 演示

### 基础用法

使用 `text` 设定文本骨架。

```vue
<template>
  <n-skeleton text :repeat="2" /> <n-skeleton text style="width: 60%" />
</template>
```

### 盒子

把它当成个块用。

```vue
<template>
  <n-space vertical>
    <n-skeleton height="40px" width="33%" />
    <n-skeleton height="40px" width="66%" :sharp="false" />
    <n-skeleton height="40px" round />
    <n-skeleton height="40px" circle />
  </n-space>
</template>
```

### 尺寸

使用 `size` 装成其他组件。

```vue
<script lang="ts" setup>
import { ref } from 'vue'

const loading = ref(true)
</script>

<template>
  <n-space vertical>
    <n-space><n-switch v-model:value="loading" />加载</n-space>
    <n-space>
      <n-skeleton v-if="loading" :width="146" :sharp="false" size="medium" />
      <n-button v-else>
        Won't you fly high
      </n-button>
      <n-skeleton v-if="loading" :width="132" round size="medium" />
      <n-button v-else round>
        free bird, yeah
      </n-button>
      <n-skeleton v-if="loading" circle size="medium" />
      <n-button v-else circle>
        ?
      </n-button>
    </n-space>
  </n-space>
</template>
```

## API

### Skeleton Props

| 名称 | 类型 | 默认值 | 说明 |
| --- | --- | --- | --- |
| text | `boolean` | `false` | 文本骨架 |
| round | `boolean` | `false` | 圆角骨架 |
| circle | `boolean` | `false` | 圆形骨架 |
| height | `string \| number` | `undefined` | 骨架高度 |
| width | `string \| number` | `undefined` | 骨架宽度 |
| size | `'small' \| 'medium' \| 'large'` | `undefined` | 骨架大小 |
| repeat | `string \| number` | `1` | 重复次数 |
| animated | `boolean` | `true` | 是否启用动画 |
| sharp | `boolean` | `true` | 是否显示为直角骨架 |

---

<!-- Source: https://www.naiveui.com/zh-CN/components/spin.md -->

