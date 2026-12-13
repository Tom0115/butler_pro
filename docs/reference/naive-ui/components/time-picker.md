# 时间选择器 Time Picker

就像一块数码表。

## 演示

### 基础用法

```vue
<template>
  <n-space>
    <n-time-picker default-formatted-value="00:12:13" />
    <n-time-picker :default-value="1183135260000" />
  </n-space>
</template>
```

### 确认

```vue
<script lang="ts" setup>
import { useMessage } from 'naive-ui'

const message = useMessage()
function handleConfirm(value: number | null) {
  message.success(`确认${value}`)
}
</script>

<template>
  <n-space>
    <n-time-picker
      default-formatted-value="00:12:13"
      @confirm="handleConfirm"
    />
  </n-space>
</template>
```

### 尺寸

可以是 `small`、`medium` 或 `large` 尺寸。

```vue
<script lang="ts" setup>
import { ref } from 'vue'

const timestamp = ref(null)
</script>

<template>
  <n-space vertical>
    <n-time-picker v-model:value="timestamp" size="small" />
    <n-time-picker v-model:value="timestamp" size="medium" />
    <n-time-picker v-model:value="timestamp" size="large" />
  </n-space>
</template>
```

### 禁用某些时间

你可以禁用某些时间。

```vue
<script lang="ts" setup>
import { ref } from 'vue'

const time0 = ref(null)

function isHourDisabled(hour: number) {
  return hour % 2 === 0
}

function isMinuteDisabled(minute: number, selectedHour: number | null) {
  if (selectedHour === null)
    return false
  if (Number(selectedHour) < 12) {
    return minute < 30
  }
  else {
    return false
  }
}

function isSecondDisabled(
  second: number,
  selectedMinute: number | null,
  selectedHour: number | null
) {
  if (selectedHour === null || selectedMinute === null)
    return false
  if (Number(selectedHour) > 20 && Number(selectedMinute) < 30) {
    return second < 40
  }
  else {
    return false
  }
}
</script>

<template>
  <n-time-picker
    v-model:value="time0"
    :is-hour-disabled="isHourDisabled"
    :is-minute-disabled="isMinuteDisabled"
    :is-second-disabled="isSecondDisabled"
  />
</template>
```

### 展示某些时间

传递单独的数字来定义时间步进或用数组指定你需要显示的内容，输入超出设定范围的值将将显示无效样式。

```vue
<script lang="ts" setup>
import { ref } from 'vue'

const time = ref(1183135260000)
</script>

<template>
  <n-time-picker
    v-model:value="time"
    :hours="[8, 18]"
    :minutes="8"
    :seconds="[0]"
  />
</template>
```

### 格式化

```vue
<script lang="ts" setup>
import { ref } from 'vue'

const time = ref(null)
</script>

<template>
  <n-time-picker v-model:value="time" format="h:mm a" />
</template>
```

### 操作

```vue
<script lang="ts" setup>
import { ref } from 'vue'

const ts1 = ref(null)
const ts2 = ref(861333934000)
</script>

<template>
  <n-space vertical>
    <n-time-picker v-model:value="ts1" :actions="['now', 'clear']" />
    <n-time-picker v-model:value="ts2" :actions="null" />
  </n-space>
</template>
```

### 12 小时

```vue
<template>
  <n-space>
    <n-time-picker use-12-hours />
    <n-time-picker use-12-hours :default-value="1183135260000" />
  </n-space>
</template>
```

### 使用格式化后的值

你可以使用 `formatted-value` 控制格式化后的值。

```vue
<script lang="ts" setup>
import { ref } from 'vue'

const formattedValue = ref('4~1~8')
</script>

<template>
  <pre>{{ formattedValue }}</pre>
  <n-time-picker
    v-model:formatted-value="formattedValue"
    value-format="H~m~s"
  />
</template>
```

### 手动 focus & blur

```vue
<script lang="ts" setup>
import type { TimePickerInst } from 'naive-ui'
import { ref } from 'vue'

const timePickerInstRef = ref<TimePickerInst | null>(null)

function handleClick() {
  timePickerInstRef.value?.focus()
  setTimeout(() => {
    timePickerInstRef.value?.blur()
  }, 1000)
}
</script>

<template>
  <n-space item-style="display: flex; align-item: center;">
    <n-button @click="handleClick">
      聚焦，一秒后失效
    </n-button>
    <n-time-picker ref="timePickerInstRef" />
  </n-space>
</template>
```

### 验证状态

输入的验证状态可以脱离表单使用。

```vue
<template>
  <n-space vertical>
    <n-time-picker status="warning" placeholder="" />
    <n-time-picker status="error" placeholder="" />
  </n-space>
</template>
```

### 时区

```vue
<script lang="ts" setup>
import { ref } from 'vue'

const value = ref(Date.now())
</script>

<template>
  <n-grid :cols="2" :x-gap="12" :y-gap="12">
    <n-grid-item>
      <n-form-item label="上海" :show-feedback="false">
        <n-time-picker
          v-model:value="value"
          style="width: 100%"
          time-zone="Asia/Shanghai"
        />
      </n-form-item>
    </n-grid-item>
    <n-grid-item>
      <n-form-item label="匹兹堡" :show-feedback="false">
        <n-time-picker
          v-model:value="value"
          style="width: 100%"
          time-zone="America/New_York"
        />
      </n-form-item>
    </n-grid-item>
    <n-grid-item>
      <n-form-item label="UTC" :show-feedback="false">
        <n-time-picker
          v-model:value="value"
          style="width: 100%"
          time-zone="UTC"
        />
      </n-form-item>
    </n-grid-item>
  </n-grid>
</template>
```

