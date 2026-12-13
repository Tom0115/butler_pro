# 文本输入 Input

很多年前，人们还在用打孔纸卡输入。

## 演示

### 基础用法

文本输入的基础用法。

```vue
<script lang="ts" setup>
import { ref } from 'vue'

const value = ref(null)
</script>

<template>
  <n-space vertical>
    <n-input v-model:value="value" type="text" placeholder="基本的 Input" />
    <n-input
      v-model:value="value"
      type="textarea"
      placeholder="基本的 Textarea"
    />
  </n-space>
</template>
```

### 尺寸

```vue
<template>
  <n-space vertical>
    <n-input type="text" size="tiny" placeholder="很小" />
    <n-input type="text" size="small" placeholder="小" />
    <n-input type="text" placeholder="中" />
    <n-input type="text" size="large" placeholder="大" />
  </n-space>
</template>
```

### 圆角

文本输入可以是圆角的。

```vue
<template>
  <n-space vertical>
    <n-input size="small" round placeholder="小" />
    <n-input round placeholder="中" />
    <n-input size="large" round placeholder="大" />
  </n-space>
</template>
```

### 前缀 & 后缀

在前缀后缀添加内容。

```vue
<script lang="ts" setup>
import { FlashOutline } from '@vicons/ionicons5'
</script>

<template>
  <n-space vertical>
    <n-input placeholder="搜索">
      <template #prefix>
        <n-icon :component="FlashOutline" />
      </template>
    </n-input>
    <n-input round placeholder="100,000,000">
      <template #suffix>
        元
      </template>
    </n-input>
    <n-input round placeholder="搜索">
      <template #suffix>
        <n-icon :component="FlashOutline" />
      </template>
    </n-input>
  </n-space>
</template>
```

### 加载状态

`input` 支持加载状态。

注意：同时使用 `clearable`、`suffix` 和 `loading`，且 `loading` 为 `false` 时，清除按钮和后缀之间会有空白，如果想去除空白，停止加载时 `loading` 应当设置为 `undefined`。

```vue
<script lang="ts" setup>
import { ref } from 'vue'

const value = ref(null)
</script>

<template>
  <n-input
    v-model:value="value"
    type="text"
    placeholder="基本的 Input"
    loading
  />
</template>
```

### 密码

```vue
<script lang="ts" setup>
import { Glasses, GlassesOutline } from '@vicons/ionicons5'
</script>

<template>
  <n-space>
    <n-input
      type="password"
      show-password-on="mousedown"
      placeholder="密码"
      :maxlength="8"
    />
    <n-input
      type="password"
      show-password-on="click"
      placeholder="自定义密码图标"
      :maxlength="8"
    >
      <template #password-visible-icon>
        <n-icon :size="16" :component="GlassesOutline" />
      </template>
      <template #password-invisible-icon>
        <n-icon :size="16" :component="Glasses" />
      </template>
    </n-input>
  </n-space>
</template>
```

### 禁用

文本输入可以被禁用。

```vue
<script lang="ts" setup>
import { FlashOutline } from '@vicons/ionicons5'
import { ref } from 'vue'

const active = ref(false)
</script>

<template>
  <n-space vertical>
    <n-input
      type="text"
      size="small"
      placeholder="噢！它被禁用了。"
      :disabled="!active"
      round
    />
    <n-input
      type="textarea"
      size="small"
      placeholder="噢！它被禁用了。"
      :disabled="!active"
      round
    />
    <n-input pair separator="to" clearable :disabled="!active">
      <template #suffix>
        <n-icon :component="FlashOutline" />
      </template>
    </n-input>
    <n-switch v-model:value="active" />
  </n-space>
</template>
```

### 可清除

让输入值可以清除（当有值的时候）。

```vue
<script lang="ts" setup>
import { TrashBinOutline } from '@vicons/ionicons5'
</script>

<template>
  <n-space vertical>
    <n-input type="text" placeholder="可以清除" clearable />
    <n-input type="password" placeholder="可以清除" clearable />
    <n-input type="textarea" placeholder="可以清除" round clearable />
    <n-input type="text" placeholder="自定义图标" round clearable>
      <template #clear-icon>
        <n-icon :component="TrashBinOutline" />
      </template>
    </n-input>
  </n-space>
</template>
```

### 自动调整尺寸

自动调整尺寸。

```vue
<template>
  <n-space vertical>
    <n-input placeholder="自动调整尺寸" autosize style="min-width: 50%" />
    <n-input
      placeholder="自动调整尺寸"
      type="textarea"
      size="small"
      :autosize="{
        minRows: 3,
        maxRows: 5,
      }"
    />
    <n-input
      type="textarea"
      placeholder="自动调整尺寸"
      :autosize="{
        minRows: 3,
      }"
    />
  </n-space>
</template>
```

