# 按钮 Button

按钮用来触发一些操作。

## 演示

### 基础

按钮的 `type` 分别为 `default`、`tertiary`、`primary`、`info`、`success`、`warning` 和 `error`。

```vue
<template>
  <n-space>
    <n-button>Default</n-button>
    <n-button type="tertiary">
      Tertiary
    </n-button>
    <n-button type="primary">
      Primary
    </n-button>
    <n-button type="info">
      Info
    </n-button>
    <n-button type="success">
      Success
    </n-button>
    <n-button type="warning">
      Warning
    </n-button>
    <n-button type="error">
      Error
    </n-button>
  </n-space>
</template>
```

### 次要按钮

```vue
<script lang="ts" setup>
import { CashOutline as CashIcon } from '@vicons/ionicons5'
</script>

<template>
  <n-space>
    <n-button strong secondary>
      Default
    </n-button>
    <n-button strong secondary type="tertiary">
      Tertiary
    </n-button>
    <n-button strong secondary type="primary">
      Primary
    </n-button>
    <n-button strong secondary type="info">
      Info
    </n-button>
    <n-button strong secondary type="success">
      Success
    </n-button>
    <n-button strong secondary type="warning">
      Warning
    </n-button>
    <n-button strong secondary type="error">
      Error
    </n-button>
    <n-button strong secondary round>
      Default
    </n-button>
    <n-button strong secondary round type="primary">
      Primary
    </n-button>
    <n-button strong secondary round type="info">
      Info
    </n-button>
    <n-button strong secondary round type="success">
      Success
    </n-button>
    <n-button strong secondary round type="warning">
      Warning
    </n-button>
    <n-button strong secondary round type="error">
      Error
    </n-button>
    <n-button strong secondary circle>
      <template #icon>
        <n-icon><CashIcon /></n-icon>
      </template>
    </n-button>
    <n-button strong secondary circle type="primary">
      <template #icon>
        <n-icon><CashIcon /></n-icon>
      </template>
    </n-button>
    <n-button strong secondary circle type="info">
      <template #icon>
        <n-icon><CashIcon /></n-icon>
      </template>
    </n-button>
    <n-button strong secondary circle type="success">
      <template #icon>
        <n-icon><CashIcon /></n-icon>
      </template>
    </n-button>
    <n-button strong secondary circle type="warning">
      <template #icon>
        <n-icon><CashIcon /></n-icon>
      </template>
    </n-button>
    <n-button strong secondary circle type="error">
      <template #icon>
        <n-icon><CashIcon /></n-icon>
      </template>
    </n-button>
  </n-space>
</template>
```

### 次次要按钮

```vue
<script lang="ts" setup>
import { CashOutline as CashIcon } from '@vicons/ionicons5'
</script>

<template>
  <n-space>
    <n-button tertiary>
      Default
    </n-button>
    <n-button tertiary type="primary">
      Primary
    </n-button>
    <n-button tertiary type="info">
      Info
    </n-button>
    <n-button tertiary type="success">
      Success
    </n-button>
    <n-button tertiary type="warning">
      Warning
    </n-button>
    <n-button tertiary type="error">
      Error
    </n-button>
    <n-button tertiary round>
      Default
    </n-button>
    <n-button tertiary round type="primary">
      Primary
    </n-button>
    <n-button tertiary round type="info">
      Info
    </n-button>
    <n-button tertiary round type="success">
      Success
    </n-button>
    <n-button tertiary round type="warning">
      Warning
    </n-button>
    <n-button tertiary round type="error">
      Error
    </n-button>
    <n-button tertiary circle>
      <template #icon>
        <n-icon><CashIcon /></n-icon>
      </template>
    </n-button>
    <n-button tertiary circle type="primary">
      <template #icon>
        <n-icon><CashIcon /></n-icon>
      </template>
    </n-button>
    <n-button tertiary circle type="info">
      <template #icon>
        <n-icon><CashIcon /></n-icon>
      </template>
    </n-button>
    <n-button tertiary circle type="success">
      <n-icon><CashIcon /></n-icon>
    </n-button>
    <n-button tertiary circle type="warning">
      <template #icon>
        <n-icon><CashIcon /></n-icon>
      </template>
    </n-button>
    <n-button tertiary circle type="error">
      <template #icon>
        <n-icon><CashIcon /></n-icon>
      </template>
    </n-button>
  </n-space>
</template>
```

### 次次次要按钮

