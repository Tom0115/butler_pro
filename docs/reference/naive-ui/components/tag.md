# 标签 Tag

通常用来展示一些属性，偶尔也用来当一些备选的属性。

## 演示

### 基础

它有不同的类型。

```vue
<template>
  <n-space>
    <n-tag> 爱在西元前 </n-tag>
    <n-tag type="success">
      不该
    </n-tag>
    <n-tag type="warning">
      超人不会飞
    </n-tag>
    <n-tag type="error">
      手写的从前
    </n-tag>
    <n-tag type="info">
      哪里都是你
    </n-tag>
  </n-space>
</template>
```

### 无边框

```vue
<template>
  <n-space>
    <n-tag :bordered="false">
      爱在西元前
    </n-tag>
    <n-tag :bordered="false" type="success">
      不该
    </n-tag>
    <n-tag :bordered="false" type="warning">
      超人不会飞
    </n-tag>
    <n-tag :bordered="false" type="error">
      手写的从前
    </n-tag>
    <n-tag :bordered="false" type="info">
      哪里都是你
    </n-tag>
  </n-space>
</template>
```

### 可关闭

```vue
<script lang="ts" setup>
import { useMessage } from 'naive-ui'

const message = useMessage()
function handleClose() {
  message.info('tag close')
}
function handleClick() {
  message.info('tag click')
}
</script>

<template>
  <n-space>
    <n-tag closable @close="handleClose">
      爱在西元前
    </n-tag>
    <n-tag type="success" closable @close="handleClose">
      不该
    </n-tag>
    <n-tag type="warning" closable @close="handleClose">
      超人不会飞
    </n-tag>
    <n-tag type="error" closable @close="handleClose">
      手写的从前
    </n-tag>
    <n-tag type="info" closable @click="handleClick" @close="handleClose">
      哪里都是你
    </n-tag>
  </n-space>
</template>
```

### 禁用

```vue
<script lang="ts" setup>
import { useMessage } from 'naive-ui'
import { ref } from 'vue'

const message = useMessage()
const disabled = ref(true)
function handleClose() {
  message.info('tag close')
}
</script>

<template>
  <n-space align="center" item-style="display: flex;">
    <n-tag closable :disabled="disabled" @close="handleClose">
      爱在西元前
    </n-tag>
    <n-tag type="success" closable :disabled="disabled" @close="handleClose">
      不该
    </n-tag>
    <n-tag type="warning" closable :disabled="disabled" @close="handleClose">
      超人不会飞
    </n-tag>
    <n-tag type="error" closable :disabled="disabled" @close="handleClose">
      手写的从前
    </n-tag>
    <n-tag type="info" closable :disabled="disabled" @close="handleClose">
      哪里都是你
    </n-tag>
    <n-switch v-model:value="disabled" />
  </n-space>
</template>
```

### 尺寸

```vue
<script lang="ts" setup>
import { useMessage } from 'naive-ui'

const message = useMessage()
function handleClose() {
  message.info('tag close')
}
</script>

<template>
  <n-space>
    <n-tag closable size="tiny" @close="handleClose">
      爱在西元前
    </n-tag>
    <n-tag type="success" closable size="small" @close="handleClose">
      不该
    </n-tag>
    <n-tag type="warning" closable @close="handleClose">
      超人不会飞
    </n-tag>
    <n-tag type="error" closable size="large" @close="handleClose">
      手写的从前
    </n-tag>
  </n-space>
</template>
```

### 可选择

它可以变成可选择的。

```vue
<script lang="ts" setup>
import { ref } from 'vue'

const checked = ref(false)
</script>

<template>
  <n-space>
    <n-tag v-model:checked="checked" checkable disabled>
      爱在西元前
    </n-tag>
    <n-tag v-model:checked="checked" checkable>
      不该
    </n-tag>
    <n-tag v-model:checked="checked" checkable>
      超人不会飞
    </n-tag>
    <n-tag v-model:checked="checked" checkable>
      手写的从前
    </n-tag>
    <n-tag v-model:checked="checked" checkable>
      哪里都是你
    </n-tag>
  </n-space>
</template>
```

