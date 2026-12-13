# 提及 Mention

一年多之前产品经理问我能不能搞这个东西，当时我让他们用多选凑活一下。

## 演示

### 基本用法

如果 `label` 是回调函数，输入匹配则会根据 `value` 进行匹配

```vue
<script lang="ts" setup>
import type { MentionOption } from 'naive-ui'
import type { VNodeChild } from 'vue'
import { TelescopeOutline } from '@vicons/ionicons5'
import { NIcon } from 'naive-ui'
import { h } from 'vue'

const options = [
  {
    label: '07akioni',
    value: '07akioni'
  },
  {
    label: 'star-kirby',
    value: 'star-kirby'
  },
  {
    label: '广东路',
    value: '广东路'
  },
  {
    label: (option: MentionOption): VNodeChild =>
      h('div', { style: 'display: flex; align-items: center;' }, [
        h(NIcon, {
          style: 'margin-right: 6px;',
          size: 18,
          component: TelescopeOutline
        }),
        option.value
      ]),
    value: '颐和园路5号'
  }
]
</script>

<template>
  <n-mention :options="options" default-value="@" />
</template>
```

### 文本区域

将 `type` 设为 `'textarea'`。

```vue
<script lang="ts" setup>
const options = [
  {
    label: '07akioni',
    value: '07akioni'
  },
  {
    label: 'star-kirby',
    value: 'star-kirby'
  },
  {
    label: '广东路',
    value: '广东路'
  },
  {
    label: '颐和园路5号',
    value: '颐和园路5号'
  }
]
</script>

<template>
  <n-mention type="textarea" :options="options" />
</template>
```

### 远程加载

异步加载选项。

```vue
<script lang="ts" setup>
import type { MentionOption } from 'naive-ui'
import { ref } from 'vue'

const options = ref<MentionOption[]>([])
const loading = ref(false)
let searchTimerId: number | null = null

function handleSearch(pattern: string, prefix: string) {
  if (searchTimerId !== null)
    clearTimeout(searchTimerId)
  console.log(pattern, prefix)
  loading.value = true
  searchTimerId = window.setTimeout(() => {
    options.value = [
      '它烫不了你的舌',
      '也烧不了你的口',
      '喝醉吧',
      '不要回头'
    ].map(v => ({
      label: pattern + v,
      value: pattern + v
    }))
    loading.value = false
  }, 1500)
}
</script>

<template>
  <n-mention
    :options="options"
    default-value="@"
    :loading="loading"
    @search="handleSearch"
  />
</template>
```

### 自动换行

```vue
<script lang="ts" setup>
const options = [
  {
    label: '07akioni',
    value: '07akioni'
  },
  {
    label: 'star-kirby',
    value: 'star-kirby'
  },
  {
    label: '广东路',
    value: '广东路'
  },
  {
    label: '颐和园路5号',
    value: '颐和园路5号'
  }
]
</script>

<template>
  <n-mention type="textarea" :options="options" autosize />
</template>
```

### 配合表单

```vue
<script lang="ts" setup>
import type { FormInst } from 'naive-ui'
import { ref } from 'vue'

const formInstRef = ref<FormInst | null>(null)
const formModel = ref({
  cool: '',
  veryCool: ''
})

const rules = {
  cool: {
    trigger: ['input', 'blur'],
    required: true,
    message: 'Cool is required'
  },
  veryCool: {
    trigger: ['input', 'blur'],
    validator() {
      if (!formModel.value.veryCool.includes('@07akioni')) {
        return new Error('07akioni should be very cool!')
      }
    }
  }
}

const options = [
  {
    label: '07akioni',
    value: '07akioni'
  },
  {
    label: 'star-kirby',
    value: 'star-kirby'
  }
]

function handleButtonClick() {
  formInstRef.value?.validate()
}
</script>

<template>
  <n-space vertical>
    <n-form ref="formInstRef" :model="formModel" :rules="rules">
      <n-form-item label="Cool" path="cool">
        <n-mention v-model:value="formModel.cool" :options="options" />
      </n-form-item>
      <n-form-item label="Very Cool" path="veryCool">
        <n-mention
          v-model:value="formModel.veryCool"
          type="textarea"
          :options="options"
        />
      </n-form-item>
    </n-form>
    <n-button @click="handleButtonClick">
      Validate
    </n-button>
  </n-space>
</template>
```

