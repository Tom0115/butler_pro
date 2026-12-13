# 侧边导航 Anchor

你永远的指路明灯。

## 演示

### 基础用法

```vue
<script lang="ts" setup>
import { ref } from 'vue'

const showRail = ref(true)
const showBackground = ref(true)
</script>

<template>
  <n-space style="margin-bottom: 12px">
    <n-switch v-model:value="showRail" /> 展示轨道
    <n-switch v-model:value="showBackground" /> 展示背景
  </n-space>
  <n-anchor :show-rail="showRail" :show-background="showBackground">
    <n-anchor-link title="演示" href="#演示">
      <n-anchor-link title="基础用法" href="#basic.vue" />
      <n-anchor-link title="忽略间隔" href="#ignore-gap.vue" />
      <n-anchor-link title="固定" href="#affix.vue" />
      <n-anchor-link title="滚动到" href="#scrollto.vue" />
    </n-anchor-link>
    <n-anchor-link title="API" href="#API" />
  </n-anchor>
</template>
```

### 忽略间隔

```vue
<template>
  <div style="height: 200px">
    <n-row :gutter="12">
      <n-col :span="6">
        <div />
      </n-col>
      <n-col :span="6">
        <div />
      </n-col>
      <n-col :span="6">
        <div style="width: 160px; float: right">
          <n-anchor style="z-index: 1" ignore-gap>
            <n-anchor-link title="演示" href="#演示">
              <n-anchor-link title="忽略间隔" href="#ignore-gap.vue" />
              <n-anchor-link title="固定" href="#affix.vue" />
              <n-anchor-link title="滚动到" href="#scrollto.vue" />
            </n-anchor-link>
            <n-anchor-link title="API" href="#API" />
          </n-anchor>
        </div>
      </n-col>
      <n-col :span="6">
        <div style="width: 160px; float: right">
          <n-anchor style="z-index: 1">
            <n-anchor-link title="演示" href="#演示">
              <n-anchor-link title="忽略间隔" href="#ignore-gap.vue" />
              <n-anchor-link title="固定" href="#affix.vue" />
              <n-anchor-link title="滚动到" href="#scrollto.vue" />
            </n-anchor-link>
            <n-anchor-link title="API" href="#API" />
          </n-anchor>
        </div>
      </n-col>
    </n-row>
  </div>
</template>
```

### 固定

在固定模式下，Anchor 还接受和 Affix 一样的 Props。

```vue
<template>
  <div style="height: 200px">
    <n-anchor
      affix
      listen-to=".document-scroll-container"
      :trigger-top="24"
      :top="88"
      style="z-index: 1"
      :bound="24"
    >
      <n-anchor-link title="演示" href="#演示">
        <n-anchor-link title="基础用法" href="#basic.vue" />
        <n-anchor-link title="忽略间隔" href="#ignore-gap.vue" />
        <n-anchor-link title="固定" href="#affix.vue" />
        <n-anchor-link title="滚动到" href="#scrollto.vue" />
      </n-anchor-link>
      <n-anchor-link title="API" href="#API" />
    </n-anchor>
  </div>
</template>
```

### 滚动到

```vue
<script lang="ts" setup>
import type { AnchorInst } from 'naive-ui'
import { ref } from 'vue'

const anchorRef = ref<AnchorInst | null>(null)
function scrollTo(href: string) {
  anchorRef.value?.scrollTo(href)
}
</script>

<template>
  <div style="height: 200px; padding-left: 200px">
    <n-anchor ref="anchorRef" :bound="24" style="z-index: 1">
      <n-anchor-link title="演示" href="#演示">
        <n-anchor-link title="基础用法" href="#basic.vue" />
        <n-anchor-link title="忽略间隔" href="#ignore-gap.vue" />
        <n-anchor-link title="固定" href="#affix.vue" />
        <n-anchor-link title="滚动到" href="#scrollto.vue" />
      </n-anchor-link>
      <n-anchor-link title="API" href="#API" />
    </n-anchor>
  </div>
  <n-space style="padding-left: 400px">
    <n-button @click="scrollTo('#basic.vue')">
      基础用法
    </n-button>
    <n-button @click="scrollTo('#affix.vue')">
      固定
    </n-button>
  </n-space>
</template>
```

## API

### Anchor Props

| 名称 | 类型 | 默认值 | 说明 |
| --- | --- | --- | --- |
| affix | `boolean` | `false` | Anchor 是否像 Affix 一样展示，如果设定为 `true`，它还会接受 [Affix](https://www.naiveui.com/zh-CN/components/affix.md#Affix-Props) 的 Props |
| bound | `number` | `12` | 元素开始触发 anchor 的偏移量 |
| ignore-gap | `boolean` | `false` | 如果设定为 `true`, 导航将显示在准确的 href 区域 |
| offset-target | `string \| HTMLElement \| Window \| Document \| (() => HTMLElement)` | `document` | 计算偏移位置相对的元素或选择器。如果你滚动的不是整个文档而只是其中的一部分，那你有可能要设定这个 |
| show-rail | `boolean` | `true` | 是否展示侧面的轨道 |
| show-background | `boolean` | `true` | 是否展示 link 的背景 |
| type | `'rail' \| 'block'` | `'rail'` | Anchor 的风格，`'block'` 为块状风格，`'rail'` 为轨道风格 |

### AnchorLink Props

| 名称  | 类型     | 默认值      | 说明     |
| ----- | -------- | ----------- | -------- |
| href  | `string` | `undefined` | 锚点链接 |
| title | `stirng` | `undefined` | 锚点标题 |

### AnchorLink Slots

| 名称  | 参数 | 说明     | 版本   |
| ----- | ---- | -------- | ------ |
| title | `()` | 锚点标题 | 2.42.0 |

### Anchor Methods

| 名称     | 类型                     | 说明                   |
| -------- | ------------------------ | ---------------------- |
| scrollTo | `(href: string) => void` | 手动触发到指定滚动位置 |

---

<!-- Source: https://www.naiveui.com/zh-CN/components/back-top.md -->