```vue
<script lang="ts" setup>
import { CashOutline as CashIcon } from '@vicons/ionicons5'
</script>

<template>
  <n-space>
    <n-button quaternary>
      Default
    </n-button>
    <n-button quaternary type="primary">
      Primary
    </n-button>
    <n-button quaternary type="info">
      Info
    </n-button>
    <n-button quaternary type="success">
      Success
    </n-button>
    <n-button quaternary type="warning">
      Warning
    </n-button>
    <n-button quaternary type="error">
      Error
    </n-button>
    <n-button quaternary round>
      Default
    </n-button>
    <n-button quaternary round type="primary">
      Primary
    </n-button>
    <n-button quaternary round type="info">
      Info
    </n-button>
    <n-button quaternary round type="success">
      Success
    </n-button>
    <n-button quaternary round type="warning">
      Warning
    </n-button>
    <n-button quaternary round type="error">
      Error
    </n-button>
    <n-button quaternary circle>
      <template #icon>
        <n-icon><CashIcon /></n-icon>
      </template>
    </n-button>
    <n-button quaternary circle type="primary">
      <template #icon>
        <n-icon><CashIcon /></n-icon>
      </template>
    </n-button>
    <n-button quaternary circle type="info">
      <template #icon>
        <n-icon><CashIcon /></n-icon>
      </template>
    </n-button>
    <n-button quaternary circle type="success">
      <template #icon>
        <n-icon><CashIcon /></n-icon>
      </template>
    </n-button>
    <n-button quaternary circle type="warning">
      <template #icon>
        <n-icon><CashIcon /></n-icon>
      </template>
    </n-button>
    <n-button quaternary circle type="error">
      <template #icon>
        <n-icon><CashIcon /></n-icon>
      </template>
    </n-button>
  </n-space>
</template>
```

### 虚线按钮

使用 `dashed` 来使用虚线按钮。

```vue
<template>
  <n-space>
    <n-button dashed>
      Default
    </n-button>
    <n-button type="primary" dashed>
      Primary
    </n-button>
    <n-button type="info" dashed>
      Info
    </n-button>
    <n-button type="success" dashed>
      Success
    </n-button>
    <n-button type="warning" dashed>
      Warning
    </n-button>
    <n-button type="error" dashed>
      Error
    </n-button>
  </n-space>
</template>
```

### 尺寸

有 `tiny`、`small`、`medium` 和 `large` 尺寸。

```vue
<template>
  <n-space align="baseline">
    <n-button size="tiny" secondary strong>
      小小
    </n-button>
    <n-button size="small" secondary strong>
      小
    </n-button>
    <n-button size="medium" secondary strong>
      不小
    </n-button>
    <n-button size="large" secondary strong>
      不不小
    </n-button>
  </n-space>
</template>
```

### 文本按钮

长得就像文本。

```vue
<script lang="ts" setup>
import { TrainOutline as TrainIcon } from '@vicons/ionicons5'
</script>

<template>
  <n-button text>
    <template #icon>
      <n-icon>
        <TrainIcon />
      </n-icon>
    </template>
    那车头依然吐着烟
  </n-button>
</template>
```

### 标签

你可以把按钮渲染成不同的标签，比如 `<a />`。

```vue
<template>
  <n-button
    text
    tag="a"
    href="https://anyway.fm/news.php"
    target="_blank"
    type="primary"
  >
    安妮薇时报
  </n-button>
</template>
```

### 禁用

按钮可以被禁用。

```vue
<template>
  <n-button disabled>
    不许点
  </n-button>
</template>
```

### 图标

在按钮上使用图标，可以使用 `render-icon` 属性或 `icon` 插槽。

```vue
<script lang="ts" setup>
import { CashOutline as CashIcon } from '@vicons/ionicons5'
import { NIcon } from 'naive-ui'
import { h } from 'vue'

function renderIcon() {
  return h(NIcon, null, {
    default: () => h(CashIcon)
  })
}
</script>

<template>
  <n-space>
    <n-button secondary strong :render-icon="renderIcon">
      +100 元
    </n-button>
    <n-button icon-placement="right" secondary strong>
      <template #icon>
        <NIcon>
          <CashIcon />
        </NIcon>
      </template>
      +100 元
    </n-button>
  </n-space>
</template>
```

### 事件

处理按钮的事件。

```vue
<script lang="ts" setup>
import { useMessage } from 'naive-ui'

const message = useMessage()
function handleClick() {
  message.info('Button Clicked')
}
</script>

<template>
  <n-button @click="handleClick">
    点它
  </n-button>
</template>
```

### 形状

按钮拥有不同的形状。

```vue
<script lang="ts" setup>
import { CashOutline as CashIcon } from '@vicons/ionicons5'
</script>

<template>
  <n-space>
    <n-button circle>
      <template #icon>
        <n-icon><CashIcon /></n-icon>
      </template>
    </n-button>
    <n-button round>
      圆角
    </n-button>
    <n-button>方</n-button>
  </n-space>
</template>
```

### 透明背景

