# 弹出选择 Popselect

如果你想选择一些数据，还不想看到那个框子，可以使用 Popselect。

## 演示

### 基础用法

```vue
<script lang="ts" setup>
import { ref } from 'vue'

const value = ref('Drive My Car')
const options = [
  {
    label: 'Drive My Car',
    value: 'Drive My Car'
  },
  {
    label: 'Norwegian Wood',
    value: 'Norwegian Wood'
  },
  {
    label: 'You Won\'t See',
    value: 'You Won\'t See',
    disabled: true
  },
  {
    label: 'Nowhere Man',
    value: 'Nowhere Man'
  },
  {
    label: 'Think For Yourself',
    value: 'Think For Yourself'
  },
  {
    label: 'The Word',
    value: 'The Word'
  },
  {
    label: 'Michelle',
    value: 'Michelle',
    disabled: true
  },
  {
    label: 'What goes on',
    value: 'What goes on'
  },
  {
    label: 'Girl',
    value: 'Girl'
  },
  {
    label: 'I\'m looking through you',
    value: 'I\'m looking through you'
  },
  {
    label: 'In My Life',
    value: 'In My Life'
  },
  {
    label: 'Wait',
    value: 'Wait'
  }
]
</script>

<template>
  <n-popselect v-model:value="value" :options="options" trigger="click">
    <n-button>{{ value || '弹出选择' }}</n-button>
  </n-popselect>
</template>
```

### 尺寸

```vue
<script lang="ts" setup>
import { ref } from 'vue'

const value = ref('Drive My Car')
const options = [
  {
    label: 'Drive My Car',
    value: 'Drive My Car'
  },
  {
    label: 'Norwegian Wood',
    value: 'Norwegian Wood'
  },
  {
    label: 'You Won\'t See',
    value: 'You Won\'t See',
    disabled: true
  },
  {
    label: 'Nowhere Man',
    value: 'Nowhere Man'
  },
  {
    label: 'Think For Yourself',
    value: 'Think For Yourself'
  },
  {
    label: 'The Word',
    value: 'The Word'
  },
  {
    label: 'Michelle',
    value: 'Michelle',
    disabled: true
  },
  {
    label: 'What goes on',
    value: 'What goes on'
  },
  {
    label: 'Girl',
    value: 'Girl'
  },
  {
    label: 'I\'m looking through you',
    value: 'I\'m looking through you'
  },
  {
    label: 'In My Life',
    value: 'In My Life'
  },
  {
    label: 'Wait',
    value: 'Wait'
  }
]
</script>

<template>
  <n-space>
    <n-popselect v-model:value="value" :options="options" size="medium">
      <n-button>
        {{ value || 'Popselect' }}
      </n-button>
    </n-popselect>
    <n-popselect v-model:value="value" :options="options" size="large">
      <n-button>{{ value || 'Popselect' }}</n-button>
    </n-popselect>
  </n-space>
</template>
```

### 让它滚动

```vue
<script lang="ts" setup>
import { ref } from 'vue'

const value = ref('Drive My Car')
const options = [
  {
    label: 'Drive My Car',
    value: 'Drive My Car'
  },
  {
    label: 'Norwegian Wood',
    value: 'Norwegian Wood'
  },
  {
    label: 'You Won\'t See',
    value: 'You Won\'t See',
    disabled: true
  },
  {
    label: 'Nowhere Man',
    value: 'Nowhere Man'
  },
  {
    label: 'Think For Yourself',
    value: 'Think For Yourself'
  },
  {
    label: 'The Word',
    value: 'The Word'
  },
  {
    label: 'Michelle',
    value: 'Michelle',
    disabled: true
  },
  {
    label: 'What goes on',
    value: 'What goes on'
  },
  {
    label: 'Girl',
    value: 'Girl'
  },
  {
    label: 'I\'m looking through you',
    value: 'I\'m looking through you'
  },
  {
    label: 'In My Life',
    value: 'In My Life'
  },
  {
    label: 'Wait',
    value: 'Wait'
  }
]
</script>

<template>
  <n-popselect
    v-model:value="value"
    :options="options"
    size="medium"
    scrollable
  >
    <n-button style="margin-right: 8px">
      {{ value || 'Popselect' }}
    </n-button>
  </n-popselect>
</template>
```

