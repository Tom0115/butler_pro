# 分页 Pagination

长数据之友。

## 演示

### 基础用法

```vue
<script lang="ts" setup>
import { ref } from 'vue'

const page = ref(2)
</script>

<template>
  <n-pagination v-model:page="page" :page-count="100" />
</template>
```

### 简单分页

```vue
<script lang="ts" setup>
import { ref } from 'vue'

const page = ref(2)
</script>

<template>
  <n-pagination v-model:page="page" :page-count="100" simple />
</template>
```

### 页面槽位

分页有一个属性 `page-slot`，试一下你就能理解它在做什么了。这个概念主要是为了解决由于分页长度变化导致的误点击问题。

```vue
<script lang="ts" setup>
import { ref } from 'vue'

const page = ref(2)
</script>

<template>
  <n-space vertical>
    <n-pagination v-model:page="page" :page-count="100" />
    <n-pagination v-model:page="page" :page-count="100" :page-slot="8" />
    <n-pagination v-model:page="page" :page-count="100" :page-slot="7" />
  </n-space>
</template>
```

### 快速跳跃

自定义跳至的内容（按 `Enter` 进行快速跳跃）。

```vue
<script lang="ts" setup>
import { ref } from 'vue'

const page = ref(2)
</script>

<template>
  <n-space vertical>
    <n-pagination v-model:page="page" :page-count="100" show-quick-jumper>
      <template #goto>
        请回答
      </template>
    </n-pagination>
    <n-pagination v-model:page="page" :page-count="100" show-quick-jumper>
      <template #goto>
        请回答
      </template>
    </n-pagination>
  </n-space>
</template>
```

### 尺寸

```vue
<script lang="ts" setup>
import { ref } from 'vue'

const page = ref(2)
</script>

<template>
  <n-space vertical>
    <n-pagination
      v-model:page="page"
      :page-count="100"
      size="small"
      show-quick-jumper
      show-size-picker
    />
    <n-pagination
      v-model:page="page"
      :page-count="100"
      size="medium"
      show-quick-jumper
      show-size-picker
    />
    <n-pagination
      v-model:page="page"
      :page-count="100"
      size="large"
      show-quick-jumper
      show-size-picker
    />
  </n-space>
</template>
```

### 每页条数

```vue
<script lang="ts" setup>
import { ref } from 'vue'

const page = ref(2)
const pageSize = ref(20)
</script>

<template>
  <n-pagination
    v-model:page="page"
    v-model:page-size="pageSize"
    :page-count="100"
    show-size-picker
    :page-sizes="[10, 20, 30, 40]"
  />
</template>
```

### 禁用

```vue
<script lang="ts" setup>
import { ref } from 'vue'

const page = ref(2)
const pageSize = ref(20)
const disabled = ref(true)
</script>

<template>
  <n-space vertical>
    <n-pagination
      v-model:page="page"
      v-model:page-size="pageSize"
      :page-count="100"
      show-size-picker
      :page-sizes="[10, 20, 30, 40]"
      show-quick-jumper
      :disabled="disabled"
    />
    <n-switch v-model:value="disabled" />
  </n-space>
</template>
```

### 使用元素个数控制分页

有的时候你不想传递 `page-count`，这个时候你可以设定 `item-count` 和 `page-size`。

```vue
<template>
  <n-pagination
    :item-count="201"
    :page-sizes="[10, 20, 30, 40]"
    show-size-picker
  />
</template>
```

### 自定义上一步和下一步

```vue
<template>
  <n-pagination :page-count="101">
    <template #prev>
      往回走
    </template>
    <template #next>
      继续走
    </template>
  </n-pagination>
</template>
```

### 前后缀

你可能想在前后都加点啥。

```vue
<template>
  <n-pagination :item-count="101">
    <template #prefix="{ itemCount, startIndex }">
      从第 {{ startIndex }} 项开始, 共 {{ itemCount }} 项
    </template>
    <template #suffix="{ endIndex }">
      从第 {{ endIndex }} 项结束
    </template>
  </n-pagination>
</template>
```

### 自定义 PageSizes 选项

```vue
<script lang="ts" setup>
import { ref } from 'vue'

const pageSizes = [
  {
    label: '10 每页',
    value: 10
  },
  {
    label: '20 每页',
    value: 20
  },
  {
    label: '30 每页',
    value: 30
  },
  {
    label: '40 每页',
    value: 40
  }
]

const page = ref(2)
const pageSize = ref(20)
</script>

<template>
  <n-pagination
    v-model:page="page"
    v-model:page-size="pageSize"
    :page-count="100"
    show-size-picker
    :page-sizes="pageSizes"
  />
</template>
```

