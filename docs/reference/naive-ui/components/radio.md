# 单选 Radio

我还小的时候，很喜欢听收音机，比如 FM 106.8 或者 FM 92.1。

## 演示

### 基础用法

```vue
<script lang="ts" setup>
import { ref } from 'vue'

const checkedValueRef = ref<string | null>(null)
const disabled = ref(true)
const checkedValue = checkedValueRef

function handleChange(e: Event) {
  checkedValueRef.value = (e.target as HTMLInputElement).value
}
</script>

<template>
  <n-space>
    <n-radio
      :checked="checkedValue === 'Definitely Maybe'"
      value="Definitely Maybe"
      name="basic-demo"
      @change="handleChange"
    >
      Definitely Maybe
    </n-radio>
    <n-radio
      :checked="checkedValue === 'Be Here Now'"
      value="Be Here Now"
      name="basic-demo"
      @change="handleChange"
    >
      Be Here Now
    </n-radio>
    <n-radio
      :checked="checkedValue === 'Be Here Now'"
      value="Be Here Now"
      :disabled="disabled"
      name="basic-demo"
      label=" Be Here Now"
      @change="handleChange"
    />
    <n-switch v-model:value="disabled" />
  </n-space>
</template>
```

### 选项组

一个选项组看起来就挺舒服。

```vue
<script lang="ts" setup>
import { ref } from 'vue'

const value = ref(null)
const songs = [
  {
    value: 'Rock\'n\'Roll Star',
    label: 'Rock\'n\'Roll Star'
  },
  {
    value: 'Shakermaker',
    label: 'Shakermaker'
  },
  {
    value: 'Live Forever',
    label: 'Live Forever'
  },
  {
    value: 'Up in the Sky',
    label: 'Up in the Sky'
  },
  {
    value: '...',
    label: '...'
  }
].map((s) => {
  s.value = s.value.toLowerCase()
  return s
})
</script>

<template>
  <n-radio-group v-model:value="value" name="radiogroup">
    <n-space>
      <n-radio v-for="song in songs" :key="song.value" :value="song.value">
        {{ song.label }}
      </n-radio>
    </n-space>
  </n-radio-group>
</template>
```

### 使用 Options

通过 `options` 属性直接传入选项数据，也可以通过 `label-field` 和 `value-field` 自定义字段名。

```vue
<script lang="ts" setup>
import { ref } from 'vue'

const value = ref<string | number | boolean | null>(null)
const options = [
  { label: '北京', value: 'Beijing' },
  { label: '上海', value: 'Shanghai' },
  { label: '广州', value: 'Guangzhou' },
  { label: '深圳', value: 'Shenzhen', disabled: true }
]

const customFieldValue = ref<string | number | boolean | null>(null)
const customFieldOptions = [
  { name: '苹果', id: 1 },
  { name: '香蕉', id: 2 },
  { name: '橘子', id: 3 }
]
</script>

<template>
  <n-space vertical>
    <n-radio-group v-model:value="value" :options="options" />
    <n-radio-group
      v-model:value="customFieldValue"
      :options="customFieldOptions"
      label-field="name"
      value-field="id"
    />
  </n-space>
</template>
```

### 按钮组

有的时候用按钮显得更优雅一点。

```vue
<script lang="ts" setup>
import { ref } from 'vue'

const value = ref(null)
const disabled2 = ref(false)
const disabled1 = ref(false)
const songs = [
  {
    value: 'Rock\'n\'Roll Star',
    label: 'Rock\'n\'Roll Star'
  },
  {
    value: 'Shakermaker',
    label: 'Shakermaker'
  },
  {
    value: 'Live Forever',
    label: 'Live Forever'
  },
  {
    value: 'Up in the Sky',
    label: 'Up in the Sky'
  },
  {
    value: '...',
    label: '...'
  }
].map((s) => {
  s.value = s.value.toLowerCase()
  return s
})
</script>

<template>
  <n-space vertical>
    <n-radio-group v-model:value="value" name="radiobuttongroup1">
      <n-radio-button
        v-for="song in songs"
        :key="song.value"
        :value="song.value"
        :disabled="
          (song.label === 'Live Forever' && disabled1)
            || (song.label === 'Shakermaker' && disabled2)
        "
        :label="song.label"
      />
    </n-radio-group>
    <n-space>
      <n-checkbox v-model:checked="disabled2" style="margin-right: 12px">
        禁用 Shakemaker
      </n-checkbox>
      <n-checkbox v-model:checked="disabled1">
        禁用 Live Forever
      </n-checkbox>
    </n-space>
  </n-space>
</template>
```