### 多选

在弹出选择选中多个值。

```vue
<script lang="ts" setup>
import { ref } from 'vue'

const value = ref<string[] | null>(null)
const options = [
  {
    label: 'Go Let It Out',
    value: 'Go Let It Out'
  },
  {
    label: 'Who Feels Love?',
    value: 'Who Feels Love?'
  },
  {
    label: 'Sunday Morning Call',
    value: 'Sunday Morning Call',
    disabled: true
  },
  {
    label: 'Roll It Over',
    value: 'Roll It Over'
  }
]
</script>

<template>
  <n-popselect v-model:value="value" multiple :options="options">
    <n-button>
      {{ Array.isArray(value) && value.length ? value : '没了' }}
    </n-button>
  </n-popselect>
</template>
```

### 插槽

有人要在选择菜单里用插槽吗？

```vue
<script lang="ts" setup>
import { ref } from 'vue'

const value = ref('空的')
</script>

<template>
  <n-popselect v-model:value="value" :options="[]" trigger="click">
    <n-button>{{ value || '弹出选择' }}</n-button>
    <template #header>
      不知道放些什么
    </template>
    <template #empty>
      没啥看的，这里是空的
    </template>
    <template #action>
      如果你点开了这个例子，你可能需要它
    </template>
  </n-popselect>
</template>
```

## API

### Popselect Props

| 名称 | 类型 | 默认值 | 说明 | 版本 |
| --- | --- | --- | --- | --- |
| multiple | `boolean` | `false` | 是否为多选 |  |
| node-props | `(option: SelectOption \| SelectGroupOption) => object` | `undefined` | 选项的 DOM 属性生成函数 | 2.30.4 |
| options | `Array<SelectOption \| SelectGroupOption>` | `[]` | 配置选项内容，详情参考 [Select](https://www.naiveui.com/zh-CN/components/select.md#SelectOption-Properties) |  |
| scrollable | `boolean` | `false` | 选择菜单是否可滚动 |  |
| scrollbar-props | `ScrollbarProps` | `undefined` | 属性参考 [Scrollbar props](https://www.naiveui.com/zh-CN/components/scrollbar.md#Scrollbar-Props) | 2.44.0 |
| render-label | `(option: SelectOption \| SelectGroupOption) => VNodeChild` | `undefined` | 控制全部选项的渲染 |  |
| size | `'small' \| 'medium' \| 'large'` | `'medium'` | 组件尺寸 |  |
| value | `string \| number \| Array<string \| number> \| null` | `null` | 受控模式下的值 |  |
| virtual-scroll | `boolean` | `false` | 是否启用虚拟滚动 | 2.30.4 |
| on-update:value | `(value: string \| number \| Array<string \| number> \| null, option: SelectBaseOption \| null \| Array<SelectBaseOption>) => void` | `undefined` | 值更新的回调 |  |

对于 SelectOption & SelectGroupOption，参考 [Select](https://www.naiveui.com/zh-CN/components/select.md#SelectOption-Properties)

对于其他 props，参考 [Popover](https://www.naiveui.com/zh-CN/components/popover.md#Popover-Props)

### Popselect Slots

| 名称   | 参数 | 说明                | 版本   |
| ------ | ---- | ------------------- | ------ |
| header | `()` | 菜单头部区域的 slot | 2.36.0 |
| action | `()` | 菜单操作区域的 slot | 2.22.0 |
| empty  | `()` | 菜单无数据时的 slot | 2.22.0 |

---

<!-- Source: https://www.naiveui.com/zh-CN/components/progress.md -->

