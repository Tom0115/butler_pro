# 弹出信息 Popover

Popover 在内容周围弹出一些隐藏的信息。Popover 里面没什么内置样式，在里面填什么主要靠你了。

如果你只想展示一些基本的文本内容，使用 [Tooltip](https://www.naiveui.com/zh-CN/components/tooltip.md)。

## 演示

### 基础用法

```vue
<template>
  <n-popover trigger="hover">
    <template #trigger>
      <n-button>悬浮</n-button>
    </template>
    <span>或许不想知道你的花园长得咋样</span>
  </n-popover>
</template>
```

### 触发方式

```vue
<script lang="ts" setup>
import { ref } from 'vue'

const showPopover = ref(false)
</script>

<template>
  <n-space>
    <n-popover trigger="hover">
      <template #trigger>
        <n-button>悬浮</n-button>
      </template>
      <span>I wish they all could be California girls</span>
    </n-popover>
    <n-popover trigger="hover" :keep-alive-on-hover="false">
      <template #trigger>
        <n-button>悬浮（忽略主体）</n-button>
      </template>
      <span>I wish they all could be California girls</span>
    </n-popover>
    <n-popover trigger="click">
      <template #trigger>
        <n-button>点击</n-button>
      </template>
      <span>I wish they all could be California girls</span>
    </n-popover>
    <n-popover trigger="focus">
      <template #trigger>
        <n-button>聚焦</n-button>
      </template>
      <span>I wish they all could be California girls</span>
    </n-popover>
    <n-popover trigger="manual" :show="showPopover">
      <template #trigger>
        <n-button @click="showPopover = !showPopover">
          手动
        </n-button>
      </template>
      <span>I wish they all could be California girls</span>
    </n-popover>
  </n-space>
</template>
```

### 延迟

```vue
<template>
  <n-popover trigger="hover" :delay="500" :duration="500">
    <template #trigger>
      <n-button>延迟 500ms, 持续 500ms</n-button>
    </template>
    <span>
      Lately did you ever feel the pain In the morning rain as it soaks it to
      the bone
    </span>
  </n-popover>
</template>
```

### 不要箭头

```vue
<template>
  <n-popover trigger="hover" :show-arrow="false">
    <template #trigger>
      <n-button>悬浮</n-button>
    </template>
    <span>没有箭头就是矩形了</span>
  </n-popover>
</template>
```

### 事件

```vue
<script lang="ts">
import { useMessage } from 'naive-ui'
import { defineComponent, ref } from 'vue'

export default defineComponent({
  setup() {
    const message = useMessage()
    return {
      showPopover: ref(false),
      handleUpdateShow(show: boolean) {
        message.success(show ? 'show' : 'hide')
      }
    }
  }
})
</script>

<template>
  <n-space>
    <n-popover
      placement="bottom"
      trigger="hover"
      @update:show="handleUpdateShow"
    >
      <template #trigger>
        <n-button>悬浮</n-button>
      </template>
      <span>我希望她们都是加州女孩</span>
    </n-popover>
    <n-popover
      placement="bottom"
      trigger="click"
      @update:show="handleUpdateShow"
    >
      <template #trigger>
        <n-button>点击</n-button>
      </template>
      <span>我希望她们都是加州女孩</span>
    </n-popover>
    <n-popover
      :show="showPopover"
      placement="bottom"
      trigger="manual"
      @update:show="handleUpdateShow"
    >
      <template #trigger>
        <n-button @click="showPopover = !showPopover">
          点击
        </n-button>
      </template>
      <span>我希望她们都是加州女孩</span>
    </n-popover>
  </n-space>
</template>
```

### 位置

```vue
<script lang="ts" setup>
import { ref } from 'vue'

const overlap = ref(false)
</script>

<template>
  <n-switch v-model:value="overlap" /> 覆盖触发元素
  <n-divider />
  <div class="popover-grid">
    <n-popover :overlap="overlap" placement="top-start" trigger="click">
      <template #trigger>
        <n-button size="small" style="grid-area: 1 / 1 / 2 / 2">
          Top Start
        </n-button>
      </template>
      <div class="large-text">
        啊！
      </div>
    </n-popover>
    <n-popover :overlap="overlap" placement="top" trigger="click">
      <template #trigger>
        <n-button size="small" style="grid-area: 1 / 2 / 2 / 3">
          Top
        </n-button>
      </template>
      <div class="large-text">
        啊！
      </div>
    </n-popover>
    <n-popover :overlap="overlap" placement="top-end" trigger="click">
      <template #trigger>
        <n-button size="small" style="grid-area: 1 / 3 / 2 / 4">
          Top End
        </n-button>
      </template>
      <div class="large-text">
        啊！
      </div>
    </n-popover>
    <n-popover :overlap="overlap" placement="left-start" trigger="click">
      <template #trigger>
        <n-button size="small" style="grid-area: 2 / 1 / 3 / 2">
          Left Start
        </n-button>
      </template>
      <div class="large-text">
        啊！
      </div>
    </n-popover>
    <n-popover :overlap="overlap" placement="left" trigger="click">
      <template #trigger>
        <n-button size="small" style="grid-area: 3 / 1 / 4 / 2">
          Left
        </n-button>
      </template>
      <div class="large-text">
        啊！
      </div>
    </n-popover>
    <n-popover :overlap="overlap" placement="left-end" trigger="click">
      <template #trigger>
        <n-button size="small" style="grid-area: 4 / 1 / 5 / 2">
          Left End
        </n-button>
      </template>
      <div class="large-text">
        啊！
      </div>
    </n-popover>
    <n-popover :overlap="overlap" placement="right-start" trigger="click">
      <template #trigger>
        <n-button size="small" style="grid-area: 2 / 3 / 3 / 4">
          Right Start
        </n-button>
      </template>
      <div class="large-text">
        啊！
      </div>
    </n-popover>
    <n-popover :overlap="overlap" placement="right" trigger="click">
      <template #trigger>
        <n-button size="small" style="grid-area: 3 / 3 / 4 / 4">
          Right
        </n-button>
      </template>
      <div class="large-text">
        啊！
      </div>
    </n-popover>
    <n-popover :overlap="overlap" placement="right-end" trigger="click">
      <template #trigger>
        <n-button size="small" style="grid-area: 4 / 3 / 5 / 4">
          Right End
        </n-button>
      </template>
      <div class="large-text">
        啊！
      </div>
    </n-popover>
    <n-popover :overlap="overlap" placement="bottom-start" trigger="click">
      <template #trigger>
        <n-button size="small" style="grid-area: 5 / 1 / 6 / 2">
          Bottom Start
        </n-button>
      </template>
      <div class="large-text">
        啊！
      </div>
    </n-popover>
    <n-popover :overlap="overlap" placement="bottom" trigger="click">
      <template #trigger>
        <n-button size="small" style="grid-area: 5 / 2 / 6 / 3">
          Bottom
        </n-button>
      </template>
      <div class="large-text">
        啊！
      </div>
    </n-popover>
    <n-popover :overlap="overlap" placement="bottom-end" trigger="click">
      <template #trigger>
        <n-button size="small" style="grid-area: 5 / 3 / 6 / 4">
          Bottom End
        </n-button>
      </template>
      <div class="large-text">
        啊！
      </div>
    </n-popover>
  </div>
</template>

<style>
.popover-grid {
  display: grid;
  grid-template-columns: auto auto auto auto auto;
  grid-gap: 12px;
  justify-content: center;
  align-items: center;
}

.large-text {
  font-size: 48px;
}
</style>
```

### 不用基础样式

```vue
<template>
  <n-popover trigger="hover" raw :show-arrow="false">
    <template #trigger>
      <n-button style="margin: 0">
        悬浮
      </n-button>
    </template>
    <div
      style="
        width: 100px;
        height: 100px;
        background-color: red;
        transform-origin: inherit;
      "
    >
      Who kicks a hole in the sky so the heaven cry over me.
    </div>
  </n-popover>
</template>
```

### 样式

可以用 `style` 来设置 popover 的样式；你可以使用 `scrollable` 让 popover 内容可以滚动；在 `:scrollable="true"` 的情况下，你可以用 `content-style` 设定 popover 内容的样式。

```vue
<template>
  <n-space>
    <n-popover style="width: 500px" trigger="click">
      <template #trigger>
        <n-button>宽度 500px</n-button>
      </template>
      长得像根条一样
    </n-popover>
    <n-popover style="max-width: 100px" trigger="click">
      <template #trigger>
        <n-button> 最大宽度 100px </n-button>
      </template>
      内容长度不确定的时候，设置最大宽度可能更好看
    </n-popover>
    <n-popover style="max-height: 240px" trigger="click" scrollable>
      <template #trigger>
        <n-button>最大高度 240px</n-button>
      </template>
      演员失业 电缆失窃<br>
      共享富裕 共享恐惧<br>
      东方睡衣 涌上街头<br>
      街头嘈杂 公共聋哑<br>
      紧急换电缆 循环追捕令<br>
      紧急换电缆 循环追捕令<br>
      我有迷魂 额头滚烫<br>
      我有迷魂 人间明暗<br>
      鸟兽暗语 危险消息<br>
      自然友谊 自然躲避<br>
      西郊有密林 助君出重围<br>
      西郊有密林 助君出重围
    </n-popover>
    <n-popover
      style="max-height: 240px"
      content-style="padding: 0;"
      trigger="click"
      scrollable
    >
      <template #trigger>
        <n-button>可滚动 & 无 padding</n-button>
      </template>
      演员失业 电缆失窃<br>
      共享富裕 共享恐惧<br>
      东方睡衣 涌上街头<br>
      街头嘈杂 公共聋哑<br>
      紧急换电缆 循环追捕令<br>
      紧急换电缆 循环追捕令<br>
      我有迷魂 额头滚烫<br>
      我有迷魂 人间明暗<br>
      鸟兽暗语 危险消息<br>
      自然友谊 自然躲避<br>
      西郊有密林 助君出重围<br>
      西郊有密林 助君出重围
    </n-popover>
    <n-popover
      trigger="click"
      content-style="padding: 0;"
      header-style="padding: 0;"
    >
      <template #trigger>
        <n-button>有 header & 无 padding</n-button>
      </template>
      <template #header>
        <n-text strong depth="1">
          下面就是分割线
        </n-text>
      </template>
      上面就是分割线
    </n-popover>
    <n-popover style="padding: 0" trigger="click">
      <template #trigger>
        <n-button>没有 padding</n-button>
      </template>
      你可以随便放点什么
    </n-popover>
  </n-space>
</template>
```

### 使用触发元素的宽度

设定 `width="trigger"` 使 popover 的宽度等于触发元素。

```vue
<template>
  <n-popover width="trigger">
    <template #trigger>
      <n-button>I would like to leave this city</n-button>
    </template>
    This old town don't smell too pretty and I can feel the warning signs
    running around my mind
  </n-popover>
</template>
```

### 手动定位

注意：手动定位时，`trigger` 属性必须为 `'manual'`

```vue
<script lang="ts" setup>
import { ref } from 'vue'

const x = ref(0)
const y = ref(0)
const showPopover = ref(false)

function handleClick(e: MouseEvent) {
  if (showPopover.value) {
    showPopover.value = false
  }
  else {
    showPopover.value = true
    x.value = e.clientX
    y.value = e.clientY
  }
}
</script>

<template>
  <div
    style="width: 200px; height: 200px; background-color: rgba(0, 128, 0, 0.5)"
    @click="handleClick"
  />
  <n-popover :show="showPopover" :x="x" :y="y" trigger="manual">
    厉害！
  </n-popover>
</template>
```

### 插槽

使用 `header` 与 `footer` 插槽来自定义标题或底部内容。

```vue
<template>
  <n-popover trigger="click">
    <template #trigger>
      <n-button>提供这个接口是因为分割线不好写</n-button>
    </template>
    <template #header>
      <n-text strong depth="1">
        下面就是分割线
      </n-text>
    </template>
    内容
    <template #footer>
      上面就是分割线
    </template>
  </n-popover>
</template>
```

## API

### Popover Props

| 名称 | 类型 | 默认值 | 说明 | 版本 |
| --- | --- | --- | --- | --- |
| animated | `boolean` | `true` | 弹出弹窗时使用动画 |  |
| arrow-class | `string` | `undefined` | popover 的箭头类名 | 2.36.0 |
| arrow-style | `Object` | `undefined` | popover 的箭头样式 |  |
| arrow-wrapper-class | `string` | `undefined` | popover 的容器类名 | 2.36.0 |
| arrow-wrapper-style | `Object` | `undefined` | popover 的容器样式 | 2.36.0 |
| arrow-point-to-center | `boolean` | `false` | 箭头是否指向触发元素中心 | 2.26.0 |
| content-class | `string` | `undefined` | popover 内容的类名 | 2.36.0 |
| content-style | `string \| Object` | `undefined` | popover 内容的样式 | 2.28.3 |
| delay | `number` | `100` | 悬浮触发弹出信息的延迟 |  |
| disabled | `boolean` | `false` | 是否不能激活弹出信息 |  |
| display-directive | `'if' \| 'show'` | `'if'` | 条件渲染使用的指令，`if` 会让内容被使用 `v-if` 渲染，`show` 会让内容被使用 `v-show` 渲染 |  |
| duration | `number` | `100` | 悬浮关闭弹出信息的延迟 |  |
| flip | `boolean` | `true` | 是否在当前放置方式不能提供足够空间的时候调整弹出信息的位置 |  |
| footer-class | `string` | `undefined` | popover footer 的类名 | 2.36.0 |
| footer-style | `string \| Object` | `undefined` | popover footer 的样式 | 2.31.0 |
| header-class | `string` | `undefined` | popover header 的类名 | 2.36.0 |
| header-style | `string \| Object` | `undefined` | popover header 的样式 | 2.28.3 |
| keep-alive-on-hover | `boolean` | `true` | 是否在 trigger 为 hover 的时候，悬浮在 popover 时保持 popover 显示 | 2.25.0 |
| overlap | `boolean` | `false` | 覆盖触发元素 |  |
| placement | `'top-start' \| 'top' \| 'top-end' \| 'right-start' \| 'right' \| 'right-end' \| 'bottom-start' \| 'bottom' \| 'bottom-end' \| 'left-start' \| 'left' \| 'left-end' \| ` | `'top'` | popover 的弹出位置 |  |
| raw | `boolean` | `false` | 是否不添加默认样式 |  |
| scrollable | `boolean` | `false` | popover 内容是否可滚动 | 2.28.3 |
| show-arrow | `boolean` | `true` | 是否显示箭头 |  |
| show | `boolean` | `undefined` | 是否展示 popover |  |
| to | `string \| HTMLElement \| false` | `'body'` | 弹出内容的目标容器位置，`false` 会待在原地 |  |
| trigger | `'hover' \| 'click' \| 'focus' \| 'manual'` | `'hover'` | popover 的触发方式 |  |
| width | `number \| 'trigger'` | `undefined` | `'trigger'` 表示 popover 的宽度会和它的触发元素一致 |  |
| x | `number` | `undefined` | 手动控制位置时弹出内容的 CSS `left` 的像素值（x，y 都设置才能生效） |  |
| y | `number` | `undefined` | 手动控制位置时弹出内容的 CSS `top` 的像素值（x，y 都设置才能生效） |  |
| z-index | `number` | `undefined` | Popover 的 z-index |  |
| on-clickoutside | `(e: MouseEvent) => void` | `undefined` | clickoutside 时触发的回调函数 |  |
| on-update:show | `(value: boolean) => void` | `undefined` | 显示状态改变的回调函数 |  |

### Popover Slots

| 名称    | 参数 | 说明                     | 版本   |
| ------- | ---- | ------------------------ | ------ |
| trigger | `()` | 触发弹出信息的组件或元素 |        |
| footer  | `()` | 弹出的 footer 内容       | 2.31.0 |
| header  | `()` | 弹出的 header 内容       |        |
| default | `()` | 弹出的内容               |        |

### Popover Methods

| 名称         | 参数              | 说明                             |
| ------------ | ----------------- | -------------------------------- |
| setShow      | `(show: boolean)` | 非受控模式下控制是否显示 popover |
| syncPosition | `()`              | 同步 popover 位置                |

---

<!-- Source: https://www.naiveui.com/zh-CN/components/popselect.md -->