### 输入成对值

```vue
<script lang="ts" setup>
import { useMessage } from 'naive-ui'

const message = useMessage()
const placeholder: string | [string, string] | undefined = ['从', '到']

function handleInputBlur() {
  message.info('输入成对值：Blur')
}

function handleInputFocus() {
  message.info('输入成对值：Focus')
}

function handleInputInput() {
  message.info('输入成对值：Input')
}

function handleInputChange() {
  message.info('输入成对值：Change')
}
</script>

<template>
  <n-input
    pair
    separator="-"
    :placeholder="placeholder"
    clearable
    @blur="handleInputBlur"
    @focus="handleInputFocus"
    @change="handleInputChange"
    @update:value="handleInputInput"
  />
</template>
```

### 输入组

```vue
<script lang="ts" setup>
import { ref } from 'vue'

const selectOptions = ref([
  {
    label: 'option',
    value: 'option'
  }
])

const cascaderOptions = ref([
  {
    label: 'option-1',
    value: 'option-1',
    children: [
      {
        label: 'option-1-1',
        value: 'option-1-1'
      }
    ]
  }
])
</script>

<template>
  <n-space vertical>
    <n-input-group>
      <n-input :style="{ width: '33%' }" />
      <n-input-number :style="{ width: '33%' }" />
      <n-input :style="{ width: '33%' }" />
    </n-input-group>
    <n-input-group>
      <n-input-group-label>https://www.</n-input-group-label>
      <n-input :style="{ width: '33%' }" />
      <n-input-group-label>.com</n-input-group-label>
    </n-input-group>
    <n-input-group>
      <n-select :style="{ width: '33%' }" :options="selectOptions" />
      <n-cascader :style="{ width: '33%' }" :options="cascaderOptions" />
      <n-select :style="{ width: '33%' }" multiple :options="selectOptions" />
    </n-input-group>
    <n-input-group>
      <n-button type="primary">
        搜索
      </n-button>
      <n-input :style="{ width: '50%' }" />
      <n-button type="primary" ghost>
        搜索
      </n-button>
    </n-input-group>
    <n-input-group>
      <n-date-picker />
      <n-time-picker />
    </n-input-group>
  </n-space>
</template>
```

### 被动激活

如果需要在 focus 之后使用回车键来激活输入，可以设定 `passively-activated`。 (使用 tab 键来聚焦这些输入)

```vue
<script lang="ts" setup>
import { useMessage } from 'naive-ui'

const message = useMessage()

function handleFocus() {
  message.info('[Event focus]')
}

function handleBlur() {
  message.info('[Event blur]')
}

function handleChange(v: string) {
  message.info(`[Event change]: ${v}`)
}

function handleKeyUp() {
  message.info('[Event keyup]')
}

function handleInput(v: string) {
  message.info(`[Event input]: ${v}`)
}
</script>

<template>
  <n-space vertical>
    <n-input
      placeholder="操作来触发事件"
      passively-activated
      @blur="handleBlur"
      @focus="handleFocus"
      @change="handleChange"
      @keyup="handleKeyUp"
      @input="handleInput"
    />
    <n-input
      type="textarea"
      placeholder="操作来触发事件"
      passively-activated
      @blur="handleBlur"
      @focus="handleFocus"
      @change="handleChange"
      @keyup="handleKeyUp"
      @input="handleInput"
    />
    <n-input
      pair
      separator="to"
      passively-activated
      @blur="handleBlur"
      @focus="handleFocus"
    />
  </n-space>
</template>
```

### 字数限制

惜字如金。

```vue
<template>
  <n-space vertical>
    <n-input maxlength="30" show-count clearable />
    <n-input default-value="哦" show-count clearable>
      <template #count="{ value }">
        {{ value.includes('哦') ? '99+' : value.length }}
      </template>
    </n-input>
    <n-input type="textarea" maxlength="30" show-count />
    <n-input type="textarea" default-value="啥" show-count>
      <template #count="{ value }">
        {{ value.includes('啥') ? '99+' : value.length }}
      </template>
    </n-input>
  </n-space>
</template>
```

### 手动操作

清除、聚焦、失焦、选中、滚动。

