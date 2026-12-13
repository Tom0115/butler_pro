# 对话框 Dialog

执行之前，请确认。

> **使用前提**
>
> 如果你想使用对话框，你需要把调用其方法的组件放在 `n-dialog-provider` 内部并且使用 `useDialog` 去获取 API。

例如：

```html
<!-- App.vue -->
<n-dialog-provider>
  <content />
</n-dialog-provider>
```

```js
import { useDialog } from 'naive-ui'
import { defineComponent } from 'vue'

// content
export default defineComponent({
  setup() {
    const dialog = useDialog()
    return {
      warning() {
        dialog.warning(options)
      }
    }
  }
})
```

## 演示

### 基础用法

注入 `dialog` 来创建一个弹框。

```vue
<script lang="ts" setup>
import { useDialog, useMessage } from 'naive-ui'

const message = useMessage()
const dialog = useDialog()

function handleConfirm() {
  dialog.warning({
    title: '警告',
    content: '你确定？',
    positiveText: '确定',
    negativeText: '不确定',
    draggable: true,
    onPositiveClick: () => {
      message.success('确定')
    },
    onNegativeClick: () => {
      message.error('不确定')
    }
  })
}

function handleSuccess() {
  dialog.success({
    title: '成功',
    content: '厉害',
    positiveText: '哇',
    onPositiveClick: () => {
      message.success('耶！')
    }
  })
}

function handleError() {
  dialog.error({
    title: '错误',
    content: '错了',
    positiveText: '啊',
    onPositiveClick: () => {
      message.success('我就知道')
    }
  })
}
</script>

<template>
  <n-space>
    <n-button @click="handleConfirm">
      警告
    </n-button>
    <n-button @click="handleSuccess">
      成功
    </n-button>
    <n-button @click="handleError">
      错误
    </n-button>
  </n-space>
</template>
```

### 异步

对话框可以异步。

```vue
<script lang="ts" setup>
import { useDialog } from 'naive-ui'

const sleep = () => new Promise(resolve => setTimeout(resolve, 1000))
const countDown = (second: number) => `倒计时 ${second} 秒`

const dialog = useDialog()

function handleClick() {
  const d = dialog.success({
    title: '异步',
    content: '点击，倒计时 3 秒',
    positiveText: '确认',
    onPositiveClick: () => {
      d.loading = true
      return new Promise((resolve) => {
        sleep()
          .then(() => {
            d.content = countDown(2)
            return sleep()
          })
          .then(() => {
            d.content = countDown(1)
            return sleep()
          })
          .then(() => {
            d.content = countDown(0)
          })
          .then(resolve)
      })
    }
  })
}
</script>

<template>
  <n-button @click="handleClick">
    成功
  </n-button>
</template>
```

### 使用组件

有的时候你可能想把它用作一个组件。

```vue
<script lang="ts" setup>
import { useMessage } from 'naive-ui'

const message = useMessage()

function handleNegativeClick() {
  message.warning('取消')
}

function handlePositiveClick() {
  message.success('确认')
}
</script>

<template>
  <n-dialog
    title="确认"
    content="你确定"
    negative-text="不确认"
    positive-text="确认"
    @positive-click="handlePositiveClick"
    @negative-click="handleNegativeClick"
  />
</template>
```

### 点击遮罩

我觉得用户应该聪明到点遮罩没用的时候就去点确认了。

```vue
<script lang="ts" setup>
import { useDialog, useMessage } from 'naive-ui'

const message = useMessage()
const dialog = useDialog()

function handleButtonClick() {
  dialog.success({
    title: '关闭',
    content: '你确定？',
    positiveText: '确定',
    negativeText: '不确定',
    maskClosable: false,
    onMaskClick: () => {
      message.success('不能关闭')
    },
    onEsc: () => {
      message.success('通过 esc 关闭')
    }
  })
}
</script>

<template>
  <n-button @click="handleButtonClick">
    点击遮罩的事件
  </n-button>
</template>
```

### 自定义 Action

有的时候你想自定义 `action` 和 `content`。

