# 动态录入 Dynamic Input

这个组件的名字改过很多次。

一开始它被造出来是为了输入环境变量。

如果你觉得这个组件和你预想差的太多，建议新写一个，大概率比调整这个简单。

## 演示

### 使用输入预设

默认状况下，`n-dynamic-input` 的预设是 `input`。

```vue
<script lang="ts" setup>
import { ref } from 'vue'

const value = ref(['', '', ''])
</script>

<template>
  <n-dynamic-input
    v-model:value="value"
    placeholder="请输入"
    :min="3"
    :max="6"
  />
  <pre>{{ JSON.stringify(value, null, 2) }}</pre>
</template>
```

### 使用键值对预设

```vue
<script lang="ts" setup>
import { ref } from 'vue'

const value = ref([
  {
    key: '',
    value: ''
  }
])
</script>

<template>
  <n-dynamic-input
    v-model:value="value"
    preset="pair"
    key-placeholder="环境变量名"
    value-placeholder="环境变量值"
  />
  <pre>{{ JSON.stringify(value, null, 2) }}</pre>
</template>
```

### 自定义内容

```vue
<script lang="ts" setup>
import { ref } from 'vue'

const customValue = ref([
  {
    isCheck: true,
    num: 1,
    string: '一个字符串'
  }
])

function onCreate() {
  return {
    isCheck: false,
    num: 1,
    string: '一个字符串'
  }
}
</script>

<template>
  <n-dynamic-input v-model:value="customValue" :on-create="onCreate">
    <template #create-button-default>
      随便搞点啥
    </template>
    <template #default="{ value }">
      <div style="display: flex; align-items: center; width: 100%">
        <n-checkbox
          v-model:checked="value.isCheck"
          style="margin-right: 12px"
        />
        <n-input-number
          v-model:value="value.num"
          style="margin-right: 12px; width: 160px"
        />
        <n-input v-model:value="value.string" type="text" />
      </div>
    </template>
  </n-dynamic-input>
  <pre>{{ JSON.stringify(customValue, null, 2) }}</pre>
</template>
```

### 在表单中使用

`n-dynamic-input` 并不能作为一个单独的表项检验，如果你需要检验 `n-dynamic-input` 里面的内容，可以在自定义内容中传入 `n-form-item` 来完成数据的检验。下面是一个完整的例子。

```vue
<script lang="ts" setup>
import { ref } from 'vue'

const dynamicInputRule = {
  trigger: 'input',
  validator(rule: unknown, value: string) {
    if (value.length >= 5)
      return new Error('最多输入四个字符')
    return true
  }
}

const model = ref({
  dynamicInputValue: [{ value: '', name: '' }]
})

function onCreate() {
  return {
    name: '',
    value: ''
  }
}
</script>

<template>
  <n-form :model="model">
    <n-dynamic-input
      v-model:value="model.dynamicInputValue"
      item-style="margin-bottom: 0;"
      :on-create="onCreate"
      #="{ index }"
    >
      <div style="display: flex">
        <!--
          通常，path 的变化会导致 form-item 验证内容或规则的改变，所以 naive-ui 会清理掉
          表项已有的验证信息。但是这个例子是个特殊情况，我们明确的知道，path 的改变不会导致
          form-item 验证内容和规则的变化，所以就 ignore-path-change
        -->
        <n-form-item
          ignore-path-change
          :show-label="false"
          :path="`dynamicInputValue[${index}].name`"
          :rule="dynamicInputRule"
        >
          <n-input
            v-model:value="model.dynamicInputValue[index].name"
            placeholder="Name"
            @keydown.enter.prevent
          />
          <!--
            由于在 input 元素里按回车会导致 form 里面的 button 被点击，所以阻止了默认行为
          -->
        </n-form-item>
        <div style="height: 34px; line-height: 34px; margin: 0 8px">
          =
        </div>
        <n-form-item
          ignore-path-change
          :show-label="false"
          :path="`dynamicInputValue[${index}].value`"
          :rule="dynamicInputRule"
        >
          <n-input
            v-model:value="model.dynamicInputValue[index].value"
            placeholder="Value"
            @keydown.enter.prevent
          />
        </n-form-item>
      </div>
    </n-dynamic-input>
  </n-form>
  <pre>{{ JSON.stringify(model.dynamicInputValue, null, 2) }}</pre>
</template>
```

### 显示排序按钮

```vue
<script lang="ts" setup>
import { ref } from 'vue'

const value = ref(['', '', ''])
</script>

<template>
  <n-dynamic-input
    v-model:value="value"
    show-sort-button
    placeholder="请输入"
  />
  <pre>{{ JSON.stringify(value, null, 2) }}</pre>
</template>
```

