# 加载条 Loading Bar

焦虑的安慰剂，疗效尚可。

> **使用前提**
>
> 如果你想使用加载条，你需要把调用其方法的组件放在 `n-loading-bar-provider` 内部并且注入 `loadingBar`。

例如：

```html
<!-- App.vue -->
<n-loading-bar-provider>
  <content />
</n-loading-bar-provider>
```

```js
import { useLoadingBar } from 'naive-ui'
import { defineComponent } from 'vue'

// content
export default defineComponent({
  setup() {
    const loadingBar = useLoadingBar()
    return {
      loading() {
        loadingBar.start()
      }
    }
  }
})
```

## 演示

### 基础用法

```vue
<script lang="ts" setup>
import { useLoadingBar } from 'naive-ui'
import { ref } from 'vue'

const loadingBar = useLoadingBar()
const disabled = ref(true)

function handleStart() {
  loadingBar.start()
  disabled.value = false
}

function handleFinish() {
  loadingBar.finish()
  disabled.value = true
}

function handleError() {
  disabled.value = true
  loadingBar.error()
}
</script>

<template>
  <n-space>
    <n-button @click="handleStart">
      开始
    </n-button>
    <n-button :disabled="disabled" @click="handleFinish">
      结束
    </n-button>
    <n-button @click="handleError">
      报个错
    </n-button>
  </n-space>
</template>
```

### 在局部使用进度条

你可以设定 `to` 来控制进度条的挂载位置

```vue
<script lang="ts" setup>
import { NButton, NSpace, useLoadingBar } from 'naive-ui'
import { defineComponent, h, ref } from 'vue'

// 定义 LoadingBarTrigger 组件
const LoadingBarTrigger = defineComponent(() => {
  const loadingBar = useLoadingBar()
  return () => {
    return h(NSpace, null, {
      default: () => [
        h(NButton, { onClick: () => loadingBar.start() }, () => 'Start'),
        h(NButton, { onClick: () => loadingBar.finish() }, () => 'Finish')
      ]
    })
  }
})

const loadingBarTargetRef = ref<undefined | HTMLElement>(undefined)
</script>

<template>
  <n-loading-bar-provider
    :to="loadingBarTargetRef"
    container-style="position: absolute;"
  >
    <div
      ref="loadingBarTargetRef"
      style="
        position: absolute;
        top: 0;
        right: 0;
        bottom: 0;
        left: 0;
        border-radius: var(--n-border-radius);
        overflow: hidden;
        pointer-events: none;
      "
    />
    <LoadingBarTrigger />
  </n-loading-bar-provider>
</template>
```

## API

### LoadingBarProvider Props

| 名称 | 类型 | 默认值 | 说明 | 版本 |
| --- | --- | --- | --- | --- |
| container-class | `string` | `undefined` | 加载条容器的类名 | 2.33.4 |
| container-style | `string \| object` | `undefined` | 加载条容器的样式 | 2.33.4 |
| loading-bar-style | `{ loading?: string \| object, error?: string \| object }` | `undefined` | 加载条样式 |  |
| to | `string \| HTMLElement \| false` | `undefined` | 加载条的挂载位置 | 2.33.4 |

### loadingBar Injection Methods

| 名称   | 类型         | 说明                     |
| ------ | ------------ | ------------------------ |
| error  | `() => void` | 加载条出现错误的回调函数 |
| finish | `() => void` | 加载条结束加载的回调函数 |
| start  | `() => void` | 加载条开始加载的回调函数 |

---

<!-- Source: https://www.naiveui.com/zh-CN/components/menu.md -->