```vue
<script lang="ts" setup>
import type { InputInst } from 'naive-ui'
import { ref } from 'vue'

const inputInstRef = ref<InputInst | null>(null)
const inputValue = ref('马儿乖，马儿好，马儿光跑不吃草。'.repeat(4))

function handleClear() {
  inputInstRef.value?.clear()
}

function handleFocus() {
  inputInstRef.value?.focus()
}

function handleBlur() {
  inputInstRef.value?.blur()
}

function handleSelect() {
  inputInstRef.value?.select()
}

function handleScrollEnd() {
  inputInstRef.value?.scrollTo({
    behavior: 'smooth',
    left: 10000
  })
}
</script>

<template>
  <n-space vertical>
    <n-space>
      <n-button @click="handleClear">
        Clear
      </n-button>
      <n-button @click="handleFocus">
        Focus
      </n-button>
      <n-button :focusable="false" @click="handleBlur">
        Blur
      </n-button>
      <n-button :focusable="false" @click="handleSelect">
        Select
      </n-button>
      <n-button :focusable="false" @click="handleScrollEnd">
        ScrollToEnd
      </n-button>
    </n-space>
    <n-input ref="inputInstRef" v-model:value="inputValue" />
  </n-space>
</template>
```

### 事件

```vue
<script lang="ts" setup>
import { useMessage } from 'naive-ui'

const message = useMessage()

function handleFocus() {
  message.info('[Event focus]')
}

function handleBlur() {
  message.info('[Event blur]')
}

function handleChange(v: string) {
  message.info(`[Event change]: ${v}`)
}

function handleKeyUp() {
  message.info('[Event keyup]')
}

function handleInput(v: string) {
  message.info(`[Event input]: ${v}`)
}
</script>

<template>
  <n-space vertical>
    <n-input
      placeholder="触发事件"
      @blur="handleBlur"
      @focus="handleFocus"
      @change="handleChange"
      @keyup="handleKeyUp"
      @input="handleInput"
    />
    <n-input
      type="textarea"
      placeholder="触发事件"
      @blur="handleBlur"
      @focus="handleFocus"
      @change="handleChange"
      @keyup="handleKeyUp"
      @input="handleInput"
    />
  </n-space>
</template>
```

### 原生属性

`input` 有一些比较特殊的 DOM 属性，有时候你可能会想使用，比如 `auto-complete` 或者特殊的 type。你可以使用 `input-props` 设定。

```vue
<script lang="ts" setup>
import { ref } from 'vue'

const value = ref(null)
</script>

<template>
  <n-space vertical>
    <n-input
      v-model:value="value"
      :input-props="{ type: 'url' }"
      placeholder="URL"
    />
    <n-input
      v-model:value="value"
      :input-props="{ type: 'tel' }"
      placeholder="Tel"
    />
  </n-space>
</template>
```

### 验证状态

输入的验证状态可以脱离表单使用。

```vue
<template>
  <n-space vertical>
    <n-input status="warning" placeholder="" />
    <n-input status="error" placeholder="" />
  </n-space>
</template>
```

### 只允许输入特定值

使用 `allow-input` 限制输入框的输入格式，你可以使用它来达到 `trim` 的效果。

```vue
<script lang="ts" setup>
const onlyAllowNumber = (value: string) => !value || /^\d+$/.test(value)
function noSideSpace(value: string) {
  return !value.startsWith(' ') && !value.endsWith(' ')
}
</script>

<template>
  <n-space vertical>
    <n-input
      type="text"
      :allow-input="onlyAllowNumber"
      placeholder="只能输入数字"
    />
    <n-input
      type="textarea"
      :allow-input="noSideSpace"
      placeholder="没有前后空格"
    />
  </n-space>
</template>
```

### 字素计数

浏览器默认的 `maxlength` 和 `minlength` 以及 naive-ui 自带的字数统计功能并不能准确地拆分所有的字符串，你可以使用 `count-graphemes` 属性来精确的测量文字长度。

```vue
<script lang="ts" setup>
import GraphemeSplitter from 'grapheme-splitter'

const splitter = new GraphemeSplitter()
const countGraphemes = (value: string) => splitter.countGraphemes(value)
</script>

<template>
  <n-form>
    <n-form-item label="默认表现">
      <n-input default-value="🌷🏳️‍🌈" show-count :maxlength="12" />
    </n-form-item>
    <n-form-item label="正确表现">
      <n-input
        default-value="🌷🏳️‍🌈"
        show-count
        :maxlength="12"
        :count-graphemes="countGraphemes"
      />
    </n-form-item>
  </n-form>
</template>
```

## API

### Input Props