### 自定义操作

```vue
<script lang="ts" setup>
import {
  BagAddOutline as AddIcon,
  ChevronDownCircleOutline as DownIcon,
  BagRemoveOutline as RemoveIcon,
  ChevronUpCircleOutline as UpIcon
} from '@vicons/ionicons5'
import { ref } from 'vue'

const value = ref(['Vue', 'Vue3', 'React'])
</script>

<template>
  <n-dynamic-input
    v-model:value="value"
    placeholder="让知识来的更猛烈些"
    :min="3"
    :max="6"
  >
    <template #action="{ index, create, remove, move }">
      <n-space style="margin-left: 20px">
        <n-button @click="() => create(index)">
          <n-icon>
            <AddIcon />
          </n-icon>
        </n-button>
        <n-button disabled @click="() => remove(index)">
          <n-icon>
            <RemoveIcon />
          </n-icon>
        </n-button>
        <n-button @click="() => move('up', index)">
          <n-icon>
            <UpIcon />
          </n-icon>
        </n-button>
        <n-button @click="() => move('down', index)">
          <n-icon>
            <DownIcon />
          </n-icon>
        </n-button>
      </n-space>
    </template>
  </n-dynamic-input>
  <pre>{{ JSON.stringify(value, null, 2) }}</pre>
</template>
```

## API

### DynamicInput Props

| 名称 | 类型 | 默认值 | 说明 | 版本 |
| --- | --- | --- | --- | --- |
| create-button-props | `ButtonProps` | `undefined` | 新建项按钮的属性 | 2.25.0 |
| default-value | `unknown[]` | `[]` | 非受控模式下的默认值 |  |
| disabled | `boolean` | `false` | 是否禁用，对自定义内容无效 | 2.34.4 |
| item-class | `string` | `undefined` | 动态录入中每项的类名 | 2.36.0 |
| item-style | `string \| Object` | `undefined` | 动态录入中每项的样式 |  |
| key-field | `string` | `undefined` | 每一项的 key 值，会被用于列表渲染中 |  |
| min | `number` | `0` | 最少有几项内容 |  |
| max | `number` | `undefined` | 最多有几项内容 |  |
| preset | `'input' \| 'pair'` | `'input'` | 动态录入使用的预设，在不设定 `$slots.default` 的时候生效 |  |
| show-sort-button | `boolean` | `false` | 是否显示排序按钮 | 2.25.0 |
| value | `unknown[]` | `undefined` | 受控模式下的值 |  |
| on-create | `(index: number) => void` | `undefined` | 点击添加按钮时的回调，如果设定则返回值会被用作新添加的初始值。其中 `index` 是创建内容将要被放置到的位置对应的数组索引，从 1（第二项）开始计算 |  |
| on-remove | `(index: number) => void` | `undefined` | 点击第 index 项删除按钮的回调 |  |
| on-update:value | `(value: any) => void` | `undefined` | 组件值发生变化的回调 |  |

### DynamicInput Props(Input Preset)

| 名称        | 类型            | 默认值   | 说明                 |
| ----------- | --------------- | -------- | -------------------- |
| value       | `Array<string>` | required | Input 预设模式下的值 |
| placeholder | `string`        | `''`     | 每项的提示信息       |

### DynamicInput Props(Pair Preset)

| 名称 | 类型 | 默认值 | 说明 |
| --- | --- | --- | --- |
| value | `Array<{ key: string, value: string }>` | required | Pair 预设模式下的值 |
| key-placeholder | `string` | `''` | 每项的 `key` 的提示信息 |
| value-placeholder | `string` | `''` | 每项的 `value` 的提示信息 |

### DynamicInput Slots

| 名称 | 参数 | 说明 | 版本 |
| --- | --- | --- | --- |
| action | `(options: { value: any, index: number, create: (index: number) => void, remove: (index: number) => void, move: (type: 'up' \| 'down', index: number) => void })` | 自定义操作，其中 `value` 为该项对应的数组值，`index` 为该项对应的数组索引 | 2.34.4 |
| default | `(options: { value: any, index: number })` | 每一项的渲染方式，其中 `value` 为该项对应的数组值，`index` 为该项对应的数组索引 |  |
| create-button-default | `()` | 新建项按钮的内容 | 2.25.0 |
| create-button-icon | `()` | 新建项按钮的图标 | 2.25.0 |

---

<!-- Source: https://www.naiveui.com/zh-CN/components/dynamic-tags.md -->