### 形状

圆的 Tag 长得像个胶囊。

```vue
<script lang="ts" setup>
import { useMessage } from 'naive-ui'

const message = useMessage()
function handleClose() {
  message.info('tag close')
}
</script>

<template>
  <n-space>
    <n-tag type="success" size="small" round closable @close="handleClose">
      不该
    </n-tag>
    <n-tag type="error" closable round @close="handleClose">
      手写的从前
    </n-tag>
    <n-tag type="error" closable size="large" round @close="handleClose">
      手写的从前
    </n-tag>
  </n-space>
</template>
```

### 颜色

使用一个颜色对象定制标签的颜色。

```vue
<template>
  <n-tag :color="{ color: '#BBB', textColor: '#555', borderColor: '#555' }">
    告别夜晚 等待天亮
  </n-tag>
</template>
```

### 头像

在标签中使用头像。

```vue
<template>
  <n-space>
    <n-tag>
      Anyway.FM
      <template #avatar>
        <n-avatar
          src="https://cdnimg103.lizhi.fm/user/2017/02/04/2583325032200238082_160x160.jpg"
        />
      </template>
    </n-tag>
    <n-tag round :bordered="false">
      Anyway.FM
      <template #avatar>
        <n-avatar
          src="https://cdnimg103.lizhi.fm/user/2017/02/04/2583325032200238082_160x160.jpg"
        />
      </template>
    </n-tag>
  </n-space>
</template>
```

### 图标

在标签中使用图标。

```vue
<script lang="ts" setup>
import { CheckmarkCircle } from '@vicons/ionicons5'
</script>

<template>
  <n-space>
    <n-tag type="success">
      Checked
      <template #icon>
        <n-icon :component="CheckmarkCircle" />
      </template>
    </n-tag>
    <n-tag round :bordered="false" type="success">
      Checked
      <template #icon>
        <n-icon :component="CheckmarkCircle" />
      </template>
    </n-tag>
  </n-space>
</template>
```

## API

### Tag Props

| 名称 | 类型 | 默认值 | 说明 | 版本 |
| --- | --- | --- | --- | --- |
| bordered | `boolean` | `true` | 是否有边框 |  |
| checkable | `boolean` | `false` | 是否可以选择，使用后 type 将不生效 |  |
| checked | `boolean` | `false` | 是否被选中，配合 checkable 一起使用 |  |
| closable | `boolean` | `false` | 是否可关闭 |  |
| color | `{ color?: string, borderColor?: string, textColor?: string }` | `undefined` | 标签颜色，设置该项后 `type` 无效 |  |
| disabled | `boolean` | `false` | 是否禁用 |  |
| round | `boolean` | `false` | 是否圆角 |  |
| size | `'tiny' \| 'small' \| 'medium' \| 'large'` | `'medium'` | 尺寸 |  |
| strong | `boolean` | `false` | 文字是否加粗 | 2.30.0 |
| trigger-click-on-close | `boolean` | `false` | 关闭时是否触发点击事件 | 2.32.2 |
| type | `'default' \| 'primary' \| 'info' \| 'success' \| 'warning' \| 'error'` | `'default'` | 类型 |
| on-close | `(e: MouseEvent) => void` | `undefined` | 点击关闭时的回调 |
| on-update:checked | `(value: boolean) => void` | `undefined` | 选择状态更改时的回调 |

### Tag Slots

| 名称    | 参数 | 说明         | 版本   |
| ------- | ---- | ------------ | ------ |
| avatar  | `()` | 标签中的头像 |        |
| default | `()` | 标签内容     |        |
| icon    | `()` | 标签中的图标 | 2.30.0 |

---

<!-- Source: https://www.naiveui.com/zh-CN/components/typography.md -->

