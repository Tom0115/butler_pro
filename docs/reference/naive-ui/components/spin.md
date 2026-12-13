# 加载 Spin

按理说它叫做 Loading 也可以，但是为啥叫 Spin 呢？因为还有一个属性更少的内部组件叫 Loading。

## 演示

### 基础用法

有 `small`、`medium` 和 `large` 的 Spin.

```vue
<template>
  <n-space>
    <n-spin size="small" />
    <n-spin size="medium" />
    <n-spin size="large" />
  </n-space>
</template>
```

### 填充内容

你可以把其他内容包裹在 Spin 中。

```vue
<script lang="ts" setup>
import { ref } from 'vue'

const show = ref(false)
</script>

<template>
  <n-space vertical>
    <n-spin :show="show">
      <n-alert title="啦啦啦" type="success">
        明天再打开行李箱。宝贝，挂电话啦。
      </n-alert>
    </n-spin>
    <n-button @click="show = !show">
      点击来转圈
    </n-button>
  </n-space>
</template>
```

### 文字信息

你可以在圈圈的下面放一点文字信息。

```vue
<script lang="ts" setup>
import { ref } from 'vue'

const show = ref(false)
</script>

<template>
  <n-space vertical>
    <n-spin :show="show">
      <n-alert title="啦啦啦" type="success">
        明天再打开行李箱。宝贝，挂电话啦。
      </n-alert>
      <template #description>
        你不知道你有多幸运
      </template>
    </n-spin>
    <n-button @click="show = !show">
      点击来转圈
    </n-button>
  </n-space>
</template>
```

### 自定义图标

```vue
<script lang="ts" setup>
import { Reload } from '@vicons/ionicons5'
import { ref } from 'vue'

const show = ref(false)
</script>

<template>
  <n-spin :show="show">
    <template #icon>
      <n-icon>
        <Reload />
      </n-icon>
    </template>
  </n-spin>
</template>
```

### 延迟

你可以设置一个显示延迟时间。在延迟时间到达前结束，Spin 将不会显示

```vue
<script lang="ts" setup>
import { ref } from 'vue'

const show = ref(false)
</script>

<template>
  <n-space vertical>
    <n-spin :show="show" :delay="1000">
      <n-alert title="La La La" type="success">
        明天再打开行李箱。宝贝，挂电话啦。
      </n-alert>
    </n-spin>
    <n-button @click="show = !show">
      {{ show ? '不要再转啦' : '点击来转圈' }}
    </n-button>
  </n-space>
</template>
```

## API

### Spin Props

| 名称 | 类型 | 默认值 | 说明 | 版本 |
| --- | --- | --- | --- | --- |
| content-class | `string` | `undefined` | Spin 内容的类名 | 2.36.0 |
| content-style | `string \| Object` | `undefined` | Spin 内容的样式 | 2.36.0 |
| description | `string` | `undefined` | Spin 的文字信息 |
| rotate | `boolean` | `true` | 自定义的加载图标是否有旋转动画 |
| size | `'small' \| 'medium' \| 'large' \| number` | `'medium'` | Spin 的尺寸 |
| show | `boolean` | `true` | 在填入内容的情况下 Spin 是否激活，直接使用 Spin 时不生效 |
| stroke-width | `number` | `undefined` | Spin 边缘的相对宽度，假定 Spin 的外侧半径是 100 |
| radius | `number` | `100` | Spin 图标的外侧半径 | 2.44.0 |
| scale | `number` | `1` | Spin 图标的缩放比例 | 2.44.0 |
| stroke | `string` | `undefined` | Spin 的颜色 |
| delay | `number` | `undefined` | 延迟显示加载效果的时间, 单位为毫秒（避免闪烁） |

### Spin Slots

| 名称        | 参数 | 说明                            |
| ----------- | ---- | ------------------------------- |
| default     | `()` | 如果填入，Spin 会包裹填入的内容 |
| description | `()` | Spin 的文字信息                 |
| icon        | `()` | 自定义的加载图标                |

---

<!-- Source: https://www.naiveui.com/zh-CN/components/tooltip.md -->

