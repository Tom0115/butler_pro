# 虚拟列表 Virtual List

当谈到虚拟列表时，能让你感觉列表像是无限长的，但实际上它只是在偷偷隐藏那些不可见的元素。

就像是个懒惰的程序员拿着一个空白纸条说：“你看不见我，我也不会加载自己！”

自 `2.36.0` 开始提供。

## 演示

### 基础尺寸

```vue
<script lang="ts" setup>
const avatars = [
  'https://07akioni.oss-cn-beijing.aliyuncs.com/07akioni.jpeg',
  'https://avatars.githubusercontent.com/u/20943608?s=60&v=4',
  'https://avatars.githubusercontent.com/u/46394163?s=60&v=4',
  'https://avatars.githubusercontent.com/u/39197136?s=60&v=4',
  'https://avatars.githubusercontent.com/u/19239641?s=60&v=4'
]

const items = Array.from({ length: 10000 }, (_, i) => ({
  key: `${i}`,
  value: i,
  avatar: avatars[i % avatars.length]
}))
</script>

<template>
  <n-virtual-list style="max-height: 240px" :item-size="42" :items="items">
    <template #default="{ item }">
      <div :key="item.key" class="item" style="height: 42px">
        <img class="avatar" :src="item.avatar" alt="">
        <span> {{ item.value }}</span>
      </div>
    </template>
  </n-virtual-list>
</template>

<style>
.item {
  display: flex;
  align-items: center;
}
.avatar {
  width: 28px;
  border-radius: 50%;
  margin-right: 10px;
}
</style>
```

### 动态尺寸

设定 `item-resizable` 它可以渲染未知大小的项目。

```vue
<script lang="ts" setup>
const avatars = [
  'https://07akioni.oss-cn-beijing.aliyuncs.com/07akioni.jpeg',
  'https://avatars.githubusercontent.com/u/20943608?s=60&v=4',
  'https://avatars.githubusercontent.com/u/46394163?s=60&v=4',
  'https://avatars.githubusercontent.com/u/39197136?s=60&v=4',
  'https://avatars.githubusercontent.com/u/19239641?s=60&v=4'
]

const messages = [
  '生活就像一场盛大的魔术表演，我们时而扮演着魔术师，时而又成了被戏弄的观众，最后发现，最大的魔术其实是时间，它把我们的青春和钱包都变得不见了',
  '复杂度不会消失，只会转移，当你听到一些人对于精致的概念模型侃侃而谈，请保持清醒',
  '当谈到虚拟列表时，能让你感觉列表像是无限长的，但实际上它只是在偷偷隐藏那些不可见的元素，就像是个懒惰的程序员拿着一个空白纸条说："你看不见我，我也不会加载自己！"',
  '问题有时候本身就是答案，追寻的过程就是一种答案，语言具有破坏的能力，一旦一个东西说出口它就破坏了，我说要沉默，但我一说口沉默就没了，我说要享受当下，一说享受当下，当下就溜走了',
  '弗洛伊德阅读梦，发现一条直达潜意识的秘密通道。海明威阅读海，发现生命是一条要花一辈子才会上钩的鱼。凡高阅读麦田，发现艺术躲在太阳的背后乘凉。罗丹阅读人体，发现哥伦布没有发现的美丽海岸线。加缪阅读卡夫卡，发现真理已经被讲完一半'
]

const items = Array.from({ length: 10000 }, (_, i) => ({
  key: `${i}`,
  value: i,
  avatar: avatars[i % avatars.length],
  message: messages[Math.floor(Math.random() * messages.length)]
}))
</script>

<template>
  <n-virtual-list
    style="max-height: 240px"
    :item-size="42"
    :items="items"
    item-resizable
  >
    <template #default="{ item, index }">
      <div :key="item.key" class="item">
        <img class="avatar" :src="item.avatar" alt="">
        <span> {{ index }} - {{ item.message }}</span>
      </div>
    </template>
  </n-virtual-list>
</template>

<style>
.item {
  display: flex;
  align-items: flex-start;
}
.avatar {
  width: 28px;
  height: 28px;
  border-radius: 50%;
  margin-right: 10px;
}
</style>
```

### 滚动

```vue
<script lang="ts" setup>
import type { VirtualListInst } from 'naive-ui'
import { ref } from 'vue'

const virtualListInst = ref<VirtualListInst>()

const avatars = [
  'https://07akioni.oss-cn-beijing.aliyuncs.com/07akioni.jpeg',
  'https://avatars.githubusercontent.com/u/20943608?s=60&v=4',
  'https://avatars.githubusercontent.com/u/46394163?s=60&v=4',
  'https://avatars.githubusercontent.com/u/39197136?s=60&v=4',
  'https://avatars.githubusercontent.com/u/19239641?s=60&v=4'
]

const items = Array.from({ length: 10000 }, (_, i) => ({
  key: `${i}`,
  value: i,
  avatar: avatars[i % avatars.length]
}))

function handleScrollToKey() {
  virtualListInst.value?.scrollTo({ key: '88' })
}

function handleScrollToPosition() {
  virtualListInst.value?.scrollTo({ position: 'bottom' })
}

function handleScrollToIndex() {
  virtualListInst.value?.scrollTo({ index: 200 })
}

function handleScrollToDistance() {
  virtualListInst.value?.scrollTo({ top: 100 })
}
</script>

<template>
  <n-space vertical>
    <n-space>
      <n-button @click="handleScrollToKey">
        滚动
      </n-button>
      <n-button @click="handleScrollToPosition">
        滚动到指定位置
      </n-button>
      <n-button @click="handleScrollToIndex">
        滚动到指定 Index
      </n-button>
      <n-button @click="handleScrollToDistance">
        滚动到指定距离
      </n-button>
    </n-space>
    <n-virtual-list
      ref="virtualListInst"
      style="max-height: 240px"
      :item-size="42"
      :items="items"
    >
      <template #default="{ item, index }">
        <div :key="item.key" class="item" style="height: 42px">
          <img class="avatar" :src="item.avatar" alt="">
          <span> {{ index }}</span>
        </div>
      </template>
    </n-virtual-list>
  </n-space>
</template>

<style>
.item {
  display: flex;
}
.avatar {
  width: 28px;
  height: 28px;
  border-radius: 50%;
  margin-right: 10px;
}
</style>
```