## API

### TimePicker Props

| 名称 | 类型 | 默认值 | 说明 | 版本 |
| --- | --- | --- | --- | --- |
| actions | `Array<'clear' \| 'now' \| 'confirm'> \| null` | `['now', 'confirm']` | Time Picker 中支持的操作 | `'clear'` 2.37.0 |
| clearable | `boolean` | `false` | 是否可清空 |  |
| default-value | `number \| null` | `null` | 非受控模式下的默认值 |  |
| default-formatted-value | `string \| null` | `undefined` | 非受控模式下的默认格式化后的值 | 2.24.0 |
| disabled | `boolean` | `false` | 是否禁用 |  |
| format | `string` | `'HH:mm:ss'` | 时间格式化字符串，详情见 [format](https://date-fns.org/v2.23.0/docs/format) |  |
| formatted-value | `string \| null` | `undefined` | 格式化后的值 | 2.24.0 |
| hours | `number \| number[]` | `undefined` | 通过数组指定显示的小时。当值为 `number` 时，将被当做时间步进处理 |  |
| minutes | `number \| number[]` | `undefined` | 通过数组指定显示的分钟。当值为 `number` 时，将被当做时间步进处理 |  |
| seconds | `number \| number[]` | `undefined` | 通过数组指定显示的秒。当值为 `number` 时，将被当做时间步进处理 |  |
| input-readonly | `boolean` | `false` | 设置输入框为只读（避免在移动设备上打开虚拟键盘） |  |
| is-hour-disabled | `(hour: number) => boolean` | `() => false` | 用于禁用小时的回调函数 |  |
| is-minute-disabled | `(minute: number, hour: number \| null) => boolean` | `() => false` | 用于禁用分钟的回调函数，在没有选中值时，`hour` 是 `null` |  |
| is-second-disabled | `(second: number, minute: number \| null, hour: number \| null) => boolean` | `() => false` | 用于禁用秒钟的回调函数，在没有选中值时，`minute` 和 `hour` 是 `null` |  |
| placeholder | `string` | `'请选择时间'` | 选择框的占位符 |  |
| placement | `'top-start' \| 'top' \| 'top-end' \| 'right-start' \| 'right' \| 'right-end' \| 'bottom-start' \| 'bottom' \| 'bottom-end' \| 'left-start' \| 'left' \| 'left-end'` | `'bottom-start'` | 时间选择器的面板的弹出位置 | 2.25.0 |
| show | `boolean` | `undefined` | 是否展示面板 | 2.28.3 |
| size | `'small' \| 'medium' \| 'large'` | `'medium'` | 选择框的尺寸 |  |
| status | `'success' \| 'warning' \| 'error'` | `undefined` | 验证状态 | 2.27.0 |
| time-zone | `string` | `undefined` | 格式化值时使用的时区，遵循 [iana time zones](https://www.iana.org/time-zones) 格式。你可以使用 `Intl.supportedValuesOf('timeZone')` 来查看支持的时区 | 2.30.0 |
| to | `string \| HTMLElement \| false` | `body` | 菜单的容器节点，`false` 会待在原地 |  |
| use-12-hours | `boolean` | `false` | 是否使用 12 小时制的面板 |  |
| value | `number \| null` | `undefined` | 受控模式下的值 |  |
| value-format | `string` | 跟随 `format` | 格式化后值的格式 | 2.24.0 |
| on-blur | `() => void` | `undefined` | 选择框失去焦点时的回调 |  |
| on-clear | `() => void` | `undefined` | 清除值时的回调 | 2.28.3 |
| on-confirm | `(value: number \| null, formattedValue: string \| null) => void` | `undefined` | 点击确认按钮时的回调 | 2.28.3 |
| on-focus | `() => void` | `undefined` | 选择框获得焦点时的回调 |  |
| on-update:formatted-value | `(value: number \| null, timestampValue: number \| null) => void` | `undefined` | 格式化的值发生改变时的回调 | 2.24.0 |
| on-update:show | `(show: boolean) => void` | `undefined` | 面板打开、关闭时的回调 | 2.28.3 |
| on-update:value | `(value: number \| null, formattedValue: string \| null) => void` | `undefined` | 值发生改变时的回调 | `formattedValue` 2.24.0 |

### TimePicker Slots

| 名称 | 参数 | 说明       |
| ---- | ---- | ---------- |
| icon | `()` | 自定义图标 |

### TimePicker Methods

| 名称  | 类型         | 说明 | 版本   |
| ----- | ------------ | ---- | ------ |
| focus | `() => void` | 聚焦 | 2.24.2 |
| blur  | `() => void` | 失焦 | 2.24.2 |

---

<!-- Source: https://www.naiveui.com/zh-CN/components/transfer.md -->