### 尺寸

任君挑选。

```vue
<script lang="ts" setup>
import { ref } from 'vue'

const value = ref(null)
const disabled2 = ref(false)
const disabled1 = ref(false)
const songs = [
  {
    value: 'Rock\'n\'Roll Star',
    label: 'Rock\'n\'Roll Star'
  },
  {
    value: 'Shakermaker',
    label: 'Shakermaker'
  },
  {
    value: 'Live Forever',
    label: 'Live Forever'
  },
  {
    value: 'Up in the Sky',
    label: 'Up in the Sky'
  },
  {
    value: '...',
    label: '...'
  }
].map((s) => {
  s.value = s.value.toLowerCase()
  return s
})
</script>

<template>
  <n-space vertical>
    <n-radio-group v-model:value="value" name="radiobuttongroup2" size="medium">
      <n-radio-button
        v-for="song in songs"
        :key="song.value"
        :value="song.value"
        :disabled="
          (song.label === 'Live Forever' && disabled1)
            || (song.label === 'Shakermaker' && disabled2)
        "
      >
        {{ song.label }}
      </n-radio-button>
    </n-radio-group>
    <n-radio-group v-model:value="value" name="radiobuttongroup3" size="large">
      <n-radio-button
        v-for="song in songs"
        :key="song.value"
        :value="song.value"
        :disabled="
          (song.label === 'Live Forever' && disabled1)
            || (song.label === 'Shakermaker' && disabled2)
        "
      >
        {{ song.label }}
      </n-radio-button>
    </n-radio-group>
    <n-space>
      <n-checkbox v-model:checked="disabled2" style="margin-right: 12px">
        禁用 Shakemaker
      </n-checkbox>
      <n-checkbox v-model:checked="disabled1">
        禁用 Live Forever
      </n-checkbox>
    </n-space>
  </n-space>
</template>
```

## API

### Radio Props, RadioButton Props

| 名称 | 类型 | 默认值 | 说明 | 版本 |
| --- | --- | --- | --- | --- |
| checked | `boolean` | `undefined` | 选中状态 |  |
| default-checked | `boolean` | `false` | 默认选中的状态 |  |
| disabled | `boolean` | `false` | 禁用状态 |  |
| label | `string` | `undefined` | 标签 | 2.28.0 |
| name | `string` | `undefined` | 单选按钮 radio 元素的 name 属性。如果没有设定会使用 `n-radio-group` 的 `name` |  |
| size | `'small' \| 'medium' \| 'large'` | `'medium'` | 大小 |  |
| value | `string \| number \| boolean` | `'on'` | 选中的值 | `boolean` 2.33.0 |
| on-update:checked | `(checked: boolean) => void` | `undefined` | 发生变化时触发的回调方法 |  |

### RadioGroup Props

| 名称 | 类型 | 默认值 | 说明 | 版本 |
| --- | --- | --- | --- | --- |
| disabled | `boolean` | `false` | 禁用状态 |  |
| default-value | `string \| number \| boolean \| null` | `null` | 默认选中的值 |  |
| label-field | `string` | `'label'` | `options` 中选项标签的字段名 | 2.45.0 |
| name | `string` | `undefined` | 选项组内部 radio 元素的 name 属性 |  |
| options | `Array<{ label?: string, value: string \| number \| boolean, disabled?: boolean }>` | `undefined` | 配置选项内容，设置后默认插槽不生效 | 2.45.0 |
| size | `'small' \| 'medium' \| 'large'` | `'medium'` | 大小 |  |
| value | `string \| number \| boolean \| null` | `null` | 选中的值 |  |
| value-field | `string` | `'value'` | `options` 中选项值的字段名 | 2.45.0 |
| on-update:value | `(value: string \| number \| boolean) => void` | `undefined` | 发生变化时触发的回调方法 |  |

---

<!-- Source: https://www.naiveui.com/zh-CN/components/rate.md -->

