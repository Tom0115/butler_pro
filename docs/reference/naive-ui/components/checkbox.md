# 复选框 Checkbox

哟，哟，Check it out。

## 演示

### 基础用法

```vue
<script lang="ts" setup>
import { ref } from 'vue'

const value = ref(false)
const disabled = ref(true)
</script>

<template>
  <n-space item-style="display: flex;" align="center">
    <n-checkbox v-model:checked="value">
      复选框
    </n-checkbox>
    <n-checkbox v-model:checked="value" />
    <n-checkbox v-model:checked="value" :disabled="disabled">
      复选框
    </n-checkbox>
    <n-button size="small" @click="disabled = !disabled">
      禁用
    </n-button>
  </n-space>
</template>
```

### 尺寸

```vue
<template>
  <n-space item-style="display: flex;" align="center">
    <n-checkbox size="small" label="小" />
    <n-checkbox size="medium" label="中" />
    <n-checkbox size="large" label="大" />
  </n-space>
</template>
```

### 选项组

```vue
<script lang="ts" setup>
import { ref } from 'vue'

const cities = ref(null)
</script>

<template>
  <n-checkbox-group v-model:value="cities">
    <n-space item-style="display: flex;">
      <n-checkbox value="Beijing" label="北京" />
      <n-checkbox value="Shanghai" label="上海" />
      <n-checkbox value="Guangzhou" label="广州" />
      <n-checkbox value="Shenzhen" label="深圳" />
    </n-space>
  </n-checkbox-group>
</template>
```

### 使用 Options

通过 `options` 属性直接传入选项数据，也可以通过 `label-field` 和 `value-field` 自定义字段名。

```vue
<script lang="ts" setup>
import { ref } from 'vue'

const value = ref<Array<string | number> | null>(null)
const options = [
  { label: '北京', value: 'Beijing' },
  { label: '上海', value: 'Shanghai' },
  { label: '广州', value: 'Guangzhou' },
  { label: '深圳', value: 'Shenzhen', disabled: true }
]

const customFieldValue = ref<Array<string | number> | null>(null)
const customFieldOptions = [
  { name: '苹果', id: 1 },
  { name: '香蕉', id: 2 },
  { name: '橘子', id: 3 }
]
</script>

<template>
  <n-space vertical>
    <n-checkbox-group v-model:value="value" :options="options" />
    <n-checkbox-group
      v-model:value="customFieldValue"
      :options="customFieldOptions"
      label-field="name"
      value-field="id"
    />
  </n-space>
</template>
```

### 栅格

和栅格一起使用。

```vue
<template>
  <n-checkbox-group>
    <n-grid :y-gap="8" :cols="2">
      <n-gi>
        <n-checkbox value="Pushes Open" label="推开" />
      </n-gi>
      <n-gi>
        <n-checkbox value="The Window" label="窗户" />
      </n-gi>
      <n-gi>
        <n-checkbox value="And Raises" label="举起" />
      </n-gi>
      <n-gi>
        <n-checkbox value="The Spyglass" label="望远镜" />
      </n-gi>
    </n-grid>
  </n-checkbox-group>
</template>
```

### 部分选中

```vue
<script lang="ts" setup>
import { ref } from 'vue'

const value = ref(false)
const indeterminate = ref(false)
</script>

<template>
  <n-space item-style="display: flex;" align="center">
    <n-checkbox v-model:checked="value" :indeterminate="indeterminate">
      复选框
    </n-checkbox>
    <n-checkbox v-model:checked="value" :indeterminate="indeterminate" />
    <n-checkbox
      v-model:checked="value"
      :indeterminate="indeterminate"
      disabled
    />
    <n-switch v-model:value="value">
      <template #checked>
        选中
      </template>
      <template #unchecked>
        没选中
      </template>
    </n-switch>
    <n-switch v-model:value="indeterminate">
      <template #checked>
        部分选中
      </template>
      <template #unchecked>
        非部分选中
      </template>
    </n-switch>
  </n-space>
</template>
```

### 受控状态

```vue
<script lang="ts" setup>
import { ref } from 'vue'

const value = ref(false)
</script>

<template>
  <n-space align="center" item-style="display: flex;">
    <n-checkbox :checked="value">
      复选框
    </n-checkbox>
    <n-switch v-model:value="value" />
  </n-space>
</template>
```

### 事件