### 保持状态

```vue
<script lang="ts" setup>
import { ref } from 'vue'

const showVirtualList = ref(true)

const avatars = [
  'https://07akioni.oss-cn-beijing.aliyuncs.com/07akioni.jpeg',
  'https://avatars.githubusercontent.com/u/20943608?s=60&v=4',
  'https://avatars.githubusercontent.com/u/46394163?s=60&v=4',
  'https://avatars.githubusercontent.com/u/39197136?s=60&v=4',
  'https://avatars.githubusercontent.com/u/19239641?s=60&v=4'
]

const items = Array.from({ length: 10000 }, (_, i) => ({
  key: `${i}`,
  value: i,
  avatar: avatars[i % avatars.length]
}))
</script>

<template>
  <n-space vertical>
    <n-button @click="showVirtualList = !showVirtualList">
      切换可见性
    </n-button>
    <keep-alive>
      <n-virtual-list
        v-if="showVirtualList"
        style="max-height: 240px"
        :item-size="42"
        :items="items"
      >
        <template #default="{ item, index }">
          <div :key="item.key" class="item" style="height: 42px">
            <img class="avatar" :src="item.avatar" alt="">
            <span> {{ index }}</span>
          </div>
        </template>
      </n-virtual-list>
    </keep-alive>
  </n-space>
</template>

<style>
.item {
  display: flex;
}
.avatar {
  width: 28px;
  height: 28px;
  border-radius: 50%;
  margin-right: 10px;
}
</style>
```

## API

### Virtual List Props

| 名称 | 类型 | 默认值 | 说明 | 版本 |
| --- | --- | --- | --- | --- |
| default-scroll-key | `string \| number` | `undefined` | 默认滚动的 Key | 2.36.0 |
| default-scroll-index | `number` | `undefined` | 默认滚动的 Index | 2.36.0 |
| ignore-item-resize | `boolean` | `false` | 忽略内容尺寸变化，可以让运行快一些（尽管应该很难感受到） | 2.36.0 |
| items | `Array<object>` | `[]` | 需要展示的数据 | 2.36.0 |
| item-resizable | `boolean` | `false` | 是否启用动态尺寸，你不必关心项目大小，它会自动计算 | 2.36.0 |
| item-size | `number` | required | 以像素为单位显示项目的最小高度，用于计算滚动大小和位置 | 2.36.0 |
| items-style | `string \| CSSProperties` | `undefined` | 全部内容的容器样式 | 2.36.0 |
| key-field | `string` | `'key'` | 选项 key 的字段名 | 2.36.0 |
| padding-top | `string \| number` | `undefined` | 距离上部的距离 | 2.36.0 |
| padding-bottom | `string \| number` | `undefined` | 距离底部的距离 | 2.36.0 |
| scrollbar-props | `ScrollbarProps` | `undefined` | 属性参考 [Scrollbar props](https://www.naiveui.com/zh-CN/components/scrollbar.md#Scrollbar-Props) | 2.36.0 |
| visible-items-tag | `string` | `'div'` | 全部内容的容器标签 | 2.36.0 |
| visible-items-props | `object` | `undefined` | 全部内容的容器属性 | 2.36.0 |
| on-scroll | `(event: Event) => void` | `undefined` | 滚动的回调函数 | 2.36.0 |
| on-wheel | `(event: WheelEvent) => void` | `undefined` | 滚轮事件的回调函数 | 2.36.0 |
| on-resize | `(event: ResizeObserverEntry) => void` | `undefined` | 元素大小调整的回调函数 | 2.36.0 |

### Virtual List Methods

| 名称     | 参数       | 说明           | 版本   |
| -------- | ---------- | -------------- | ------ |
| scrollTo | `ScrollTo` | 滚动到某个位置 | 2.36.0 |

#### ScrollTo Type

```ts
interface ScrollTo {
  (x: number, y: number): void
  (options: {
    left?: number
    top?: number
    behavior?: ScrollBehavior
    debounce?: boolean
  }): void
  (options: {
    index: number
    behavior?: ScrollBehavior
    debounce?: boolean
  }): void
  (options: {
    key: string | number
    behavior?: ScrollBehavior
    debounce?: boolean
  }): void
  (options: {
    position: 'top' | 'bottom'
    behavior?: ScrollBehavior
    debounce?: boolean
  }): void
}
```

---

<!-- Source: https://www.naiveui.com/zh-CN/components/config-provider.md -->

