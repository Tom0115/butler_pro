# 创建适配主题的组件

你可能觉得只用内置的组件不够爽，想自己也写适配主题的组件。

Naive UI 提供一些工具帮助开发者简单的创建支持主题的组件。

## 演示

### 提供主题

使用 `n-config-provider` 来设定它全部的后代组件主题。

```vue
<script setup lang="ts">
import { darkTheme } from 'naive-ui'
import { ref } from 'vue'

const theme = ref<typeof darkTheme | null>(null)
</script>

<template>
  <n-config-provider :theme="theme">
    <n-card>
      <n-space>
        <n-button @click="theme = darkTheme">
          Dark
        </n-button>
        <n-button @click="theme = null">
          Light
        </n-button>
      </n-space>
    </n-card>
  </n-config-provider>
</template>
```

### 使用元素组件

Naive UI 提供 `n-element` 组件，参考 [Element](https://www.naiveui.com/zh-CN/components/element.md)。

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

### useThemeVars

Naive UI 提供 `useThemeVars`，它包含了常见的主题变量。

```vue
<script setup lang="ts">
import { useThemeVars } from 'naive-ui'

const themeVars = useThemeVars()
</script>

<template>
  <pre style="overflow: auto">{{ themeVars }}</pre>
</template>
```

---

<!-- Source: https://www.naiveui.com/zh-CN/docs/style-conflict.md -->

