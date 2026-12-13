# 验证码 Input OTP

输入一次性密码。

自 `2.41.1` 开始提供。

## 演示

### 基础用法

字符数由 `length` 选项定义，默认情况下设置为 `6`。

```vue
<script lang="ts" setup>
import type { InputOtpOnUpdateValue } from 'naive-ui'
import { useMessage } from 'naive-ui'
import { ref } from 'vue'

const message = useMessage()

const value = ref('654321'.split(''))
const onFocus = () => message.info('focus')
const onBlur = () => message.info('blur')
const onFinish = () => message.info('finish')
const onUpdateValue: InputOtpOnUpdateValue = value =>
  message.info(JSON.stringify(value))
</script>

<template>
  <n-input-otp
    v-model:value="value"
    @focus="onFocus"
    @blur="onBlur"
    @finish="onFinish"
    @update:value="onUpdateValue"
  />
</template>
```

### 状态

只读状态、禁用状态、警告状态、错误状态。

```vue
<template>
  <n-space vertical>
    <n-input-otp :default-value="'123456'.split('')" readonly />
    <n-input-otp :default-value="'123456'.split('')" disabled />
    <n-input-otp :default-value="'123456'.split('')" status="warning" />
    <n-input-otp :default-value="'123456'.split('')" status="error" />
  </n-space>
</template>
```

### 密码模式

指定 `mask = true`，可开启密码模式。

```vue
<script lang="ts" setup>
import { ref } from 'vue'

const value = ref('654321'.split(''))
</script>

<template>
  <n-input-otp v-model:value="value" mask />
</template>
```

### 自定义渲染

通过使用 `default` slot，你可以任意的对界面进行调整，以替换默认设计。

```vue
<script lang="ts" setup>
import { ref } from 'vue'

const value = ref('654321'.split(''))
</script>

<template>
  <n-input-otp v-model:value="value" gap="0">
    <template #default="{ index, ...inputProps }">
      <n-input
        v-bind="inputProps"
        :style="index === 0 ? '' : 'margin-left: 6px;'"
      />
      <span v-if="index === 1" style="padding-left: 6px">-</span>
      <span v-if="index === 3" style="padding-left: 6px">-</span>
    </template>
  </n-input-otp>
</template>
```

### 沾满宽度

设定 `block` 属性使其适合父元素宽度。

```vue
<script lang="ts" setup>
import type { InputOtpOnUpdateValue } from 'naive-ui'
import { useMessage } from 'naive-ui'
import { ref } from 'vue'

const message = useMessage()

const value = ref('654321'.split(''))
const onFocus = () => message.info('focus')
const onBlur = () => message.info('blur')
const onFinish = () => message.info('finish')
const onUpdateValue: InputOtpOnUpdateValue = value =>
  message.info(JSON.stringify(value))
</script>

<template>
  <n-input-otp
    v-model:value="value"
    block
    @focus="onFocus"
    @blur="onBlur"
    @finish="onFinish"
    @update:value="onUpdateValue"
  />
</template>
```

### 尺寸

```vue
<script lang="ts" setup>
import { ref } from 'vue'

const value = ref('654321'.split(''))
</script>

<template>
  <n-space vertical>
    <n-input-otp v-model:value="value" size="small" />
    <n-input-otp v-model:value="value" />
    <n-input-otp v-model:value="value" size="large" />
  </n-space>
</template>
```

### 配合表单使用

配合表单使用实现校验。

```vue
<script lang="ts" setup>
import type { FormInst, FormRules } from 'naive-ui'
import { useMessage } from 'naive-ui'
import { ref } from 'vue'

const formRef = ref<FormInst | null>(null)
const message = useMessage()

const formValue = ref({
  passcode: null
})

const rules: FormRules = {
  passcode: [
    {
      message: '请输入验证码',
      validator: (_, value: string[] | null) => {
        if (value === null)
          return false
        return value.filter(Boolean).length >= 6
      },
      trigger: ['blur']
    },
    {
      message: '请输入验证码',
      validator: (_, value: string[] | null) => {
        if (value === null)
          return false
        return value.filter(Boolean).length >= 1
      },
      trigger: ['input']
    }
  ]
}

function handleValidateClick(e: MouseEvent) {
  e.preventDefault()
  formRef.value?.validate(
    (errors) => {
      if (!errors) {
        message.success('验证成功')
      }
      else {
        console.log(errors)
        message.error('验证失败')
      }
    },
    rule => !!rule.trigger?.includes('blur')
  )
}
</script>

<template>
  <n-form ref="formRef" inline :model="formValue" :rules="rules">
    <n-form-item path="passcode" label="验证码">
      <n-input-otp v-model:value="formValue.passcode" />
    </n-form-item>
    <n-form-item>
      <n-button attr-type="button" @click="handleValidateClick">
        验证
      </n-button>
    </n-form-item>
  </n-form>
</template>
```