`Ghost` 按钮有透明的背景。

```vue
<template>
  <n-space>
    <n-button ghost>
      Default
    </n-button>
    <n-button type="primary" ghost>
      Primary
    </n-button>
    <n-button type="info" ghost>
      Info
    </n-button>
    <n-button type="success" ghost>
      Success
    </n-button>
    <n-button type="warning" ghost>
      Warning
    </n-button>
    <n-button type="error" ghost>
      Error
    </n-button>
  </n-space>
</template>
```

### 加载中

按钮有加载状态。

```vue
<script lang="ts" setup>
import { CashOutline as CashIcon } from '@vicons/ionicons5'
import { ref } from 'vue'

const loading = ref(false)
function handleClick() {
  loading.value = true
  setTimeout(() => {
    loading.value = false
  }, 2000)
}
</script>

<template>
  <n-space>
    <n-button :loading="loading" @click="handleClick">
      <template #icon>
        <n-icon>
          <CashIcon />
        </n-icon>
      </template>
      点我
    </n-button>
    <n-button :loading="loading" @click="handleClick">
      点我
    </n-button>
  </n-space>
</template>
```

### 自定义颜色

这两个颜色看起来像毒蘑菇。

```vue
<script lang="ts" setup>
import { CashOutline as CashIcon } from '@vicons/ionicons5'
</script>

<template>
  <n-space align="center">
    <n-button color="#8a2be2">
      <template #icon>
        <n-icon>
          <CashIcon />
        </n-icon>
      </template>
      #8a2be2
    </n-button>
    <n-button color="#ff69b4">
      <template #icon>
        <n-icon>
          <CashIcon />
        </n-icon>
      </template>
      #ff69b4
    </n-button>
    <n-button ghost color="#8a2be2">
      <template #icon>
        <n-icon>
          <CashIcon />
        </n-icon>
      </template>
      #8a2be2
    </n-button>
    <n-button ghost color="#ff69b4">
      <template #icon>
        <n-icon>
          <CashIcon />
        </n-icon>
      </template>
      #ff69b4
    </n-button>
    <n-button text color="#8a2be2">
      <template #icon>
        <n-icon>
          <CashIcon />
        </n-icon>
      </template>
      #8a2be2
    </n-button>
    <n-button text color="#ff69b4">
      <template #icon>
        <n-icon>
          <CashIcon />
        </n-icon>
      </template>
      #ff69b4
    </n-button>
  </n-space>
</template>
```

### 按钮组

可以把几个按钮结合成按钮组。

```vue
<script lang="ts" setup>
import { LogInOutline as LogInIcon } from '@vicons/ionicons5'
</script>

<template>
  <n-space>
    <n-button-group vertical>
      <n-button round>
        <template #icon>
          <n-icon><LogInIcon /></n-icon>
        </template>
        活着
      </n-button>
      <n-button ghost>
        <template #icon>
          <n-icon><LogInIcon /></n-icon>
        </template>
        不多
      </n-button>
      <n-button>
        <template #icon>
          <n-icon><LogInIcon /></n-icon>
        </template>
        不少
      </n-button>
    </n-button-group>
    <n-button-group vertical size="large">
      <n-button>
        <template #icon>
          <n-icon><LogInIcon /></n-icon>
        </template>
        幸福
      </n-button>
      <n-button>
        <template #icon>
          <n-icon><LogInIcon /></n-icon>
        </template>
        刚好
      </n-button>
      <n-button ghost round>
        <template #icon>
          <n-icon><LogInIcon /></n-icon>
        </template>
        够用
      </n-button>
    </n-button-group>
    <n-button-group size="small">
      <n-button type="default" round>
        <template #icon>
          <n-icon><LogInIcon /></n-icon>
        </template>
        活着
      </n-button>
      <n-button type="default">
        <template #icon>
          <n-icon><LogInIcon /></n-icon>
        </template>
        其实
      </n-button>
      <n-button type="default">
        <template #icon>
          <n-icon><LogInIcon /></n-icon>
        </template>
        很好
      </n-button>
    </n-button-group>
    <n-button-group>
      <n-button ghost>
        <template #icon>
          <n-icon><LogInIcon /></n-icon>
        </template>
        再吃
      </n-button>
      <n-button ghost>
        <template #icon>
          <n-icon><LogInIcon /></n-icon>
        </template>
        一颗
      </n-button>
      <n-button round>
        <template #icon>
          <n-icon><LogInIcon /></n-icon>
        </template>
        苹果
      </n-button>
    </n-button-group>
  </n-space>
</template>
```

### 使用图标作为按钮

有时你可能会想用图标作为按钮并且自定义一些尺寸。这时你可以使用 `text` 按钮和 `font-size` 来进行设定。