### 控制菜单渲染

如果选项的 `label` 不是字符串，默认情况下会使用 `value` 进行匹配。

```vue
<script lang="ts" setup>
import type { MentionOption } from 'naive-ui'
import type { VNodeChild } from 'vue'
import { NAvatar } from 'naive-ui'
import { h } from 'vue'

const options = [
  {
    label: '07akioni',
    value: '07akioni'
  },
  {
    label: 'star-kirby',
    value: 'star-kirby'
  },
  {
    label: 'amadeus711',
    value: 'amadeus711'
  }
]

function renderLabel(option: MentionOption): VNodeChild {
  return h('div', { style: 'display: flex; align-items: center;' }, [
    h(NAvatar, {
      style: 'margin-right: 8px;',
      size: 24,
      round: true,
      src: 'https://07akioni.oss-cn-beijing.aliyuncs.com/07akioni.jpeg'
    }),
    option.value
  ])
}
</script>

<template>
  <n-mention :options="options" :render-label="renderLabel" />
</template>
```

### 自定义触发字符

使用 `prefix` 设定触发字符。

```vue
<script lang="ts" setup>
import type { MentionOption } from 'naive-ui'
import { ref } from 'vue'

const atOptions = [
  {
    label: '07akioni',
    value: '07akioni'
  },
  {
    label: 'star-kirby',
    value: 'star-kirby'
  },
  {
    label: '广东路',
    value: '广东路'
  },
  {
    label: '颐和园路5号',
    value: '颐和园路5号'
  }
]

const sharpOptions = [
  {
    label: '它烫不了你的舌',
    value: '它烫不了你的舌'
  },
  {
    label: '也烧不了你的口',
    value: '也烧不了你的口'
  },
  {
    label: '喝醉吧',
    value: '喝醉吧'
  },
  {
    label: '不要回头',
    value: '不要回头'
  }
]

const options = ref<MentionOption[]>([])

function handleSearch(_: string, prefix: string) {
  if (prefix === '@') {
    options.value = atOptions
  }
  else {
    options.value = sharpOptions
  }
}
</script>

<template>
  <n-mention :options="options" :prefix="['@', '#']" @search="handleSearch" />
</template>
```

### 手动 Focus & Blur

可能你想要手动 `focus` 和 `blur`。

```vue
<script lang="ts" setup>
import type { MentionInst, MentionOption } from 'naive-ui'
import type { VNodeChild } from 'vue'
import { HomeOutline as HomeIcon } from '@vicons/ionicons5'
import { NIcon } from 'naive-ui'
import { h, ref } from 'vue'

const myMention = ref<MentionInst | null>(null)

function triggerBlur() {
  myMention.value?.blur()
}

function triggerFocus() {
  myMention.value?.focus()
  setTimeout(triggerBlur, 1000)
}

const options = [
  {
    label: '07akioni',
    value: '07akioni'
  },
  {
    label: 'star-kirby',
    value: 'star-kirby'
  },
  {
    label: '广东路',
    value: '广东路'
  },
  {
    label: (option: MentionOption): VNodeChild =>
      h('div', { style: 'display: flex; align-items: center;' }, [
        h(
          NIcon,
          { style: 'margin-right: 5px' },
          { default: () => h(HomeIcon) }
        ),
        option.value
      ]),
    value: '颐和园路5号'
  }
]
</script>

<template>
  <n-space>
    <n-mention ref="myMention" :options="options" default-value="@" />
    <n-button @click="triggerFocus">
      点击聚焦，一秒后失去焦点
    </n-button>
  </n-space>
</template>
```

### 验证状态

输入的验证状态可以脱离表单使用。