| 名称 | 类型 | 默认值 | 说明 | 版本 |
| --- | --- | --- | --- | --- |
| allow-input | `(value: string) => false` | `undefined` | 校验当前的输入是否合法，如果返回 `false` 输入框便不会响应此次的输入 | 2.30.4 |
| autofocus | `boolean` | `false` | 是否自动获取焦点 |  |
| autosize | `boolean \| { minRows?: number, maxRows?: number }` | `false` | 自适应内容高度，只对 `type="textarea"` 有效，可传入对象，如 `{ minRows: 1, maxRows: 3 }` |  |
| clearable | `boolean` | `false` | 是否可清空 |  |
| default-value | `string \| [string, string] \| null` | `null` | 输入框默认值 |  |
| count-graphemes | `(value: string) => number` | `undefined` | 计算输入的字数。如果设定了，那么原生的 `maxlength` 和 `minlength` 属性将不再被使用 | 2.34.0 |
| disabled | `boolean` | `false` | 是否禁用 |  |
| input-props | `InputHTMLAttributes \| TextareaHTMLAttributes` | `undefined` | Input 组件内部 input 元素的属性，对 `pair` 类型不生效，[在这里查看原生属性](https://developer.mozilla.org/en-US/docs/Web/HTML/Element/input)。注意：input-props 不会覆盖内部 input 元素的已经存在的属性（除了 `type`） |  |
| loading | `boolean` | `undefined` | 是否展示加载图标，设为非 `undefined` 会占据空间 |  |
| maxlength | `number` | `undefined` | 最大输入长度 |  |
| minlength | `number` | `undefined` | 最小输入长度 |  |
| pair | `boolean` | `false` | 是否输入成对的值 |  |
| passively-activated | `boolean` | `false` | 是否被动激活输入框 |  |
| placeholder | `string \| [string, string]` | `undefined` | 文本输入的占位符。如果 `pair` 是 `true`，`placeholder`是一个数组 |  |
| readonly | `boolean` | `false` | 是否只读 |  |
| render-count | `(props: { value: string }) => void` | `undefined` | 字数统计的渲染函数 | 2.32.2 |
| round | `boolean` | `false` | 输入框是否圆角 |  |
| rows | `number` | `3` | 输入框行数，对 type="textarea" 有效 |  |
| separator | `string` | `undefined` | 成对输入框中间的分隔符 |  |
| show-count | `boolean` | `false` | 是否显示字数统计 |  |
| show-password-on | `'click' \| 'mousedown'` | `undefined` | 显示密码的时机 |  |
| size | `'tiny' \| 'small' \| 'medium' \| 'large'` | `'medium'` | 输入框尺寸 |  |
| status | `'success' \| 'warning' \| 'error'` | `undefined` | 验证状态 | 2.25.0 |
| type | `'text' \| 'password' \| 'textarea'` | `'text'` | 输入框类型 |  |
| value | `string \| [string, string] \| null` | `undefined` | 文本输入的值。如果 `pair` 是 `true`，`value` 是一个数组 |  |
| on-blur | `() => void` | `undefined` | 输入框失去焦点时触发 |  |
| on-change | `(value: string \| [string, string]) => void` | `undefined` | 原生 change 事件触发时触发 |  |
| on-clear | `() => void` | `undefined` | 输入框点击清空按钮时触发 |  |
| on-focus | `() => void` | `undefined` | 输入框获得焦点时触发 |  |
| on-input | `(value: string \| [string, string]) => void` | `undefined` | 输入框在用户输入时触发 |  |
| on-update:value | `(value: string \| [string, string]) => void` | `undefined` | 输入框值 change 时触发 |  |

### Input Slots

| 属性 | 参数 | 说明 | 版本 |
| --- | --- | --- | --- |
| clear-icon | `()` | 自定义清除图标 | 2.29.0 |
| count | `(props: { value: string })` | 字数统计 |  |
| password-invisible-icon | `()` | 密码关闭时的密码开关图标 | 2.27.0 |
| password-visible-icon | `()` | 密码显示时的密码开关图标 | 2.27.0 |
| prefix | `()` | 输入框头部内容 |  |
| separator | `()` | 成对输入框之间分隔符，仅 `pair` = true 生效且优先级高于 separator 属性 |  |
| suffix | `()` | 输入框尾部内容 |  |

### InputGroup Slots

| 属性    | 参数 | 说明         |
| ------- | ---- | ------------ |
| default | `()` | 输入组的内容 |

### InputGroupLabel Slots

| 属性    | 参数 | 说明             |
| ------- | ---- | ---------------- |
| default | `()` | 输入组标签的内容 |

### Input Methods

| 名称 | 类型 | 说明 | 版本 |
| --- | --- | --- | --- |
| blur | `() => void` | Blur 输入框 |  |
| clear | `() => void` | 清空输入框 | 2.37.0 |
| focus | `() => void` | Focus 输入框 |  |
| scrollTo | `(options: { left?: number, top?: number, behavior?: 'auto' \| 'smooth' }) => void` | 滚动到 | 2.32.0 |
| select | `() => void` | 选中输入框内容 |  |

---

<!-- Source: https://www.naiveui.com/zh-CN/components/input-number.md -->

