# 自动填充 Auto Complete

用来当搜索提示或者类似的东西。

## 演示

### 基础用法

```vue
<script lang="ts" setup>
import { computed, ref } from 'vue'

const valueRef = ref('')
const value = valueRef
const options = computed(() => {
  return ['@gmail.com', '@163.com', '@qq.com'].map((suffix) => {
    const prefix = valueRef.value.split('@')[0]
    return {
      label: prefix + suffix,
      value: prefix + suffix
    }
  })
})
</script>

<template>
  <n-auto-complete
    v-model:value="value"
    :input-props="{
      autocomplete: 'disabled',
    }"
    :options="options"
    placeholder="邮箱"
    clearable
  />
</template>
```

### 尺寸

```vue
<script lang="ts" setup>
import { computed, ref } from 'vue'

const valueRef = ref('')
const value = valueRef
const options = computed(() => {
  return ['@gmail.com', '@163.com', '@qq.com'].map((suffix) => {
    const prefix = valueRef.value.split('@')[0]
    return {
      label: prefix + suffix,
      value: prefix + suffix
    }
  })
})
</script>

<template>
  <n-space vertical>
    <n-auto-complete
      v-model:value="value"
      :options="options"
      placeholder="邮箱"
      size="small"
    />
    <n-auto-complete
      v-model:value="value"
      :options="options"
      placeholder="邮箱"
      size="medium"
    />
    <n-auto-complete
      v-model:value="value"
      :options="options"
      placeholder="邮箱"
      size="large"
    />
  </n-space>
</template>
```

### 成组

```vue
<script lang="ts" setup>
import { computed, ref } from 'vue'

const valueRef = ref('')
const value = valueRef
const options = computed(() => {
  return [
    ['谷歌', '@gmail.com'],
    ['网易', '@163.com'],
    ['腾讯', '@qq.com']
  ].map((emailInfo) => {
    return {
      type: 'group',
      label: emailInfo[0],
      key: emailInfo[0],
      children: [valueRef.value.split('@')[0] + emailInfo[1]]
    }
  })
})
</script>

<template>
  <n-auto-complete
    v-model:value="value"
    :options="options"
    placeholder="邮箱"
  />
</template>
```

### 自定义输入元素

你可以替换 AutoComplete 的输入元素。

```vue
<script lang="ts" setup>
import { computed, ref } from 'vue'

const valueRef = ref('')
const value = valueRef
const options = computed(() => {
  return ['@gmail.com', '@163.com', '@qq.com'].map((suffix) => {
    const prefix = valueRef.value.split('@')[0]
    return {
      label: prefix + suffix,
      value: prefix + suffix
    }
  })
})
</script>

<template>
  <n-auto-complete v-model:value="value" :options="options">
    <template
      #default="{ handleInput, handleBlur, handleFocus, value: slotValue }"
    >
      <n-input
        type="textarea"
        :value="slotValue"
        placeholder="邮箱"
        @input="handleInput"
        @focus="handleFocus"
        @blur="handleBlur"
      />
    </template>
  </n-auto-complete>
</template>
```

### 选择后的动作

在选中选项后清除内容或者选择后 Blur。

```vue
<script lang="ts" setup>
import { computed, ref } from 'vue'

const valueRef = ref('')
const value = valueRef
const options = computed(() => {
  return ['@gmail.com', '@163.com', '@qq.com'].map((suffix) => {
    const value = valueRef.value === null ? '' : valueRef.value
    const prefix = value.split('@')[0]
    return {
      label: prefix + suffix,
      value: prefix + suffix
    }
  })
})
</script>

<template>
  <n-space vertical>
    <n-auto-complete
      v-model:value="value"
      :options="options"
      clear-after-select
      placeholder="选择后清空"
    />
    <n-auto-complete
      v-model:value="value"
      :options="options"
      blur-after-select
      placeholder="选择后 Blur"
    />
  </n-space>
</template>
```

### 是否显示菜单

你可以根据输入的值来决定是否显示菜单

