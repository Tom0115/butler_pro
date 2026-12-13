# 面板分割 Split

灵活的布局工具，提供了用户自定义界面布局的可能性。

自 `2.36.0` 开始提供。

## 演示

### 基础用法

```vue
<template>
  <n-split direction="horizontal" style="height: 200px" :max="0.75" :min="0.25">
    <template #1>
      Pane 1
    </template>
    <template #2>
      Pane 2
    </template>
  </n-split>
</template>
```

### 垂直布局

```vue
<template>
  <n-split direction="vertical" style="height: 200px">
    <template #1>
      Pane 1
    </template>
    <template #2>
      Pane 2
    </template>
  </n-split>
</template>
```

### 嵌套布局

```vue
<template>
  <n-split direction="horizontal" style="height: 200px">
    <template #1>
      Pane 1
    </template>
    <template #2>
      <n-split direction="vertical" style="height: 200px">
        <template #1>
          Pane 2
        </template>
        <template #2>
          <n-split direction="horizontal" style="height: 100%">
            <template #1>
              Pane 3
            </template>
            <template #2>
              Pane 4
            </template>
          </n-split>
        </template>
      </n-split>
    </template>
  </n-split>
</template>
```

### 事件

```vue
<script lang="ts" setup>
import { useMessage } from 'naive-ui'

const message = useMessage()
function handleOnDragStart() {
  message.info('开始滚动')
}
function handleOnDragMove() {
  message.info('滚动中')
}
function handleOnDragEnd() {
  message.info('滚动结束')
}
</script>

<template>
  <n-split
    direction="horizontal"
    style="height: 200px"
    @drag-start="handleOnDragStart"
    @drag-move="handleOnDragMove"
    @drag-end="handleOnDragEnd"
  >
    <template #1>
      Pane 1
    </template>
    <template #2>
      Pane 2
    </template>
  </n-split>
</template>
```

### 插槽

```vue
<script lang="ts" setup>
import { SwapHorizontal as SwapHorizontalIcon } from '@vicons/ionicons5'
</script>

<template>
  <n-split
    direction="horizontal"
    style="height: 200px"
    :default-size="0.4"
    :resize-trigger-size="16"
    :min="0.25"
    :max="0.75"
  >
    <template #1>
      Pane 1
    </template>
    <template #2>
      Pane 2
    </template>
    <template #resize-trigger>
      <div
        :style="{
          height: '100%',
          backgroundColor: '#409eff',
          display: 'flex',
          justifyContent: 'center',
          alignItems: 'center',
          borderRadius: '8px',
        }"
      >
        <n-icon color="white" :size="16">
          <SwapHorizontalIcon />
        </n-icon>
      </div>
    </template>
  </n-split>
</template>
```

### 受控的属性值

```vue
<script setup lang="ts">
import { NInputNumber, NSplit } from 'naive-ui'
import { ref } from 'vue'

const split = ref<number>(0.8)
</script>

<template>
  <n-flex vertical>
    <NInputNumber
      v-model:value="split"
      :step="0.1"
      clearable
      :max="1"
      :min="0"
    />
    <NSplit v-model:size="split" style="height: 200px">
      <template #1>
        <div style="width: 100%; background-color: black" />
      </template>
      <template #2>
        <div style="width: 100%; background-color: red" />
      </template>
    </NSplit>
  </n-flex>
</template>
```

### 使用像素值控制尺寸

自 `2.38.2` 开始，`min`、`max`、`size` 和 `default-size` 属性可以接受像素值。

```vue
<template>
  <n-split
    direction="horizontal"
    style="height: 200px"
    max="300px"
    min="100px"
    default-size="200px"
  >
    <template #1>
      Pane 1:<br>
      min 100px<br>
      default 200px<br>
      max 300px
    </template>
    <template #2>
      Pane 2
    </template>
  </n-split>
</template>
```

## API

### Split Props

| 名称 | 类型 | 默认值 | 说明 | 版本 |
| --- | --- | --- | --- | --- |
| default-size | `string \| number` | `0.5` | Split 的默认分割大小，为 `number` 类型时应该为 0 ~ 1 之间的值，为 `string` 类型时应该为 `${number}px` 格式 | 2.36.0, `string` 2.38.2 |
| direction | `'horizontal' \| 'vertical'` | `'horizontal'` | Split 的分割方向 | 2.36.0 |
| disabled | `boolean` | `false` | 是否禁用 | 2.36.0 |
| max | `string \| number` | `1` | Split 的分割最大阈值，为 `number` 类型时应该为 0 ~ 1 之间的值，为 `string` 类型时应该为 `${number}px` 格式 | 2.36.0, `string` 2.38.2 |
| min | `string \| number` | `0` | Split 的分割最小阈值，为 `number` 类型时应该为 0 ~ 1 之间的值，为 `string` 类型时应该为 `${number}px` 格式 | 2.36.0, `string` 2.38.2 |
| pane1-class | `string` | `undefined` | 第一个面板的类名 | 2.38.2 |
| pane1-style | `Object \| string` | `undefined` | 第一个面板的样式 | 2.38.2 |
| pane2-class | `string` | `undefined` | 第二个面板的类名 | 2.38.2 |
| pane2-style | `Object \| string` | `undefined` | 第二个面板的样式 | 2.38.2 |
| resize-trigger-size | `number` | `3` | Split 的分隔条大小 | 2.36.0 |
| size | `string \| number` | `undefined` | Split 的受控分割大小，为 `number` 类型时应该为 0 ~ 1 之间的值，为 `string` 类型时应该为 `${number}px` 格式 | 2.38.0, `string` 2.38.2 |
| watch-props | `Array<'defaultSize'>` | `undefined` | 需要检测变更的默认属性，检测后组件状态会更新。注意：`watch-props` 本身不是响应式的 | 2.38.0 |
| on-drag-start | `(e: Event) => void` | `undefined` | 开始拖拽的回调函数 | 2.36.0 |
| on-drag-move | `(e: Event) => void` | `undefined` | 拖拽中的回调函数 | 2.36.0 |
| on-drag-end | `(e: Event) => void` | `undefined` | 结束拖拽的回调函数 | 2.36.0 |
| on-update:size | `(value: string \| number) => void` | `undefined` | 组件 `size` 属性变化时触发的回调，如果 `props.value` 或 `props.defaultValue` 是 `string`， 则 `value` 为 `string` | 2.38.0 |

### Split Slots

| 名称           | 参数 | 说明           | 版本   |
| -------------- | ---- | -------------- | ------ |
| 1              | `()` | 第一个面板内容 | 2.36.0 |
| 2              | `()` | 第二个面板内容 | 2.36.0 |
| resize-trigger | `()` | 分割条内容     | 2.36.0 |

---

<!-- Source: https://www.naiveui.com/zh-CN/components/collapse-transition.md -->