### 只允许输入特定值

使用 `allow-input` 限制输入框输入的内容。

```vue
<script lang="ts" setup>
const onlyAllowNumber = (value: string) => !value || /^\d+$/.test(value)
const onlyAllowEnglish = (value: string) => !value || /^[a-zA-Z]+$/.test(value)
</script>

<template>
  <n-space vertical>
    只允许数字输入
    <n-input-otp :allow-input="onlyAllowNumber" />
    只允许英文字母输入
    <n-input-otp :allow-input="onlyAllowEnglish" />
  </n-space>
</template>
```

## API

### InputOTP Props

| 名称 | 类型 | 类型别名 | 默认值 | 说明 | 版本 |
| --- | --- | --- | --- | --- | --- |
| allow-input | `(char: string, index: number, currentValue: string[]) => boolean` | `InputOtpAllowInput` | `undefined` | 校验当前的输入是否合法，如果返回 `false` 输入框便不会响应此次的输入 | 2.41.1 |
| block | `boolean` |  | `false` | 是否将宽度调整为父元素宽度 | 2.42.0 |
| default-value | `string[]` |  | `[]` | 默认值 | 2.41.1 |
| disabled | `boolean` |  | `false` | 是否禁用 | 2.41.1 |
| gap | `string \| number` |  | `undefined` | 不同输入框之间的距离，如果不设定将使用默认值 | 2.41.1 |
| length | `number` |  | `6` | 验证码的长度，根据长度渲染对应个数的输入框 | 2.41.1 |
| mask | `boolean` |  | `false` | 是否是密码模式 | 2.41.1 |
| placeholder | `string` |  | `''` | 输入的占位内容 | 2.41.1 |
| readonly | `boolean` |  | `false` | 是否只读 | 2.41.1 |
| size | `'small' \| 'medium' \| 'large'` | `InputOtpSize` | `'medium'` | 输入框尺寸 | 2.41.1 |
| status | `'success' \| 'warning' \| 'error'` | `FormValidationStatus` | `undefined` | 验证状态 | 2.41.1 |
| value | `string \| null` |  | `undefined` | 验证码输入框的值，受控模式 | 2.41.1 |
| on-blur | `(event: FocusEvent, index: number) => void` | `InputOtpOnBlur` | `undefined` | 从一个输入框被聚焦触发，到没有任何一个输入框被聚焦的回调 | 2.41.1 |
| on-finish | `(value: string[]) => void` | `InputOtpOnFinish` | `undefined` | 完成输入的回调 | 2.41.1 |
| on-focus | `(event: FocusEvent, index: number) => void` | `InputOtpOnFocus` | `undefined` | 从没有任何一个输入框被聚焦，到有一个输入框被聚焦触发的回调 | 2.41.1 |
| on-update:value | `(value: string[], meta: { diff: string, index: number, source: 'input' \| 'delete' \| 'paste' }) => void` | `InputOtpOnUpdateValue`, `InputOtpOnUpdateValueMeta`, `InputOtpOnUpdateValueMetaSource` | `undefined` | 输入值时触发的回调，`meta.index` 为变更开始的 index，`meta.diff` 是变更的内容，`meta.source` 为变更的原因，当原因为 `'delete'` 时，`meta.diff` 为 `''`，当原因为 `'paste'` 时，`meta.diff` 最终粘贴进入的内容 | 2.41.1 |

### InputOTP Slots

| 名称 | 参数 | 类型别名 | 说明 | 版本 |
| --- | --- | --- | --- | --- |
| default | `(props: InputProps & { index: number, ref: (inst: InputInst) => void })` | `InputOtpDefaultSlot` | 输入区域 | 2.41.1 |

### InputOTP Methods

| 名称        | 类型                          | 说明             | 版本   |
| ----------- | ----------------------------- | ---------------- | ------ |
| focusOnChar | `(charIndex: number) => void` | 聚焦到某个输入框 | 2.43.0 |

---

<!-- Source: https://www.naiveui.com/zh-CN/components/mention.md -->

