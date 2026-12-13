# 数字输入 Input Number

输入数字就用它。

## 演示

### 基础用法

```vue
<script lang="ts" setup>
import { ref } from 'vue'

const value = ref(0)
</script>

<template>
  <n-input-number v-model:value="value" clearable />
</template>
```

### 禁用

```vue
<script lang="ts" setup>
import { ref } from 'vue'

const value = ref(0)
const disabled = ref(true)
</script>

<template>
  <n-space align="center">
    <n-switch v-model:value="disabled" />
    <n-input-number v-model:value="value" :disabled="disabled" />
  </n-space>
</template>
```

### 自定义解析

你可以使用 `parse` 和 `format` 来自定义解析和展示内容，例如增加千位分隔符。通常这两个要一起设定，尤其是当你使用了自定义的 `validator` 时。

使用 `parse` 和 `format` 会使 `update-value-on-input` 失效。

```vue
<script lang="ts" setup>
function parse(input: string) {
  const nums = input.replace(/,/g, '').trim()
  if (/^\d+(\.(\d+)?)?$/.test(nums))
    return Number(nums)
  return nums === '' ? null : Number.NaN
}

function format(value: number | null) {
  if (value === null)
    return ''
  return value.toLocaleString('en-US')
}

function parseCurrency(input: string) {
  const nums = input.replace(/(,|¥|\s)/g, '').trim()
  if (/^\d+(\.(\d+)?)?$/.test(nums))
    return Number(nums)
  return nums === '' ? null : Number.NaN
}

function formatCurrency(value: number | null) {
  if (value === null)
    return ''
  return `${value.toLocaleString('en-US')} ¥`
}
</script>

<template>
  <n-space vertical>
    <n-input-number :default-value="1075" :parse="parse" :format="format" />
    <n-input-number
      :default-value="1075"
      :parse="parseCurrency"
      :format="formatCurrency"
    />
  </n-space>
</template>
```

### 精度

设置 `precision` 属性可以控制数值精度。

使用 `precision` 会使 `update-value-on-input` 失效。

```vue
<template>
  <n-space vertical>
    <n-input-number clearable :precision="2" />
    <n-input-number clearable :precision="0" />
  </n-space>
</template>
```

### 事件

```vue
<script lang="ts" setup>
import { useMessage } from 'naive-ui'
import { ref } from 'vue'

const message = useMessage()
const value = ref(0)

function handleChange(v: number | null) {
  message.info(`update:value(${v})`)
}

function handleBlur() {
  message.info('blur')
}

function handleFocus() {
  message.info('focus')
}
</script>

<template>
  <n-input-number
    v-model:value="value"
    @update:value="handleChange"
    @focus="handleFocus"
    @blur="handleBlur"
  />
</template>
```

### 前缀 & 后缀

在前缀后缀添加内容

```vue
<script lang="ts" setup>
import { ref } from 'vue'

const value = ref(0)
</script>

<template>
  <n-space vertical>
    <n-input-number v-model:value="value">
      <template #prefix>
        ￥
      </template>
    </n-input-number>
    <n-input-number v-model:value="value">
      <template #suffix>
        %
      </template>
    </n-input-number>
    <n-input-number v-model:value="value" :show-button="false">
      <template #suffix>
        %
      </template>
    </n-input-number>
  </n-space>
</template>
```

### 按钮位置

按钮可以被放在两侧。

```vue
<script lang="ts" setup>
import { ref } from 'vue'

const value = ref(0)
</script>

<template>
  <n-space vertical>
    <n-input-number v-model:value="value" button-placement="both" />
    <n-input-number v-model:value="value" button-placement="both">
      <template #prefix>
        $
      </template>
    </n-input-number>
    <n-input-number v-model:value="value" button-placement="both">
      <template #suffix>
        ฿
      </template>
    </n-input-number>
  </n-space>
</template>
```

### 加载状态

```vue
<script lang="ts" setup>
import { ref } from 'vue'

const loading = ref(false)
</script>

<template>
  <n-space align="center">
    <n-input-number clearable :loading="loading" />
    <n-switch v-model:value="loading" />
  </n-space>
</template>
```

### 最小值 & 最大值

你可以设定最小值和最大值。

```vue
<script lang="ts" setup>
import { ref } from 'vue'

const value = ref(null)
</script>

<template>
  <n-space vertical>
    <n-input-number
      v-model:value="value"
      placeholder="最小值"
      :min="-3"
      :max="5"
    />
    <n-input-number
      v-model:value="value"
      placeholder="最大值"
      :min="-5"
      :max="3"
    />
  </n-space>
</template>
```

### 尺寸

```vue
<script lang="ts" setup>
import { ref } from 'vue'

const value = ref(0)
</script>

<template>
  <n-space vertical>
    <n-input-number v-model:value="value" size="tiny" />
    <n-input-number v-model:value="value" size="small" />
    <n-input-number v-model:value="value" size="medium" />
    <n-input-number v-model:value="value" size="large" />
  </n-space>
</template>
```

### 间隔

```vue
<script lang="ts" setup>
import { ref } from 'vue'

const value = ref(0)
</script>

<template>
  <n-input-number v-model:value="value" :step="2" />
</template>
```

### 自定义验证

```vue
<script lang="ts" setup>
import { ref } from 'vue'

const value = ref(0)
const validator = (x: number) => x > 0
</script>

<template>
  <n-input-number v-model:value="value" :validator="validator" />
</template>
```

### 隐藏按钮

使用 `show-button` 属性来控制是否展示按钮。

