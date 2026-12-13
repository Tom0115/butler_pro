# 元素 Element

Element 上面有很多 Naive UI 提供的主题变量。

## 演示

### 基础

你可以使用上面的 CSS 变量。如果你需要在 JS 中使用这些变量，请使用 [useThemeVars](https://www.naiveui.com/zh-CN/docs/theme.md#use-theme-vars)。

```vue
<script lang="ts" setup>
import { darkTheme } from 'naive-ui'
import { ref } from 'vue'

const theme = ref<typeof darkTheme | null>(null)
</script>

<template>
  <n-space vertical>
    <n-space>
      <n-button @click="theme = darkTheme">
        深色
      </n-button>
      <n-button @click="theme = null">
        浅色
      </n-button>
    </n-space>
    <n-config-provider :theme="theme">
      <n-card>
        <n-el
          tag="span"
          style="
            color: var(--primary-color);
            transition: 0.3s var(--cubic-bezier-ease-in-out);
          "
        >
          我是个 span 标签
        </n-el>
      </n-card>
    </n-config-provider>
  </n-space>
</template>
```

## API

### Element Props

| 名称 | 类型     | 默认值  | 说明                           |
| ---- | -------- | ------- | ------------------------------ |
| tag  | `string` | `'div'` | `n-element` 需要渲染为什么元素 |

### Element Slots

| 名称    | 参数 | 说明     |
| ------- | ---- | -------- |
| default | `()` | 元素内容 |

---

<!-- Source: https://www.naiveui.com/zh-CN/components/global-style.md -->