```vue
<script lang="ts" setup>
import { useDialog } from 'naive-ui'

const dialog = useDialog()

function handleButtonClick() {
  dialog.warning({
    title: '使用渲染函数',
    content: () => 'Content',
    action: () => 'Action'
  })
}
</script>

<template>
  <n-space>
    <n-button @click="handleButtonClick">
      使用渲染函数
    </n-button>
  </n-space>
</template>
```

### 访问全部 Dialog 实例

你可以使用 `useDialogReactiveList` 去访问当前 `n-dialog-provider` 下的所有对话框。

```vue
<script lang="ts" setup>
import { useDialogReactiveList } from 'naive-ui'

const dialogReactiveList = useDialogReactiveList()
</script>

<template>
  目前页面中共有 {{ dialogReactiveList.length }} 个对话框。
</template>
```

## API

### useDialog API

| 名称 | 类型 | 说明 |
| --- | --- | --- |
| destroyAll | `() => void` | 销毁所有弹出的对话框 |
| create | `(options: DialogOptions) => DialogReactive` | 创建对话框 |
| error | `(options: DialogOptions) => DialogReactive` | 调用 `error` 类型的对话框 |
| info | `(options: DialogOptions) => DialogReactive` | 调用 `info` 类型的对话框 |
| success | `(options: DialogOptions) => DialogReactive` | 调用 `success` 类型的对话框 |
| warning | `(options: DialogOptions) => DialogReactive` | 调用 `warning` 类型的对话框 |

### useDialogReactiveList API

`() => Ref<readonly DialogReactive[]>`

### DialogOptions Properties

| 名称 | 类型 | 默认值 | 说明 | 版本 |
| --- | --- | --- | --- | --- |
| action | `() => VNodeChild` | `undefined` | 操作区域的内容，需要是渲染函数 |  |
| actionClass | `string` | `undefined` | 操作区域的类名 | 2.38.2 |
| actionStyle | `Object \| string` | `undefined` | 操作区域的样式 | 2.38.2 |
| autoFocus | `boolean` | `true` | 是否自动聚焦 Modal 第一个可聚焦的元素 | 2.28.3 |
| blockScroll | `boolean` | `true` | 是否在打开时禁用 body 滚动 | 2.28.3 |
| bordered | `boolean` | `false` | 是否显示 `border` |  |
| class | `any` | `undefined` | 类名 | 2.33.0 |
| closable | `boolean` | `true` | 是否显示 `close` 图标 |  |
| closeFocusable | `boolean` | `false` | 关闭按钮是否可以聚焦 | 2.43.0 |
| closeOnEsc | `boolean` | `true` | 是否在摁下 Esc 键的时候关闭对话框 | 2.26.4 |
| content | `string \| (() => VNodeChild)` | `undefined` | 对话框内容，可以是渲染函数 |  |
| contentClass | `string` | `undefined` | 内容的类名 | 2.38.2 |
| contentStyle | `Object \| string` | `undefined` | 内容的样式 | 2.38.2 |
| draggable | `boolean \| { bounds?: 'none' }` | `false` | 是否可拖拽 | 2.41.0 |
| iconPlacement | `'left' \| 'top'` | `'left'` | 图标的位置 |  |
| icon | `() => VNodeChild` | `undefined` | 对话框 `icon`, 需要是渲染函数 |  |
| loading | `boolean` | `false` | 是否显示 `loading` 状态 |  |
| maskClosable | `boolean` | `true` | 是否可以通过点击 `mask` 关闭对话框 |  |
| negativeButtonProps | `ButtonProps` | `undefined` | 取消按钮的属性 | 2.27.0 |
| negativeText | `string` | `undefined` | 取消按钮的文字，不填对应的按钮不会出现 |  |
| positiveButtonProps | `ButtonProps` | `undefined` | 确认按钮的属性 | 2.27.0 |
| positiveText | `string` | `undefined` | 确认按钮的文字，不填对应的按钮不会出现 |  |
| showIcon | `boolean` | `true` | 是否显示 `icon` |  |
| style | `string \| Object` | `undefined` | 样式 |  |
| title | `string \| (() => VNodeChild)` | `undefined` | 标题，可以是渲染函数 |  |
| titleClass | `string` | `undefined` | 标题的类名 | 2.38.2 |
| titleStyle | `Object \| string` | `undefined` | 标题的样式 | 2.38.2 |
| transformOrigin | `'mouse' \| 'center'` | `'mouse'` | 对话框动画出现的位置 | 2.34.0 |
| type | `'error \| 'success' \| 'warning'` | `'warning'` | 对话框类型 |  |
| zIndex | `number` | `undefined` | Dialog 的 z-index | 2.43.0 |
| onAfterEnter | `() => void` | `undefined` | 出现动画完成执行的回调 | 2.33.0 |
| onAfterLeave | `() => void` | `undefined` | 关闭动画完成执行的回调 | 2.33.3 |
| onClose | `() => boolean \| Promise<boolean> \| any` | `undefined` | 默认行为是关闭确认框。返回 `false` 或者 `resolve false` 或者 `Promise` 被 `reject` 会避免默认行为 |  |
| onNegativeClick | `(e: MouseEvent) => boolean \| Promise<boolean> \| any` | `undefined` | 默认行为是关闭确认框。返回 `false` 或者 `resolve false` 或者 `Promise` 被 `reject` 会避免默认行为 |  |
| onPositiveClick | `(e: MouseEvent) => boolean \| Promise<boolean> \| any` | `undefined` | 默认行为是关闭确认框。返回 `false` 或者 `resolve false` 或者 `Promise` 被 `reject` 会避免默认行为 |  |
| onMaskClick | `() => void` | `undefined` | 点击蒙层后执行的回调 |  |