### 展示顺序

你可以通过 `display-order` 来调整展示顺序。

```vue
<template>
  <n-pagination
    :display-order="['quick-jumper', 'pages', 'size-picker']"
    :page-count="100"
    show-quick-jumper
    show-size-picker
  />
</template>
```

## API

### Pagination Props

| 名称 | 类型 | 默认值 | 说明 | 版本 |
| --- | --- | --- | --- | --- |
| default-page | `number` | `1` | 非受控模式下的当前页 |  |
| default-page-size | `number` | `10` | 非受控模式下的分页大小 |  |
| disabled | `boolean` | `false` | 是否禁用 |  |
| display-order | `Array<'pages' \| 'size-picker' \| 'quick-jumper'>` | `['pages', 'size-picker', 'quick-jumper']` | 不同部分的展示顺序 | 2.32.2 |
| goto | `() => VNodeChild` | `undefined` | 渲染快速跳转的文本内容 | 2.34.3 |
| item-count | `number` | `undefined` | 总条数 |  |
| next | `(info: PaginationInfo) => VNodeChild` | `undefined` | 下一页 |  |
| prev | `(info: PaginationInfo) => VNodeChild` | `undefined` | 上一页 |  |
| label | `PaginationRenderLabel` | `undefined` | 每一项的内容 | 2.24.0 |
| page-count | `number` | `1` | 总页数 |  |
| page-sizes | `Array<number \| PaginationSizeOption>` | `[10]` | 每页条数， 可自定义 |  |
| page-size | `number` | `undefined` | 受控模式下的分页大小 |  |
| page-slot | `number` | `9` | 页码显示的个数 |  |
| page | `number` | `undefined` | 受控模式下的当前页 |  |
| prefix | `(info: PaginationInfo) => VNodeChild` | `undefined` | 分页前缀 |  |
| scrollbar-props | `ScrollbarProps` | `undefined` | 属性参考 [Scrollbar props](https://www.naiveui.com/zh-CN/components/scrollbar.md#Scrollbar-Props) | 2.44.0 |
| select-props | `SelectProps` | `undefined` | 分页大小选择器的属性 | 2.34.3 |
| show-quick-jumper | `boolean` | `false` | 是否显示快速跳转 |  |
| size | `'small' \| 'medium' \| 'large'` | `'medium'` | 分页按钮的大小 | 2.29.0 |
| simple | `boolean` | `false` | 是否显示为简单分页 | 2.32.2 |
| suffix | `(info: PaginationInfo) => VNodeChild` | `undefined` | 分页后缀 |  |
| show-size-picker | `boolean` | `false` | 是否显示每页条数的选择器 |  |
| show-quick-jump-dropdown | `boolean` | `true` | 展示快速跳转的下拉菜单。如果页数过多，可能导致分页的数据创建性能消耗较高，可以通过设为 `false` 来提升性能 | 2.37.0 |
| to | `string \| HTMLElement \| false` | `body` | 弹出菜单的容器节点，`false` 会待在原地 | 2.33.4 |
| on-update:page | `(page: number) => void` | `undefined` | 当前页发生改变时的回调函数 |  |
| on-update:page-size | `(pageSize: number) => void` | `undefined` | 当前分页大小发生改变时的回调函数 |  |

#### PaginationRenderLabel Type

```ts
type PaginationRenderLabel = (
  info:
    | {
      type: 'fast-backward' | 'fast-forward'
      node: VNode
      active: boolean
    }
    | {
      type: 'page'
      node: number
      active: boolean
    }
) => VNodeChild
```

#### PaginationInfo Type

```ts
interface PaginationInfo {
  startIndex: number
  endIndex: number
  page: number
  pageSize: number
  pageCount: number
  itemCount: number | undefined
}
```

### Pagination Slots

| 名称   | 参数                            | 说明               | 版本   |
| ------ | ------------------------------- | ------------------ | ------ |
| goto   | `()`                            | 快速跳转的文本内容 | 2.27.0 |
| label  | 同 `PaginationRenderLabel` 参数 | 每一项的内容       | 2.24.0 |
| next   | `(info: PaginationInfo)`        | 下一页             |        |
| prev   | `(info: PaginationInfo)`        | 上一页             |        |
| prefix | `(info: PaginationInfo)`        | 分页前缀           |        |
| suffix | `(info: PaginationInfo)`        | 分页后缀           |        |

---

<!-- Source: https://www.naiveui.com/zh-CN/components/steps.md -->