```vue
<script lang="ts" setup>
import { CashOutline as CashIcon } from '@vicons/ionicons5'
</script>

<template>
  <n-button text style="font-size: 24px">
    <n-icon>
      <CashIcon />
    </n-icon>
  </n-button>
</template>
```

### 配合 Popover 的特殊情况

disabled 的原生 button 不会触发部分鼠标事件，因此 `n-popover` 无法监听到相关的事件。如果你需要在这种情况下使用，可以使用 `tag` 属性来调整 button 的行为。

```vue
<template>
  <n-space>
    <n-tooltip>
      <template #trigger>
        <n-button disabled tag="div">
          突破
        </n-button>
      </template>
      工作遇到困难，齐心协力一起解决
    </n-tooltip>
    <n-button>两天加班换一天调休</n-button>
    <n-tooltip>
      <template #trigger>
        <n-button disabled tag="div">
          惦记
        </n-button>
      </template>
      你必然一身才华，才会被这么多人惦记
    </n-tooltip>
  </n-space>
</template>
```

## API

### Button Props

| 名称 | 类型 | 默认值 | 说明 | 版本 |
| --- | --- | --- | --- | --- |
| attr-type | `'button' \| 'submit' \| 'reset'` | `'button'` | 按钮的 DOM 的 `type` 属性 |  |
| block | `boolean` | `false` | 按钮是否显示为块级 |  |
| bordered | `boolean` | `true` | 按钮是否显示 border |  |
| circle | `boolean` | `false` | 按钮是否为圆形 |  |
| color | `string` | `undefined` | 按钮颜色（支持形如 `#FFF`， `#FFFFFF`， `yellow`，`rgb(0, 0, 0)` 的颜色） |  |
| dashed | `boolean` | `false` | 按钮边框是否为虚线 |  |
| disabled | `boolean` | `false` | 按钮是否禁用 |  |
| focusable | `boolean` | `true` | 按钮是否可以被聚焦 |  |
| ghost | `boolean` | `false` | 按钮是否透明 |  |
| native-focus-behavior | `boolean` | 浏览器不是 Safari | 按钮是否遵循原生的 focus 行为。Safari 原生的 button 无法通过点击被聚焦，所以默认情况下 naive-ui 做了一些处理使它可以被聚焦，如果你不需要这种行为，或者发现你需要让按钮可被拖动，可以开启这个属性 | 2.28.3 |
| icon-placement | `'left' \| 'right'` | `'left'` | 按钮中图标的位置 |  |
| keyboard | `boolean` | `true` | 是否支持键盘操作 |  |
| loading | `boolean` | `false` | 按钮是否显示加载状态 |  |
| quaternary | `boolean` | `false` | 是否是四级按钮 |  |
| spin-props | `{ strokeWidth?: number, stroke?: string, scale?: number, radius?: number }` | `undefined` | 加载图标的属性 | 2.44.0 |
| render-icon | `() => VNodeChild` | `undefined` | 按钮图标的渲染函数 | 2.34.0 |
| round | `boolean` | `false` | 按钮是否显示圆角 |  |
| size | `'tiny' \| 'small' \| 'medium' \| 'large'` | `'medium'` | 按钮的尺寸 |  |
| secondary | `boolean` | `false` | 是否是次要按钮 |  |
| strong | `boolean` | `false` | 按钮文字是否加粗 |  |
| tertiary | `boolean` | `false` | 是否是三级按钮 |  |
| text | `boolean` | `false` | 是否显示为文本按钮 |  |
| text-color | `string` | `undefined` | 按钮文字颜色（支持形如 `#FFF`， `#FFFFFF`， `yellow`，`rgb(0, 0, 0)` 的颜色） |  |
| type | `'default' \| 'tertiary' \| 'primary' \| 'success' \| 'info' \| 'warning' \| 'error'` | `'default'` | 按钮的类型 |  |
| tag | `string` | `'button'` | 按钮需要被渲染为什么标签 |  |

### ButtonGroup Props

| 名称 | 类型 | 默认值 | 说明 |
| --- | --- | --- | --- |
| size | `'tiny' \| 'small' \| 'medium' \| 'large'` | `undefined` | 在组内的按钮的尺寸。如果设定，内部的按钮尺寸将不生效 |
| vertical | `boolean` | `false` | 组内按钮的排列方式 |

### Button Slots

| 名称    | 参数 | 说明       |
| ------- | ---- | ---------- |
| default | `()` | 按钮的内容 |
| icon    | `()` | 按钮的图标 |

### ButtonGroup Slots

| 名称    | 参数 | 说明         |
| ------- | ---- | ------------ |
| default | `()` | 按钮组的内容 |

---

<!-- Source: https://www.naiveui.com/zh-CN/components/card.md -->