### DialogReactive API

#### DialogReactive Properties

下列属性都可以被动态修改。

| 名称 | 类型 | 说明 | 版本 |
| --- | --- | --- | --- |
| actionClass | `string` | 操作区域的类名 | 2.38.2 |
| actionStyle | `Object \| string` | 操作区域的样式 | 2.38.2 |
| bordered | `boolean` | 是否显示 `border` |  |
| class | `any` | 类名 | 2.33.0 |
| closable | `boolean` | 是否显示 `close` 图标 |  |
| closeFocusable | `boolean` | 关闭按钮是否可以聚焦 | 2.43.0 |
| closeOnEsc | `boolean` | 是否在摁下 Esc 键的时候关闭对话框 | 2.26.4 |
| content | `string \| (() => VNodeChild)` | 对话框内容，可以是渲染函数 |  |
| contentClass | `string` | 内容的类名 | 2.38.2 |
| contentStyle | `Object \| string` | 内容的样式 | 2.38.2 |
| iconPlacement | `'left' \| 'top'` | 图标的位置 |  |
| icon | `() => VNodeChild` | 对话框 `icon`，需要是渲染函数 |  |
| loading | `boolean` | 是否显示 `loading` 状态 |  |
| maskClosable | `boolean` | 是否可以通过点击 `mask` 关闭对话框 |  |
| negativeButtonProps | `ButtonProps` | 取消按钮的属性 | 2.27.0 |
| negativeText | `string` | 取消按钮的文字，不填对应的按钮不会出现 |  |
| positiveButtonProps | `ButtonProps` | 确认按钮的属性 | 2.27.0 |
| positiveText | `string` | 确认按钮的文字，不填对应的按钮不会出现 |  |
| showIcon | `boolean` | 是否显示 `icon` |  |
| style | `string \| Object` | 样式 |  |
| title | `string \| (() => VNodeChild)` | 可以是渲染函数 |  |
| titleClass | `string` | 标题的类名 | 2.38.2 |
| titleStyle | `Object \| string` | 标题的样式 | 2.38.2 |
| transformOrigin | `'mouse' \| 'center'` | 对话框动画出现的位置 | 2.34.0 |
| type | `'error \| 'success' \| 'warning'` | 对话框类型 |  |
| onAfterEnter | `() => void \| undefined` | 出现动画完成执行的回调 | 2.33.0 |
| onAfterLeave | `() => void \| undefined` | 关闭动画完成执行的回调 | 2.33.3 |
| onClose | `() => boolean \| Promise<boolean> \| any` | 默认行为是关闭确认框。返回 `false` 或者 resolve `false` 或者 `Promise` 被 `reject` 会避免默认行为 |  |
| onEsc | `() => void` | 焦点在 dialog 内部时按下 Esc 键的回调 | 2.32.0 |
| onNegativeClick | `(e: MouseEvent) => boolean \| Promise<boolean> \| any` | 默认行为是关闭确认框。返回 `false` 或者 resolve `false` 或者 `Promise` 被 `reject` 会避免默认行为 |  |
| onPositiveClick | `(e: MouseEvent) => boolean \| Promise<boolean> \| any` | 默认行为是关闭确认框。返回 `false` 或者 resolve `false` 或者 `Promise` 被 `reject` 会避免默认行为 |  |