```vue
<script lang="ts" setup>
import { useMessage } from 'naive-ui'
import { ref } from 'vue'

const checkedRef = ref(false)
const citiesRef = ref<(string | number)[] | null>(null)
const message = useMessage()

function handleCheckedChange(checked: boolean) {
  checkedRef.value = checked
  message.info(JSON.stringify(checked))
}

function handleUpdateValue(value: (string | number)[]) {
  citiesRef.value = value
  message.info(JSON.stringify(value))
}
</script>

<template>
  <n-space item-style="display: flex;" vertical>
    <n-checkbox
      :checked="checkedRef"
      label="事件"
      @update:checked="handleCheckedChange"
    />
    <n-checkbox-group :value="citiesRef" @update:value="handleUpdateValue">
      <n-space item-style="display: flex;" align="center">
        <n-checkbox value="Beijing" label="北京" />
        <n-checkbox value="Shanghai" label="上海" />
        <n-checkbox value="Guangzhou" label="广州" />
        <n-checkbox value="Shenzhen" label="深圳" />
      </n-space>
    </n-checkbox-group>
  </n-space>
</template>
```

### 自定义选中的值

使用 `checked-value` 和 `unchecked-value` 制定选中的值。

```vue
<script lang="ts" setup>
import { useMessage } from 'naive-ui'

const message = useMessage()
function handleUpdateChecked(value: boolean) {
  message.info(String(value))
}
</script>

<template>
  <n-checkbox
    checked-value="周末加班"
    unchecked-value="周末支持一下"
    @update:checked="handleUpdateChecked"
  >
    抉择时刻
  </n-checkbox>
</template>
```

### 手动 focus & blur

```vue
<script lang="ts" setup>
import type { CheckboxInst } from 'naive-ui'
import { ref } from 'vue'

const checkboxInstRef = ref<CheckboxInst | null>(null)

function handleClick() {
  checkboxInstRef.value?.focus()
  setTimeout(() => {
    checkboxInstRef.value?.blur()
  }, 1000)
}
</script>

<template>
  <n-space item-style="display: flex; align-items: center;">
    <n-button @click="handleClick">
      聚焦，一秒后失效
    </n-button>
    <n-checkbox ref="checkboxInstRef" />
  </n-space>
</template>
```

## API

### Checkbox Props

| 名称 | 类型 | 默认值 | 说明 |
| --- | --- | --- | --- |
| checked | `boolean` | `false` | 受控状态下是否选中 |
| checked-value | `string \| boolean \| number` | `true` | 选中时对应的值 |
| default-checked | `boolean` | `false` | 非受控模式下默认是否选中 |
| disabled | `boolean` | `false` | 是否禁用 |
| focusable | `boolean` | `true` | 是否可被 focus |
| indeterminate | `boolean` | `false` | 是否部分选中 |
| label | `string` | `undefined` | Checkbox 的标签 |
| size | `'small' \| 'medium' \| 'large'` | `'medium'` | 组件尺寸 |
| unchecked-value | `string \| boolean \| number` | `false` | 未选中时对应的值 |
| value | `string \| number` | `undefined` | Checkbox 在 checkbox group 中使用的值 |
| on-update:checked | `(checked: boolean) => void` | `undefined` | 当 checked 改变时触发的回调函数 |

### CheckboxGroup Props

| 名称 | 类型 | 默认值 | 说明 | 版本 |
| --- | --- | --- | --- | --- |
| disabled | `boolean` | `false` | 选项组是否禁用 |  |
| default-value | `Array<string \| number>` | `null` | 选项组非受控模式下的默认值 |  |
| label-field | `string` | `'label'` | `options` 中选项标签的字段名 | 2.45.0 |
| max | `number` | `undefined` | 可被勾选的 checkbox 的最大数量 |  |
| min | `number` | `undefined` | 可被勾选的 checkbox 的最小数量 |  |
| options | `Array<{ label?: string, value: string \| number, disabled?: boolean }>` | `undefined` | 配置选项内容，设置后默认插槽不生效 | 2.45.0 |
| value | `Array<string \| number> \| null` | `undefined` | 选项组受控模式下的值 |  |
| value-field | `string` | `'value'` | `options` 中选项值的字段名 | 2.45.0 |
| on-update:value | `(value: (string \| number)[], meta: { actionType: 'check' \| 'uncheck', value: string \| number }) => void` | `undefined` | 选项组的值改变时的回调 | `meta` 2.32.0 |

### Checkbox Slots

| 名称    | 参数 | 说明                |
| ------- | ---- | ------------------- |
| default | `()` | Checkbox 的标签内容 |

### CheckboxGroup Slots

| 名称    | 参数 | 说明                 |
| ------- | ---- | -------------------- |
| default | `()` | CheckboxGroup 的内容 |

### Checkbox Methods

| 名称  | 类型         | 说明 | 版本   |
| ----- | ------------ | ---- | ------ |
| focus | `() => void` | 聚焦 | 2.24.2 |
| blur  | `() => void` | 失焦 | 2.24.2 |

---

<!-- Source: https://www.naiveui.com/zh-CN/components/date-picker.md -->