```vue
<template>
  <n-space vertical>
    <n-mention status="warning" placeholder="" />
    <n-mention status="error" placeholder="" />
  </n-space>
</template>
```

## API

### Mention Props

Mention 在 `v2.2.0` 及以后可用。

| 名称 | 类型 | 默认值 | 说明 | 版本 |
| --- | --- | --- | --- | --- |
| autosize | `boolean \| { maxRows?: number, minRows?: number }` | `false` | 自动换行 |  |
| options | `MentionOption[]` | `[]` | 选项列表 |  |
| type | `'text' \| 'textarea'` | `'text'` | 输入框类型 |  |
| separator | `string` | `' '` | 切分提及使用的字符，长度必须为 1 |  |
| bordered | `boolean` | `true` | 是否显示输入框边框 |  |
| disabled | `boolean` | `false` | 是否设置输入框为禁用状态 |  |
| default-value | `string` | `''` | 输入框的默认值 |  |
| filter | `(pattern: string, option: MentionOption) => boolean` | 内置的过滤函数 | 根据 `pattern` 决定显示那些选项的过滤函数 | 2.38.2 |
| loading | `boolean` | `false` | 选择面板是否显示加载状态 |  |
| prefix | `string \| string[]` | `'@'` | 触发提及的前缀，长度必须为 1 |  |
| placeholder | `string` | `''` | 输入框的占位符 |  |
| placement | `'top-start' \| 'top' \| 'top-end' \| 'right-start' \| 'right' \| 'right-end' \| 'bottom-start' \| 'bottom' \| 'bottom-end' \| 'left-start' \| 'left' \| 'left-end'` | `'bottom-start'` | 选择面板的弹出位置. | 2.25.0 |
| render-label | `(option: MentionOption) => VNodeChild` | `undefined` | 选项标签渲染函数 |  |
| scrollbar-props | `ScrollbarProps` | `undefined` | 属性参考 [Scrollbar props](https://www.naiveui.com/zh-CN/components/scrollbar.md#Scrollbar-Props) | 2.44.0 |
| size | `'small' \| 'medium' \| 'large'` | `'medium'` | 输入框的大小 |  |
| status | `'success' \| 'warning' \| 'error'` | `undefined` | 验证状态 | 2.27.0 |
| to | `string \| HTMLElement \| false` | `body` | 菜单的容器节点，`false` 会待在原地 |  |
| value | `string \| null` | `undefined` | 输入框的值 |  |
| on-update:show | `(show: boolean) => void` | `undefined` | 选择面板显示状态发生变化时触发 | 2.34.0 |
| on-update:value | `(value: string) => void` | `undefined` | 输入框值发生更新时触发 |  |
| on-select | `(option: MentionOption, prefix: string) => void` | `undefined` | 输入框的选中时触发 |  |
| on-focus | `(e: FocusEvent) => void` | `undefined` | 输入框获得焦点时触发 |  |
| on-search | `(pattern: string, prefix: string) => void` | `undefined` | 输入框搜索时触发 |  |
| on-blur | `(e: FocusEvent) => void` | `undefined` | 输入框失去焦点时触发 |  |

### MentionOption Properties

| 名称 | 类型 | 说明 |
| --- | --- | --- |
| class | `string` | 选项的自定义类名 |
| disabled | `boolean` | 选项是否禁用 |
| label | `string \| (option: MentionOption) => VNodeChild` | 选项的标签 |
| render | `(option: MentionOption) => VNodeChild` | 支持通过 `render` 渲染函数自定义选项 |
| style | `string` | 选项的样式 |
| value | `string` | 在选项中应该是唯一的 |

### Mention Methods

| Name  | Type         | Description |
| ----- | ------------ | ----------- |
| focus | `() => void` | 聚焦        |
| blur  | `() => void` | 失焦        |

### Mention Slots

| 名称  | 参数 | 说明                |
| ----- | ---- | ------------------- |
| empty | `()` | 菜单无数据时的 slot |

---

<!-- Source: https://www.naiveui.com/zh-CN/components/radio.md -->