```vue
<script lang="ts" setup>
import { computed, ref } from 'vue'

const valueRef = ref('')
const value = valueRef
const options = computed(() => {
  return ['@gmail.com', '@163.com', '@qq.com'].map((suffix) => {
    const prefix = valueRef.value.split('@')[0]
    return {
      label: prefix + suffix,
      value: prefix + suffix
    }
  })
})
function getShow(value: string) {
  if (value === 'a') {
    return true
  }
  return false
}
</script>

<template>
  <n-auto-complete
    v-model:value="value"
    :options="options"
    placeholder="输入 a 显示菜单"
    :get-show="getShow"
  />
</template>
```

### 自定义渲染

使用 `render-label` 自定义选项内容。

```vue
<script lang="ts" setup>
import type { SelectOption } from 'naive-ui'
import type { VNodeChild } from 'vue'
import { NTag } from 'naive-ui'
import { computed, h, ref } from 'vue'

const valueRef = ref('')
const value = valueRef
function renderLabel(option: SelectOption): VNodeChild {
  return [
    option.label as string,
    ' ',
    h(NTag, { size: 'small', type: 'info' }, { default: () => 'Email' })
  ]
}
const options = computed(() => {
  return ['@gmail.com', '@163.com', '@qq.com'].map((suffix) => {
    const prefix = valueRef.value.split('@')[0]
    return {
      label: prefix + suffix,
      value: prefix + suffix
    }
  })
})
</script>

<template>
  <n-auto-complete
    v-model:value="value"
    :options="options"
    placeholder="邮箱"
    :render-label="renderLabel"
  />
</template>
```

### 验证状态

输入的验证状态可以脱离表单使用。

```vue
<template>
  <n-space vertical>
    <n-auto-complete status="warning" placeholder="" />
    <n-auto-complete status="error" placeholder="" />
  </n-space>
</template>
```

### 追加模式

在选中选项后追加到输入框中，而不是直接覆盖，配合 get-show 使用。

```vue
<script lang="ts" setup>
import { computed, ref } from 'vue'

const valueRef = ref('')
const appendValueRef = ref('')
const value = valueRef
const options = computed(() => {
  return ['@gmail.com', '@163.com', '@qq.com'].map((suffix) => {
    const value = valueRef.value === null ? '' : valueRef.value
    const prefix = value.split('@')[0]
    return {
      label: prefix + suffix,
      value: prefix + suffix
    }
  })
})
const appendValue = appendValueRef
const appendOptions = computed(() => {
  return ['gmail.com', '163.com', 'qq.com'].map((suffix) => {
    return {
      label: suffix,
      value: suffix
    }
  })
})
function getShow(value: string) {
  if (value.endsWith('@')) {
    return true
  }
  return false
}
</script>

<template>
  <n-space vertical>
    <n-auto-complete
      v-model:value="value"
      :options="options"
      :append="false"
      placeholder="选择后覆盖"
    />
    <n-auto-complete
      v-model:value="appendValue"
      :options="appendOptions"
      :append="true"
      :get-show="getShow"
      placeholder="配合 get-show 选择后追加"
    />
  </n-space>
</template>
```

## API

### AutoComplete Props