#### DialogReactive Methods

| 名称    | 类型 | 说明          |
| ------- | ---- | ------------- |
| destroy | `()` | 关闭 `Dialog` |

### Dialog Props

| 名称 | 类型 | 默认值 | 说明 | 版本 |
| --- | --- | --- | --- | --- |
| action-class | `string` | `undefined` | 操作区域的类名 | 2.38.2 |
| action-style | `Object \| string` | `undefined` | 操作区域的样式 | 2.38.2 |
| bordered | `boolean` | `false` | 是否显示 `border` |  |
| closable | `boolean` | `true` | 是否显示 `close` 图标 |  |
| close-focusable | `boolean` | `false` | 关闭按钮是否可以聚焦 | 2.43.0 |
| content | `string \| (() => VNodeChild)` | `undefined` | 对话框内容，可以是渲染函数 |  |
| content-class | `string` | `undefined` | 内容的类名 | 2.38.2 |
| content-style | `Object \| string` | `undefined` | 内容的样式 | 2.38.2 |
| icon-placement | `'left' \| 'top'` | `'left'` | 图标放置的位置 |  |
| icon | `() => VNodeChild` | `undefined` | 需要是渲染函数 |  |
| loading | `boolean` | `false` | 是否显示 `loading` 状态 |  |
| negative-button-props | `ButtonProps` | `undefined` | 取消按钮的属性 | 2.27.0 |
| negative-text | `string` | `undefined` | 取消按钮的文字，不填对应的按钮不会出现 |  |
| positive-button-props | `ButtonProps` | `undefined` | 确认按钮的属性 | 2.27.0 |
| positive-text | `string` | `undefined` | 确认按钮的文字，不填对应的按钮不会出现 |  |
| show-icon | `boolean` | `true` | 是否显示 `icon` |  |
| title | `string \| (() => VNodeChild)` | `undefined` | 对话框标题，可以是渲染函数 |  |
| title-class | `string` | `undefined` | 标题的类名 | 2.38.2 |
| title-style | `Object \| string` | `undefined` | 标题的样式 | 2.38.2 |
| type | `'error \| 'success' \| 'warning' \| 'info'` | `'warning'` | 对话框类型 |  |
| on-close | `() => void` | `undefined` | 点击关闭时执行的回调函数 |  |
| on-negative-click | `(e: MouseEvent) => void` | `undefined` | 执行 `negative` 时执行的回调函数 |  |
| on-positive-click | `(e: MouseEvent) => void` | `undefined` | 执行 `positive` 时执行的回调函数 |  |

### Dialog Slots

| 名称    | 参数 | 说明          | 版本   |
| ------- | ---- | ------------- | ------ |
| action  | `()` | `action` 内容 |        |
| default | `()` | 对话框内容    |        |
| header  | `()` | `header` 内容 |        |
| icon    | `()` | `icon` 内容   |        |
| close   | `()` | `close` 内容  | 2.36.0 |

---

<!-- Source: https://www.naiveui.com/zh-CN/components/drawer.md -->

