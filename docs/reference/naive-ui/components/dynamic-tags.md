# 动态标签 Dynamic Tags

把标签变得可以输入。

## 演示

### 基础用法

```vue
<script lang="ts" setup>
import { ref } from 'vue'

const tags = ref(['教师', '程序员'])
</script>

<template>
  <n-dynamic-tags v-model:value="tags" />
</template>
```

### 最大标签数量

```vue
<script lang="ts" setup>
import { ref } from 'vue'

const tags = ref(['教师', '程序员'])
</script>

<template>
  <n-dynamic-tags v-model:value="tags" :max="3" />
</template>
```

### 在表单中使用

```vue
<script lang="ts" setup>
import { ref } from 'vue'

const model = ref({
  tags: ['教师', '程序员']
})

const rules = {
  tags: {
    trigger: ['change'],
    validator(rule: unknown, value: string[]) {
      if (value.length >= 5)
        return new Error('不得超过四个标签')
      return true
    }
  }
}
</script>

<template>
  <n-form :model="model" :rules="rules">
    <n-form-item path="tags" :show-label="false">
      <n-dynamic-tags v-model:value="model.tags" />
    </n-form-item>
  </n-form>
</template>
```

### 自定义输入或触发元素

你可以替换 `dynamic-tags` 的输入或触发元素。

```vue
<script lang="ts" setup>
import type { AutoCompleteInst } from 'naive-ui'
import { Add } from '@vicons/ionicons5'
import { computed, nextTick, ref, watch } from 'vue'

const autoCompleteInstRef = ref<AutoCompleteInst | null>(null)
watch(autoCompleteInstRef, (value) => {
  if (value)
    nextTick(() => value.focus())
})

const inputValue = ref('')
const options = computed(() => {
  if (inputValue.value === null) {
    return []
  }
  const prefix = inputValue.value.split('@')[0]
  const inputSuffix = inputValue.value.split('@')[1]
  if (inputSuffix) {
    return [
      {
        label: `${prefix}@${inputSuffix}`,
        value: `${prefix}@${inputSuffix}`
      }
    ]
  }
  return ['@gmail.com', '@163.com', '@qq.com'].map((suffix) => {
    return {
      label: prefix + suffix,
      value: prefix + suffix
    }
  })
})

const tags = ref(['教师', '程序员'])
</script>

<template>
  <n-dynamic-tags v-model:value="tags" :max="3">
    <template #input="{ submit, deactivate }">
      <n-auto-complete
        ref="autoCompleteInstRef"
        v-model:value="inputValue"
        size="small"
        :options="options"
        placeholder="邮箱"
        :clear-after-select="true"
        @select="submit($event)"
        @blur="deactivate"
      />
    </template>
    <template #trigger="{ activate, disabled }">
      <n-button
        size="small"
        type="primary"
        dashed
        :disabled="disabled"
        @click="activate()"
      >
        <template #icon>
          <n-icon>
            <Add />
          </n-icon>
        </template>
        添加
      </n-button>
    </template>
  </n-dynamic-tags>
</template>
```

### 自定义渲染每一个 tag

```vue
<script lang="ts" setup>
import { NTag } from 'naive-ui'
import { h, ref } from 'vue'

const tags = ref(['教师', '程序员'])

function renderTag(tag: string, index: number) {
  return h(
    NTag,
    {
      type: index < 3 ? 'success' : 'error',
      disabled: index > 3,
      closable: true,
      onClose: () => {
        tags.value.splice(index, 1)
      }
    },
    {
      default: () => tag
    }
  )
}
</script>

<template>
  <n-dynamic-tags v-model:value="tags" :render-tag="renderTag" />
</template>
```

### 使用对象格式的值

你可以配置 `@create` 来产生 `{ label, value }` 格式的值，注意不要和 `string` 类型混用。

```vue
<script lang="ts" setup>
import { ref } from 'vue'

const value = ref([
  { label: '你没见过不等于没有', value: 'hello world 1' },
  {
    label: '不要给自己设限',
    value: 'hello world 2'
  },
  {
    label: '不要说连升两级',
    value: 'hello world 3'
  },
  {
    label: '直接升到 CEO 都是有可能的',
    value: 'hello world 4'
  }
])

function onCreate(label: string) {
  return {
    label,
    value: `v${label}`
  }
}
</script>

<template>
  <n-dynamic-tags v-model:value="value" @create="onCreate" />
</template>
```

### 自定义创建逻辑

使用 `on-create` 属性控制创建标签的逻辑。

```vue
<script lang="ts" setup>
function handleCreate(label: string) {
  return (
    {
      0: '赋能',
      1: '打通',
      2: '闭环'
    }[Math.floor(Math.random() * 3)] + label
  )
}
</script>

<template>
  <n-dynamic-tags @create="handleCreate" />
</template>
```

## API

### DynamicTags Props

| 名称 | 类型 | 默认值 | 说明 | 版本 |
| --- | --- | --- | --- | --- |
| closable | `boolean` | `true` | 是否可关闭 |  |
| color | `{ color?: string, borderColor?: string, textColor?: string }` | `undefined` | 标签颜色，设置该项后 `type` 无效 |  |
| default-value | `string[] \| Array<{ label: string, value: string }>` | `[]` | 非受控模式下的默认值 |  |
| disabled | `boolean` | `false` | 是否禁用 |  |
| input-props | `InputProps` | `undefined` | 内部 `n-input` 组件的属性 | 2.25.0 |
| input-class | `string` | `undefined` | 自定义输入框的类名 | 2.36.0 |
| input-style | `string \| Object` | `undefined` | 自定义输入框的样式 |  |
| max | `number` | `undefined` | tag 的最大数量 |  |
| round | `boolean` | `false` | 是否圆角 |  |
| render-tag | `((tag: string, index: number) => VNodeChild) \| ((tag: { label: string, value: string }, index: number) => VNodeChild)` | `undefined` | 自定义渲染 tag | 2.27.0 |
| size | `'small' \| 'medium' \| 'large'` | `'medium'` | 尺寸大小 |  |
| tag-class | `string` | `undefined` | 自定义标签的类名 | 2.36.0 |
| tag-style | `string \| Object` | `undefined` | 自定义标签的样式 |  |
| type | `'default' \| 'primary' \| 'info' \| 'success' \| 'warning' \| 'error'` | `'default'` | 标签类型 |  |
| value | `string[] \| Array<{ label: string, value: string }>` | `undefined` | 受控模式下的值 |  |
| on-create | `((label: string) => string) \| ((label: string) => ({ label: string, value: string }))` | `label => label` | 根据输入的值创造对应的选项 | 2.30.4 |
| on-update:value | `((value: string[]) => void) \| ((value: DynamicTagsOption[]) => void)` | `undefined` | 组件值发生变化时的回调 |  |

#### DynamicTagsOption Type

```ts
export interface DynamicTagsOption {
  label: string
  value: string
}
```

### DynamicTags Slots

| 名称 | 参数 | 说明 | 版本 |
| --- | --- | --- | --- |
| input | `(info: { submit: (value: any) => void, deactivate: () => void })` | 自定义输入元素，由用户填充 | `deactivate` 2.26.2 |
| trigger | `(info: { activate: () => void, disabled: boolean })` | 触发输入标签的组件或元素 |  |

---

<!-- Source: https://www.naiveui.com/zh-CN/components/form.md -->