```vue
<script lang="ts" setup>
import { ref } from 'vue'

const value = ref(0)
const disabled = ref(true)
</script>

<template>
  <n-space align="center">
    <n-switch v-model:value="disabled" />
    <n-input-number v-model:value="value" :show-button="disabled" />
  </n-space>
</template>
```

### 禁用键盘上下

设定 `:keyboard="{ ArrowUp: false, ArrowDown: false }"` 来禁用键盘上下键。

```vue
<template>
  <n-input-number :keyboard="{ ArrowUp: false, ArrowDown: false }" />
</template>
```

### 改变值的时机

将 `update-value-on-input` 设为 `false`，则在输入的过程中不会改变值。

```vue
<script lang="ts" setup>
import { ref } from 'vue'

const value = ref(35)
</script>

<template>
  <n-space vertical>
    <n-input-number
      v-model:value="value"
      :update-value-on-input="false"
      placeholder=""
      :min="20"
      :max="50"
    />
    <n-input-number v-model:value="value" placeholder="" :min="20" :max="50" />
    {{ value }}
  </n-space>
</template>
```

### 验证状态

输入的验证状态可以脱离表单使用。

```vue
<template>
  <n-space vertical>
    <n-input-number status="warning" placeholder="" />
    <n-input-number status="error" placeholder="" />
  </n-space>
</template>
```

### 自定义图标

```vue
<script lang="ts" setup>
import { ArrowDownCircleOutline, ArrowUpCircleOutline } from '@vicons/ionicons5'
import { ref } from 'vue'

const value = ref(0)
</script>

<template>
  <n-space vertical>
    <n-input-number v-model:value="value">
      <template #minus-icon>
        <n-icon :component="ArrowDownCircleOutline" />
      </template>
      <template #add-icon>
        <n-icon :component="ArrowUpCircleOutline" />
      </template>
    </n-input-number>
  </n-space>
</template>
```

## API

### InputNumber Props

| 名称 | 类型 | 默认值 | 说明 | 版本 |
| --- | --- | --- | --- | --- |
| autofocus | `boolean` | `false` | 是否自动获取焦点 | 2.26.1 |
| bordered | `boolean` | `true` | 是否有边框 |  |
| button-placement | `'both' \| 'right'` | `'right'` | 加减按钮的位置 | 2.29.1 |
| clearable | `boolean` | `false` | 是否可清空 |  |
| default-value | `number \| null` | `null` | 非受控模式下的默认值 |  |
| disabled | `boolean` | `false` | 是否禁用 |  |
| format | `(value: number \| null) => string` | `undefined` | 格式化值的方法，设定后会禁用 `update-value-on-input` | 2.30.0 |
| input-props | `InputHTMLAttributes` | `undefined` | 组件内部 input 元素的属性，[在这里查看原生属性](https://developer.mozilla.org/en-US/docs/Web/HTML/Element/input)。注意：`input-props` 不会覆盖内部 input 元素的已经存在的属性（除了 `type`） | 2.37.0 |
| keyboard | `{ ArrowUp?: boolean, ArrowDown?: boolean }` | `{}` | 控制允许的键盘操作，属性值设为 `false` 的时候会禁用对应的键盘操作 |
| loading | `boolean` | `undefined` | 是否展示加载图标，设为非 `undefined` 会占据空间 |  |
| max | `number` | `undefined` | 最大值 |  |
| min | `number` | `undefined` | 最小值 |  |
| parse | `(input: string) => number \| null` | `undefined` | 解析输入的字符串，设定后会禁用 `update-value-on-input` | 2.30.0 |
| placeholder | `string` | `'请输入'` | 提示信息 |  |
| precision | `number` | `undefined` | 数值保留的精度值，设定后会禁用 `update-value-on-input` | 2.30.0 |
| readonly | `boolean` | `false` | 是否只读 |  |
| round | `boolean` | `undefined` | 输入框是否圆角 | 2.39.0 |
| show-button | `boolean` | `true` | 是否有按钮 |  |
| size | `'tiny' \| 'small' \| 'medium' \| 'large'` | `'medium'` | 输入框大小 |  |
| status | `'success' \| 'warning' \| 'error'` | `undefined` | 验证状态 | 2.27.0 |
| step | `number` | `1` | 每次改变步数，可以为小数 |  |
| update-value-on-input | `boolean` | `true` | 在输入的过程中，在输入值合法的情况下，是否改变值 |  |
| validator | `(value) => boolean` | `undefined` | 设置自定义验证 |  |
| value | `number \| null` | `undefined` | 受控模式下的值 |  |
| on-blur | `(event: FocusEvent) => void` | `undefined` | 移除焦点的回调 |  |
| on-clear | `() => void` | `undefined` | 点击清空按钮时的回调 |  |
| on-focus | `(event: FocusEvent) => void` | `undefined` | 获取焦点的回调 |  |
| on-update:value | `(value: number \| null) => void` | `undefined` | 组件值发生变化的回调 |  |

### InputNumber Slots

| 名称       | 参数 | 说明               | 版本   |
| ---------- | ---- | ------------------ | ------ |
| add-icon   | `()` | 增加按钮的图标     | 2.28.1 |
| minus-icon | `()` | 减少按钮的图标     | 2.28.1 |
| prefix     | `()` | 输入框头部内容插槽 |        |
| suffix     | `()` | 输入框尾部内容插槽 |        |

### InputNumber Methods

| 名称  | 类型         | 说明     |
| ----- | ------------ | -------- |
| blur  | `() => void` | 失焦输入 |
| focus | `() => void` | 聚焦输入 |

---

<!-- Source: https://www.naiveui.com/zh-CN/components/input-otp.md -->