| 名称 | 类型 | 默认值 | 说明 | 版本 |
| --- | --- | --- | --- | --- |
| append | `boolean` | `false` | 选中后是否追加 | 2.38.0 |
| blur-after-select | `boolean` | `false` | 选中后是否 blur |  |
| bordered | `boolean` | `undefined` | 是否显示输入框边框 |  |
| clear-after-select | `boolean` | `false` | 选中后是否清空 |  |
| clearable | `boolean` | `false` | 自动填充是否支持可清除 |  |
| default-value | `string` | `null` | 自动填充的默认值 |  |
| disabled | `boolean` | `false` | 自动填充是否禁用 |  |
| get-show | `(value: string) => boolean` | `undefined` | 根据输入值在聚焦的状态中决定是否显示菜单 |  |
| input-props | `InputHTMLAttributes` | `undefined` | 自动填充中 input 元素的属性 |  |
| loading | `boolean` | `false` | 是否展示加载状态 |  |
| menu-props | `HTMLAttributes` | `undefined` | 菜单的 DOM 属性 | 2.32.2 |
| options | `Array<string \| AutoCompleteOption \| AutoCompleteGroupOption>` | `[]` | 自动填充的自定义选项 |  |
| placeholder | `string` | `'请输入'` | 自动填充的提示信息 |  |
| placement | `'top-start' \| 'top' \| 'top-end' \| 'right-start' \| 'right' \| 'right-end' \| 'bottom-start' \| 'bottom' \| 'bottom-end' \| 'left-start' \| 'left' \| 'left-end'` | `'bottom-start'` | 自动填充的弹出位置 | 2.25.0 |
| render-label | `(option: SelectOption \| SelectGroupOption, selected: boolean) => VNodeChild` | `undefined` | 选项标签渲染函数 | 2.24.0 |
| render-option | `(info: { node: VNode, option: SelectOption \| SelectGroupOption, selected: boolean }) => VNodeChild` | `undefined` | 选项的渲染函数 | 2.24.0 |
| scrollbar-props | `ScrollbarProps` | `undefined` | See [Scrollbar props](https://www.naiveui.com/zh-CN/components/scrollbar.md#Scrollbar-Props) | 2.44.0 |
| show-empty | `boolean` | `false` | 在没有选项的时候是否展示菜单 | 2.37.1 |
| size | `'small' \| 'medium' \| 'large'` | `'medium'` | 自动填充的尺寸大小 |  |
| status | `'success' \| 'warning' \| 'error'` | `undefined` | 验证状态 | 2.27.0 |
| to | `string \| HTMLElement \| false` | `body` | 菜单的容器节点，`false` 会待在原地 |  |
| value | `string` | `undefined` | 自动填充的数据用户可控 |  |
| z-index | `number` | `undefined` | 菜单的 z-index |  |
| on-blur | `(event: FocusEvent) => void` | `undefined` | blur 时触发的回调函数 |  |
| on-focus | `(event: FocusEvent) => void` | `undefined` | focus 时触发的回调函数 |  |
| on-select | `(value: string) => void` | `undefined` | select 选中时触发的回调函数 |  |
| on-update:value | `(value: string \| null) => void` | `undefined` | 可控数据更新时触发的回调函数 |  |

#### AutoCompleteOption Properties

| 名称     | 类型      | 介绍            |
| -------- | --------- | --------------- |
| disabled | `boolean` | 是否禁用        |
| label    | `string`  | 显示的 label 值 |
| value    | `string`  | 需要唯一        |

#### AutoCompleteGroupOption Properties

| 名称 | 类型 | 介绍 |
| --- | --- | --- |
| children | `Array<string \| AutoCompleteOption>` | AutoCompleteGroupOption 的 children 项 |
| label | `string` | AutoCompleteGroupOption 的名字 |
| key | `string \| number` | AutoCompleteGroupOption 的 key |
| type | `'group'` | AutoCompleteGroupOption 的类型 |

### AutoComplete Slots

| 名称 | 参数 | 说明 | 版本 |
| --- | --- | --- | --- |
| default | `(options: { handleInput: (value: string) => void, handleFocus: function, handleBlur: function, value: string, theme: string \| null })` | 自定义输入元素，由用户填充 |  |
| empty | `()` | 菜单为空时候的内容 | 2.37.1 |
| prefix | `()` | 输入框头部内容 |  |
| suffix | `()` | 输入框尾部内容 |  |

### AutoComplete Methods

| 名称  | 类型         | 说明             | 版本   |
| ----- | ------------ | ---------------- | ------ |
| blur  | `() => void` | Blur input 元素  | 2.26.2 |
| focus | `() => void` | Focus input 元素 | 2.26.2 |

---

<!-- Source: https://www.naiveui.com/zh-CN/components/cascader.md -->

