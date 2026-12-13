# 日期选择器 Date Picker

关于如何设定时间，大家总有很多种想法。

## 演示

### 日期

```vue
<script lang="ts" setup>
import { ref } from 'vue'

const timestamp = ref(1183135260000)
</script>

<template>
  <n-date-picker v-model:value="timestamp" type="date" />
  <pre>{{ JSON.stringify(timestamp) }}</pre>
</template>
```

### 日期时间

```vue
<script lang="ts" setup>
import { ref } from 'vue'

const timestamp = ref(1183135260000)
</script>

<template>
  <n-date-picker v-model:value="timestamp" type="datetime" clearable />
  <pre>{{ JSON.stringify(timestamp) }}</pre>
</template>
```

### 使用格式化的值

实话说我不喜欢这个 feature，因为多数情况下，传递时间字符串不是个最佳实践。但是现实世界是复杂的，我希望这个功能能帮你解决一些棘手的问题，比如为了后端传过来的数据买账。

```vue
<script lang="ts" setup>
import { ref } from 'vue'

const formattedValue = ref('2007.06.30 12:08:55')
</script>

<template>
  <pre>{{ formattedValue }}</pre>
  <n-date-picker
    v-model:formatted-value="formattedValue"
    value-format="yyyy.MM.dd HH:mm:ss"
    type="datetime"
    clearable
  />
</template>
```

### 日期范围

```vue
<script lang="ts" setup>
import { ref } from 'vue'

const range = ref<[number, number]>([1183135260000, Date.now()])
</script>

<template>
  <n-date-picker v-model:value="range" type="daterange" clearable />
  <pre>{{ JSON.stringify(range) }}</pre>
</template>
```

### 日期时间范围

```vue
<script lang="ts" setup>
import { ref } from 'vue'

const range = ref<[number, number]>([1183135260000, Date.now()])
</script>

<template>
  <n-date-picker v-model:value="range" type="datetimerange" clearable />
  <pre>{{ JSON.stringify(range) }}</pre>
</template>
```

### 月份

可以使用 `month-format` 属性指定面板中月份的显示方式。

```vue
<script lang="ts" setup>
import { ref } from 'vue'

const timestamp = ref(1183135260000)
</script>

<template>
  <n-space vertical>
    <n-date-picker v-model:value="timestamp" type="month" clearable />
    <n-date-picker
      v-model:value="timestamp"
      type="month"
      format="y年 M月"
      year-format="y年"
      month-format="M月"
      clearable
    />
    <pre>{{ JSON.stringify(timestamp) }}</pre>
  </n-space>
</template>
```

### 月份范围

```vue
<script lang="ts" setup>
import { ref } from 'vue'

const timestamp = ref<[number, number]>([1183135260000, Date.now()])
</script>

<template>
  <n-date-picker v-model:value="timestamp" type="monthrange" clearable />
  <pre>{{ JSON.stringify(timestamp) }}</pre>
</template>
```

### 年份

```vue
<script lang="ts" setup>
import { ref } from 'vue'

const timestamp = ref(1183135260000)
</script>

<template>
  <n-date-picker v-model:value="timestamp" type="year" clearable />
  <pre>{{ JSON.stringify(timestamp) }}</pre>
</template>
```

### 年份范围

```vue
<script lang="ts" setup>
import { ref } from 'vue'

const timestamp = ref<[number, number]>([1183135260000, Date.now()])
</script>

<template>
  <n-date-picker v-model:value="timestamp" type="yearrange" clearable />
  <pre>{{ JSON.stringify(timestamp) }}</pre>
</template>
```

### 季度

```vue
<script lang="ts" setup>
import { ref } from 'vue'

const timestamp = ref(1183135260000)
</script>

<template>
  <n-date-picker v-model:value="timestamp" type="quarter" clearable />
  <pre>{{ JSON.stringify(timestamp) }}</pre>
</template>
```

### 季度范围

```vue
<script lang="ts" setup>
import { ref } from 'vue'

const timestamp = ref<[number, number]>([1183135260000, Date.now()])
</script>

<template>
  <n-date-picker v-model:value="timestamp" type="quarterrange" clearable />
  <pre>{{ JSON.stringify(timestamp) }}</pre>
</template>
```

### 周

```vue
<script lang="ts" setup>
import { ref } from 'vue'

const timestamp = ref(1183135260000)
</script>

<template>
  <n-date-picker v-model:value="timestamp" type="week" clearable />
  <pre>{{ JSON.stringify(timestamp) }}</pre>
</template>
```

### 尺寸

有 `small`、`medium` 和 `large` 尺寸。

```vue
<script lang="ts" setup>
import { ref } from 'vue'

const timestamp = ref(null)
</script>

<template>
  <n-space vertical>
    <n-date-picker v-model:value="timestamp" size="small" type="date" />
    <n-date-picker v-model:value="timestamp" size="medium" type="date" />
    <n-date-picker v-model:value="timestamp" size="large" type="date" />
  </n-space>
</template>
```

### 默认时间

你可以设定选择某个日期后默认使用的时间。

```vue
<script setup lang="ts">
import { format, isAfter, isToday } from 'date-fns'

function getSingleDefaultTime(timestamp: number): string {
  const now = new Date()

  if (isToday(timestamp)) {
    return format(new Date(), 'HH:mm:ss')
  }
  if (isAfter(now, timestamp)) {
    return '23:59:59'
  }
  else {
    return '00:00:00'
  }
}

function getRangeDefaultTime(timestamp: number, position: 'start' | 'end'): string {
  const now = new Date()

  if (position === 'start') {
    return '00:00:00'
  }

  if (isToday(timestamp)) {
    return format(new Date(), 'HH:mm:ss')
  }
  if (isAfter(now, timestamp)) {
    return '23:59:59'
  }
  else {
    return '00:00:00'
  }
}
</script>

<template>
  <n-space vertical>
    <n-date-picker type="datetime" clearable default-time="13:22:11" />
    <n-date-picker type="datetime" clearable default-time="16:00:00" />
    <n-date-picker
      type="datetime"
      clearable
      :default-time="getSingleDefaultTime"
    />
    <n-date-picker type="datetimerange" clearable default-time="13:22:11" />
    <n-date-picker
      type="datetimerange"
      clearable
      :default-time="['16:00:00', undefined]"
    />
    <n-date-picker
      type="datetimerange"
      clearable
      :default-time="['13:22:11', '16:00:00']"
    />
    <n-date-picker
      type="datetimerange"
      clearable
      :default-time="getRangeDefaultTime"
    />
  </n-space>
</template>
```

### 禁用

```vue
<script lang="ts" setup>
import { ref } from 'vue'

const datetime = ref(null)
const date = ref(null)
const datetimerange = ref(null)
const daterange = ref(null)
const disabled = ref(true)
</script>

<template>
  <n-space vertical>
    <n-date-picker v-model:value="date" type="date" :disabled="disabled" />
    <n-date-picker
      v-model:value="datetime"
      type="datetime"
      :disabled="disabled"
    />
    <n-date-picker
      v-model:value="daterange"
      :disabled="disabled"
      type="daterange"
    />
    <n-date-picker
      v-model:value="datetimerange"
      :disabled="disabled"
      type="datetimerange"
    />
    <n-switch v-model:value="disabled" />
  </n-space>
</template>
```

### 禁用特定时间

```vue
<script lang="ts" setup>
import { startOfDay } from 'date-fns'

const d = 86400000
const h = 3600000
const m = 60000
const s = 1000

function dateDisabled(ts: number) {
  const date = new Date(ts).getDate()
  return date < 15
}

function timeDisabled(ts: number) {
  const date = new Date(ts).getDate()
  return {
    isHourDisabled: (hour: number) => {
      return date >= 15 && hour < 12
    }
  }
}

function isRangeDateDisabled(
  ts: number,
  type: 'start' | 'end',
  range: [number, number] | null
) {
  if (type === 'start' && range !== null) {
    return startOfDay(range[1]).valueOf() - startOfDay(ts).valueOf() <= d * 6
  }
  if (type === 'end' && range !== null) {
    return startOfDay(ts).valueOf() - startOfDay(range[0]).valueOf() <= d * 6
  }
  return false
}

function isRangeTimeDisabled(
  current: number,
  type: 'start' | 'end',
  range: [number, number]
) {
  if (type === 'start') {
    return {
      isHourDisabled: (hour: number) => {
        return range[1] - startOfDay(range[0]).valueOf() - hour * h < d * 7
      },
      isMinuteDisabled: (minute: number, hour: number | null) => {
        if (hour === null)
          return false
        return (
          range[1] - startOfDay(range[0]).valueOf() - hour * h - minute * m
          < d * 7
        )
      },
      isSecondDisabled: (
        second: number,
        minute: number | null,
        hour: number | null
      ) => {
        if (hour === null || minute === null)
          return false
        return (
          range[1]
          - startOfDay(range[0]).valueOf()
          - hour * h
          - minute * m
          - second * s
          < d * 7
        )
      }
    }
  }
  else {
    return {
      isHourDisabled: (hour: number) => {
        return (
          startOfDay(range[1]).valueOf() + hour * h + (h - s) - range[0] < d * 7
        )
      },
      isMinuteDisabled: (minute: number, hour: number | null) => {
        return (
          startOfDay(range[1]).valueOf()
          + Number(hour) * h
          + minute * m
          + (m - s)
          - range[0]
          < d * 7
        )
      },
      isSecondDisabled: (
        second: number,
        minute: number | null,
        hour: number | null
      ) => {
        if (hour === null || minute === null)
          return false
        return (
          startOfDay(range[1]).valueOf()
          + hour * h
          + minute * m
          + second * s
          - range[0]
          < d * 7
        )
      }
    }
  }
}

function disablePreviousDate(ts: number) {
  return ts > Date.now()
}
</script>

<template>
  <n-space vertical>
    禁用上半月
    <n-date-picker
      type="date"
      :default-value="Date.now()"
      :is-date-disabled="dateDisabled"
    />
    禁用上半月 & 下半个月的上午
    <n-date-picker
      type="datetime"
      :default-value="Date.now()"
      :is-date-disabled="dateDisabled"
      :is-time-disabled="timeDisabled"
    />
    间隔至少七天
    <n-date-picker
      type="daterange"
      :default-value="[Date.now(), Date.now() + 86400000]"
      :is-date-disabled="isRangeDateDisabled"
    />
    间隔至少七天
    <n-date-picker
      type="datetimerange"
      :default-value="[Date.now(), Date.now() + 86400000]"
      :is-date-disabled="isRangeDateDisabled"
      :is-time-disabled="isRangeTimeDisabled"
    />
    只能选过去的时间
    <n-date-picker
      type="daterange"
      :default-value="[Date.now(), Date.now() + 86400000]"
      :is-date-disabled="disablePreviousDate"
    />
  </n-space>
</template>
```

### 操作

```vue
<script lang="ts" setup>
import { ref } from 'vue'

const ts1 = ref(null)
const ts2 = ref(1183135260000)
const range1 = ref(null)
const range2 = ref(null)
</script>

<template>
  <n-space vertical>
    <n-date-picker v-model:value="ts1" type="date" :actions="['now']" />
    <n-date-picker v-model:value="ts2" type="datetime" :actions="['now']" />
    <n-date-picker
      v-model:value="range1"
      update-value-on-close
      type="daterange"
      :actions="null"
    />
    <n-date-picker
      v-model:value="range2"
      update-value-on-close
      type="datetimerange"
      :actions="['clear']"
    />
  </n-space>
</template>
```

### 快捷选项

你可以自定义一些快捷按钮.

```vue
<script lang="ts" setup>
import { ref } from 'vue'

const ts1 = ref(null)
const ts2 = ref(1183135260000)
const range1 = ref(null)
const range2 = ref(null)
const shortcuts = {
  亲爱的生日: 1631203200000,
  派对日: 1629216000000,
  昨天: () => new Date().getTime() - 24 * 60 * 60 * 1000
}
const rangeShortcuts = {
  快乐假期: [1629216000000, 1631203200000] as const,
  近2小时: () => {
    const cur = new Date().getTime()
    return [cur - 2 * 60 * 60 * 1000, cur] as const
  }
}
</script>

<template>
  <n-space vertical>
    <n-date-picker v-model:value="ts1" type="date" :shortcuts="shortcuts" />
    <n-date-picker v-model:value="ts2" type="datetime" :shortcuts="shortcuts" />
    <n-date-picker
      v-model:value="range1"
      type="daterange"
      :shortcuts="rangeShortcuts"
      :update-value-on-close="true"
    />
    <n-date-picker
      v-model:value="range2"
      type="datetimerange"
      :shortcuts="rangeShortcuts"
    />
  </n-space>
</template>
```

### 事件

```vue
<script lang="ts" setup>
import { useMessage } from 'naive-ui'
import { ref } from 'vue'

const message = useMessage()
const datetime = ref(1183135260000)
const date = ref(null)
const datetimerange = ref(null)
const daterange = ref(null)
const disabled = ref(false)

function onBlur1() {
  message.info('Blur-1')
}

function onChange1(v: number) {
  message.info(`Change-1 ${v}`)
}

function onBlur2() {
  message.error('Blur-2')
}

function onChange2(v: number) {
  message.error(`Change-2 ${v}`)
}

function onBlur3() {
  message.warning('Blur-3')
}

function onChange3(v: number) {
  message.warning(`Change-3 ${v}`)
}

function onBlur4() {
  message.success('Blur-4')
}

function onChange4(v: number) {
  message.success(`Change-4 ${v}`)
}

function onClear() {
  message.info('Clear-5')
}

function onConfirm(v: number | number[] | null) {
  message.info(`Confirm-5 ${v}`)
}
</script>

<template>
  <n-space vertical>
    <n-date-picker
      v-model:value="datetime"
      type="datetime"
      :disabled="disabled"
      @blur="onBlur1"
      @update:value="onChange1"
    />
    <n-date-picker
      v-model:value="date"
      type="date"
      :disabled="disabled"
      @blur="onBlur2"
      @update:value="onChange2"
    />
    <n-date-picker
      v-model:value="datetimerange"
      :disabled="disabled"
      type="datetimerange"
      @blur="onBlur3"
      @update:value="onChange3"
    />
    <n-date-picker
      v-model:value="daterange"
      :disabled="disabled"
      type="daterange"
      @blur="onBlur4"
      @update:value="onChange4"
    />
    <n-date-picker
      v-model:value="daterange"
      :disabled="disabled"
      type="daterange"
      @clear="onClear"
      @confirm="onConfirm"
    />
    <n-switch v-model:value="disabled" />
  </n-space>
</template>
```

### 格式化

```vue
<script lang="ts" setup>
import { ref } from 'vue'

const timestamp = ref(null)
const timestamp2 = ref(1183135260000)
const format = 'yyyy/MM/dd - HH:mm'
</script>

<template>
  <n-space vertical>
    <n-date-picker
      v-model:value="timestamp"
      type="datetime"
      clearable
      :format="format"
    />
    <n-date-picker
      v-model:value="timestamp2"
      type="datetime"
      :format="format"
      clearable
    />
  </n-space>
</template>
```

### 额外内容

```vue
<template>
  <n-space vertical>
    <n-date-picker type="date">
      <template #footer>
        extra footer
      </template>
    </n-date-picker>
    <n-date-picker type="datetime">
      <template #footer>
        extra footer
      </template>
    </n-date-picker>
    <n-date-picker type="daterange">
      <template #footer>
        extra footer
      </template>
    </n-date-picker>
    <n-date-picker type="datetimerange">
      <template #footer>
        extra footer
      </template>
    </n-date-picker>
  </n-space>
</template>
```

### 验证状态

输入的验证状态可以脱离表单使用。

```vue
<template>
  <n-space vertical>
    <n-date-picker status="warning" />
    <n-date-picker status="error" />
  </n-space>
</template>
```

### 图标

```vue
<script lang="ts" setup>
import {
  ChevronBackCircle,
  ChevronBackCircleOutline,
  ChevronForwardCircle,
  ChevronForwardCircleOutline,
  RocketOutline,
  TrendingUpSharp
} from '@vicons/ionicons5'
</script>

<template>
  <n-space vertical>
    <n-date-picker type="date">
      <template #date-icon>
        <n-icon :size="16" :component="RocketOutline" />
      </template>
      <template #prev-year>
        <n-icon :size="16" :component="ChevronBackCircle" />
      </template>
      <template #prev-month>
        <n-icon :size="16" :component="ChevronBackCircleOutline" />
      </template>
      <template #next-month>
        <n-icon :size="16" :component="ChevronForwardCircleOutline" />
      </template>
      <template #next-year>
        <n-icon :size="16" :component="ChevronForwardCircle" />
      </template>
    </n-date-picker>
    <n-date-picker type="daterange">
      <template #separator>
        <n-icon :size="16" :component="TrendingUpSharp" />
      </template>
      <template #date-icon>
        <n-icon :size="16" :component="RocketOutline" />
      </template>
    </n-date-picker>
  </n-space>
</template>
```

### 只使用面板

这个功能或许有的时候能管点用，我实在不忍心看大家强行调样式。

```vue
<template>
  <n-date-picker panel type="date" />
</template>
```

### 当选择年、月后，关闭年月面板

通过使用 `fast-year-select` 和 `fast-month-select` 属性，可以实现当选择年、月后，关闭年月面板。

```vue
<script lang="ts">
import { defineComponent, ref } from 'vue'

export default defineComponent({
  setup() {
    return {
      timestamp: ref(1183135260000),
      range: ref<[number, number]>([1183135260000, Date.now()])
    }
  }
})
</script>

<template>
  <NFlex vertical>
    <n-date-picker
      v-model:value="timestamp"
      type="date"
      fast-year-select
      fast-month-select
    />
    <n-date-picker
      v-model:value="timestamp"
      type="datetime"
      fast-year-select
      fast-month-select
    />
    <n-date-picker
      v-model:value="range"
      type="daterange"
      fast-year-select
      fast-month-select
    />
    <n-date-picker
      v-model:value="range"
      type="datetimerange"
      fast-year-select
      fast-month-select
    />
    <pre>{{ JSON.stringify(timestamp) }}</pre>
  </NFlex>
</template>
```

## API

### 通用的 Props

| 名称 | 类型 | 默认值 | 说明 | 版本 |
| --- | --- | --- | --- | --- |
| calendar-day-format | `string` | `undefined` | 选择面板内部星期几的格式 | 2.40.2 |
| calendar-header-year-format | `string` | `undefined` | 选择面板内部年的格式 | 2.40.2 |
| calendar-header-month-format | `string` | `undefined` | 选择面板内部月的格式 | 2.40.2 |
| calendar-header-month-before-year | `string` | `undefined` | 选择面板内部月是否显示在年的前面 | 2.40.2 |
| calendar-header-month-year-separator | `string` | `' '` | 选择面板内部年和月的分隔字符 | 2.40.2 |
| clearable | `boolean` | `false` | 是否支持清除 |  |
| date-format | `string` | `undefined` | 选择面板内部日期输入框的日期格式 | 2.40.2 |
| default-value | `number \| [number, number] \| null` | `undefined` | 默认被选中的日期的时间戳 |  |
| default-formatted-value | `string \| [string, string] \| null` | `undefined` | Date Picker 格式化后的值 |  |
| disabled | `boolean` | `false` | 是否禁用 |  |
| first-day-of-week | `0 \| 1 \| 2 \| 3 \| 4 \| 5 \| 6` | `undefined` | 日历上一周的开始，0 代表周一 |  |
| formatted-value | `string \| [string, string] \| null` | `undefined` | 格式化之后的值 | 2.24.0 |
| input-readonly | `boolean` | `false` | 设置输入框为只读（避免在移动设备上打开虚拟键盘） |  |
| month-format | `string` | `'M'` | 设置面板中月份的显示方式，详情见 [format](https://date-fns.org/v2.23.0/docs/format) | 2.37.0 |
| panel | `boolean` | `false` | 是否只使用面板 | 2.29.1 |
| placement | `'top-start' \| 'top' \| 'top-end' \| 'right-start' \| 'right' \| 'right-end' \| 'bottom-start' \| 'bottom' \| 'bottom-end' \| 'left-start' \| 'left' \| 'left-end'` | `'bottom-start'` | 面板的弹出位置 | 2.25.0 |
| quarter-format | `string` | `'Q'Q` | 设置面板中季度的显示方式，详情见 [format](https://date-fns.org/v2.23.0/docs/format) | 2.37.0 |
| shortcuts | `Record<string, number \| (() => number)> \| Record<string, [number, number] \| (() => [number, number])>` | `undefined` | 自定义快捷按钮 |  |
| show | `boolean` | `undefined` | 是否展示面板 | 2.28.3 |
| size | `'small' \| 'medium' \| 'large'` | `'medium'` | 尺寸 |  |
| status | `'success' \| 'warning' \| 'error'` | `undefined` | 验证状态 | 2.27.0 |
| time-picker-format | `string \| undefined` | `undefined` | 日期面板内时间的显示方式，详情见 [format](https://date-fns.org/v2.23.0/docs/format) | 2.38.2 |
| to | `string \| HTMLElement \| false` | `body` | 面板的容器节点，`false` 会待在原地 |  |
| type | `'date' \| 'datetime' \| 'daterange' \| 'datetimerange' \| 'month' \| 'monthrange' \| 'year' \| 'yearrange' \| 'quarter' \| 'quarterrange' \| 'week'` | `'date'` | Date Picker 的类型 | `'quarter'` v2.22.0, `'monthrange'` 2.28.3 |
| value | `number \| [number, number] \| null` | `undefined` | Date Picker 的值 |  |
| value-format | `string` | 跟随 `format` 属性 | 绑定值的格式，详情见 [format](https://date-fns.org/v2.23.0/docs/format) |
| year-format | `string` | `'y'` | 设置面板中年的显示方式，详情见 [format](https://date-fns.org/v2.23.0/docs/format) | 2.37.0 |
| year-range | `[number, number]` | `[1901, 2100]` | 设置面板中的年份选择范围 | 2.40.0 |
| on-clear | `() => void` | `undefined` | 用户 clear 时执行的回调 | 2.28.3 |
| on-confirm | `(value: number \| [number, number] \| null, formattedValue: string \| [string, string] \| null) => void` | `undefined` | 用户 confirm 时执行的回调 | 2.28.3 |
| on-blur | `() => void` | `undefined` | 用户 blur 时执行的回调 |  |
| on-focus | `() => void` | `undefined` | 用户 focus 时执行的回调 |  |
| on-next-month | `() => void` | `undefined` | 点击下一个月时的回调 | 2.37.0 |
| on-prev-month | `() => void` | `undefined` | 点击上一个月时的回调 | 2.37.0 |
| on-next-year | `() => void` | `undefined` | 点击下一年时的回调 | 2.37.0 |
| on-prev-year | `() => void` | `undefined` | 点击上一年时的回调 | 2.37.0 |
| on-update:show | `(show: boolean) => void` | `undefined` | 面板打开、关闭时的回调 | 2.28.3 |

### Date 类型的 Props

| 名称 | 类型 | 默认值 | 说明 | 版本 |
| --- | --- | --- | --- | --- |
| actions | `Array<'clear' \| 'now'> \| null` | `['clear', 'now']` | Date 类型的 Date Picker 中支持的操作 |  |
| default-calendar-start-time | `number` | `undefined` | 面板日历默认开始的月份时间戳 | 2.38.1 |
| fast-year-select | `boolean` | `false` | 为 `true` 时，选择年份后，关闭年月面板 | 2.44.0 |
| fast-month-select | `boolean` | `false` | 为 `true` 时，选择月份后，关闭年月面板 | 2.44.0 |
| format | `string` | `'yyyy-MM-dd'` | 时间格式化字符串，详情见 [format](https://date-fns.org/v2.23.0/docs/format) |  |
| is-date-disabled | `(current: number, detail: { type: 'date', year: number, month: number, date: number } \| { type: 'month', year: number, month: number } \| { type: 'year', year: number } \| { type: 'quarter',  year: number, quarter: number } \| { type: 'input' }) => boolean` | `undefined` | 日期禁用的校验函数 | `detail` 2.37.1 |
| placeholder | `string` | `'选择日期'` | 没有值时的占位信息 |  |
| on-update:formatted-value | `(value: string \| null, timestampValue: number \| null) => void` | `undefined` | 受控数据更新时触发的回调函数 | 2.24.0 |
| on-update:value | `(value: number \| null, formattedValue: string \| null) => void` | `undefined` | 受控数据更新时触发的回调函数 | `formattedValue` 2.24.0 |

### DateTime 类型的 Props

| 名称 | 类型 | 默认值 | 说明 | 版本 |
| --- | --- | --- | --- | --- |
| actions | `Array<'clear' \| 'now' \| 'confirm'> \| null` | `['clear', 'now', 'confirm']` | DateTime 类型的 Date Picker 中支持的操作 |  |
| default-calendar-start-time | `number` | `undefined` | 面板日历默认开始的月份时间戳 | 2.38.1 |
| default-time | `string \| (timestamp: number) => string` | `undefined` | 默认时间，可以接受一个参数为时间戳的函数，返回格式化的字符串，格式为 `HH:mm:ss` | 2.22.0，从 2.43.2 支持函数 |
| fast-year-select | `boolean` | `false` | 为 `true` 时，选择年份后，关闭年月面板 | 2.44.0 |
| fast-month-select | `boolean` | `false` | 为 `true` 时，选择月份后，关闭年月面板 | 2.44.0 |
| format | `string` | `'yyyy-MM-dd HH:mm:ss'` | 时间格式化字符串，详情见 [format](https://date-fns.org/v2.23.0/docs/format) |  |
| is-date-disabled | `(current: number, detail: { type: 'date', year: number, month: number, date: number } \| { type: 'month', year: number, month: number } \| { type: 'year', year: number } \| { type: 'quarter',  year: number, quarter: number } \| { type: 'input' }) => boolean` | `undefined` | 日期禁用的校验函数 | `detail` 2.37.1 |
| is-time-disabled | `(current: number) => { isHourDisabled: boolean, isMinuteDisabled: boolean, isSecondDisabled: boolean }` | `undefined` | 时间禁用的校验函数 |  |
| placeholder | `string` | `'选择日期时间'` | 提示信息 |  |
| time-picker-props | `TimePickerProps` | `undefined` | 面板中时间选择器的属性 | 2.27.0 |
| update-value-on-close | `boolean` | `false` | 关闭面板时更新值 |  |
| on-update:formatted-value | `(value: string \| null, timestampValue: number \| null) => void` | `undefined` | 数据更新时触发的回调函数 | 2.24.0 |
| on-update:value | `(value: number \| null, formattedValue: string \| null) => void` | `undefined` | 数据更新时触发的回调函数 | `formattedValue` 2.24.0 |

### DateRange 类型的 Props

| 名称 | 类型 | 默认值 | 说明 | 版本 |
| --- | --- | --- | --- | --- |
| actions | `Array<'clear' \| 'confirm'> \| null` | `['clear', 'confirm']` | DateRange 类型的 Date Picker 中支持的用户操作 |  |
| bind-calendar-months | `boolean` | `false` | 面板月份是否连续 | 2.28.3 |
| default-calendar-start-time | `number` | `undefined` | 面板日历默认开始的月份时间戳 | 2.28.3 |
| default-calendar-end-time | `number` | `undefined` | 面板日历默认结束的月份时间戳 | 2.28.3 |
| fast-year-select | `boolean` | `false` | 为 `true` 时，选择年份后，关闭年月面板 | 2.44.0 |
| fast-month-select | `boolean` | `false` | 为 `true` 时，选择月份后，关闭年月面板 | 2.44.0 |
| format | `string` | `'yyyy-MM-dd'` | 时间格式化字符串，详情见 [format](https://date-fns.org/v2.23.0/docs/format) |  |
| is-date-disabled | `(current: number, phase: 'start' \| 'end', value: [number, number] \| null) => boolean` | `undefined` | 日期禁用的校验函数 |  |
| is-time-disabled | `(current: number, phase: 'start' \| 'end', value: [number, number]) => { isHourDisabled?: (hour: number) => boolean, isMinuteDisabled?: (minute: number, hour: number \| null) => boolean, isSecondDisabled?: (second: number, minute: number \| null, hour: number \| null) => boolean }` | `undefined` | 时间禁用的校验函数，校验函数中的 `null` 表示当前没有选中值 |  |
| close-on-select | `boolean` | `false` | 用户选择时间范围后是否自动关闭面板 |  |
| separator | `string` | 内置图标 | start 选框与 end 选框之间的分隔符 |  |
| start-placeholder | `string` | `'开始日期'` | DateRange 中 start 选框的提示信息 |  |
| update-value-on-close | `boolean` | `false` | 关闭面板时是否更新值 |  |
| on-update:formatted-value | `(value: [string, string] \| null, timestampValue: [number, number] \| null) => void` | `undefined` | 数据更新时触发的回调函数 | 2.24.0 |
| on-update:value | `(value: [number, number] \| null, formattedValue: [string, string] \| null) => void` | `undefined` | 数据更新时触发的回调函数 | `formattedValue` 2.24.0 |

### DateTimeRange 类型的 Props

| 名称 | 类型 | 默认值 | 说明 | 版本 |
| --- | --- | --- | --- | --- |
| actions | `Array<'clear' \| 'confirm'> \| null` | `['clear', 'confirm']` | DateTimeRange 类型的 Date Picker 中支持的用户操作 |  |
| bind-calendar-months | `boolean` | `false` | 面板月份是否连续 | 2.28.3 |
| default-calendar-start-time | `number` | `undefined` | 面板日历默认开始的月份时间戳 | 2.28.3 |
| default-calendar-end-time | `number` | `undefined` | 面板日历默认结束的月份时间戳 | 2.28.3 |
| default-time | `string \| Array<string \| undefined> \| (timestamp: number, position: "start" \| "end", value: [number, number] \| null) => string` | `undefined` | 默认时间，可以接受一个参数为时间戳、时间位置、和当前值的函数，返回一个格式化字符串，格式为 `HH:mm:ss` | 2.22.0，从 2.43.2 支持函数 |
| end-placeholder | `string` | `'结束日期时间'` | DateTimeRange 中 end 选框的提示信息 |  |
| fast-year-select | `boolean` | `false` | 为 `true` 时，选择年份后，关闭年月面板 | 2.44.0 |
| fast-month-select | `boolean` | `false` | 为 `true` 时，选择月份后，关闭年月面板 | 2.44.0 |
| format | `string` | `'yyyy-MM-dd HH:mm:ss'` | 时间格式化字符串，详情见 [format](https://date-fns.org/v2.23.0/docs/format) |  |
| is-date-disabled | `(current: number, phase: 'start' \| 'end', value: [number, number] \| null) => boolean` | `undefined` | 日期禁用的校验函数 |  |
| is-time-disabled | `(current: number, phase: 'start' \| 'end', value: [number, number]) => { isHourDisabled?: (hour: number) => boolean, isMinuteDisabled?: (minute: number, hour: number \| null) => boolean, isSecondDisabled?: (second: number, minute: number \| null, hour: number \| null) => boolean }` | `undefined` | 时间禁用的校验函数，校验函数中的 `null` 表示当前没有选中值 |  |
| separator | `string` | 内置图标 | start 选框与 end 选框之间的分隔符 |  |
| start-placeholder | `string` | `'开始日期时间'` | DateTimeRange 中 start 选框的提示信息 |  |
| time-picker-props | `TimePickerProps \| [TimePickerProps, TimePickerProps]` | `undefined` | 面板中时间选择器的属性 | 2.27.0 |
| update-value-on-close | `boolean` | `false` | 关闭面板时是否更新值 |  |
| on-update:formatted-value | `(value: [string, string] \| null, timestampValue: [number, number] \| null) => void` | `undefined` | 数据更新时触发的回调函数 | 2.24.0 |
| on-update:value | `(value: [number, number] \| null, formattedValue: [string, string] \| null) => void` | `undefined` | 数据更新时触发的回调函数 | `formattedValue` 2.24.0 |

### Month 类型的 Props

| 名称 | 类型 | 默认值 | 说明 | 版本 |
| --- | --- | --- | --- | --- |
| actions | `Array<'clear' \| 'now' \| 'confirm'> \| null` | `['clear', 'now']` | Month 类型的 Date Picker 中支持的操作 |  |
| format | `string` | `'yyyy-MM'` | 时间格式化字符串，详情见 [format](https://date-fns.org/v2.23.0/docs/format) |  |
| is-date-disabled | `(current: number, detail: { type: 'date', year: number, month: number, date: number } \| { type: 'month', year: number, month: number } \| { type: 'year', year: number } \| { type: 'quarter',  year: number, quarter: number } \| { type: 'input' }) => boolean` | `undefined` | 月份禁用的校验函数 | `detail` 2.37.1 |
| placeholder | `string` | `'选择月份'` | 没有值时的占位信息 |  |
| on-update:formatted-value | `(value: string \| null, timestampValue: number \| null) => void` | `undefined` | 受控数据更新时触发的回调函数 | 2.24.0 |
| on-update:value | `(value: number \| null, formattedValue: string \| null) => void` | `undefined` | 受控数据更新时触发的回调函数 | `formattedValue` 2.24.0 |

### MonthRange、QuarterRange、YearRange 类型的 Props

| 名称 | 类型 | 默认值 | 说明 | 版本 |
| --- | --- | --- | --- | --- |
| actions | `Array<'clear' \| 'confirm'> \| null` | `['clear', 'confirm']` | MonthRange 类型的 Date Picker 中支持的用户操作 | 2.28.3 |
| end-placeholder | `string` | `'结束月份'` | MonthRange 中 end 选框的提示信息 | 2.28.3 |
| format | `string` | `'yyyy-MM-dd'` | 时间格式化字符串，详情见 [format](https://date-fns.org/v2.23.0/docs/format) | 2.28.3 |
| close-on-select | `boolean` | `false` | 用户选择时间范围后是否自动关闭面板 | 2.28.3 |
| separator | `string` | 内置图标 | start 选框与 end 选框之间的分隔符 | 2.28.3 |
| start-placeholder | `string` | `'开始月份'` | MonthRange 中 start 选框的提示信息 | 2.28.3 |
| update-value-on-close | `boolean` | `false` | 关闭面板时是否更新值 | 2.28.3 |
| on-update:formatted-value | `(value: [string, string] \| null, timestampValue: [number, number] \| null) => void` | `undefined` | 数据更新时触发的回调函数 | 2.28.3 |
| on-update:value | `(value: [number, number] \| null, formattedValue: [string, string] \| null) => void` | `undefined` | 数据更新时触发的回调函数 | 2.28.3 |

### Year 类型的 Props

| 名称 | 类型 | 默认值 | 说明 | 版本 |
| --- | --- | --- | --- | --- |
| actions | `Array<'clear' \| 'now'> \| null` | `['clear', 'now']` | Year 类型的 Date Picker 中支持的操作 |  |
| format | `string` | `'yyyy'` | 时间格式化字符串，详情见 [format](https://date-fns.org/v2.23.0/docs/format) |  |
| is-date-disabled | `(current: number, detail: { type: 'date', year: number, month: number, date: number } \| { type: 'month', year: number, month: number } \| { type: 'year', year: number } \| { type: 'quarter',  year: number, quarter: number } \| { type: 'input' }) => boolean` | `undefined` | 年份禁用的校验函数 | `detail` 2.37.1 |
| placeholder | `string` | `'选择年份'` | 没有值时的占位信息 |  |
| on-update:formatted-value | `(value: string \| null, timestampValue: number \| null) => void` | `undefined` | 受控数据更新时触发的回调函数 | 2.24.0 |
| on-update:value | `(value: number \| null, formattedValue: string \| null) => void` | `undefined` | 受控数据更新时触发的回调函数 | `formattedValue` 2.24.0 |

### Week 类型的 Props

| 名称 | 类型 | 默认值 | 说明 | 版本 |
| --- | --- | --- | --- | --- |
| actions | `Array<'clear' \| 'now'> \| null` | `['clear', 'now']` | Week 类型的 Date Picker 中支持的操作 | 2.37.0 |
| default-calendar-start-time | `number` | `undefined` | 面板日历默认开始的月份时间戳 | 2.38.1 |
| format | `string` | 中文为 `'YYYY-w'`，随语言变化 | 时间格式化字符串，详情见 [format](https://date-fns.org/v2.23.0/docs/format) | 2.37.0 |
| placeholder | `string` | 中文为 `'选择周'`，随语言变化 | 没有值时的占位信息 | 2.37.0 |
| on-update:formatted-value | `(value: string \| null, timestampValue: number \| null) => void` | `undefined` | 受控数据更新时触发的回调函数 | 2.37.0 |
| on-update:value | `(value: number \| null, formattedValue: string \| null) => void` | `undefined` | 受控数据更新时触发的回调函数 | 2.37.0 |

### DatePicker Slots

| 名称       | 参数 | 说明                         | 版本   |
| ---------- | ---- | ---------------------------- | ------ |
| date-icon  | `()` | 日期输入框的图标             | 2.29.0 |
| footer     | `()` | 添加额外的页脚               |        |
| next-month | `()` | 日期面板的 `下一个` 图标     | 2.33.4 |
| next-year  | `()` | 日期面板的 `快速下一个` 图标 | 2.33.4 |
| prev-month | `()` | 日期面板的 `上一个` 图标     | 2.33.4 |
| prev-year  | `()` | 日期面板的 `快速上一个` 图标 | 2.33.4 |
| separator  | `()` | 日期范围分隔符号             | 2.29.0 |

### Date, Year, QuarterRange, Week Slots

| 名称 | 参数 | 说明 | 版本 |
| --- | --- | --- | --- |
| clear | `(props: { onClear: () => void, text: string })` | 面板的清除按钮 | 2.40.0 |
| now | `(props: { onNow: () => void, text: string })` | 面板的此刻按钮 | 2.40.0 |

### DateRange, DateTimeRange, MonthRange, YearRange Slots

| 名称 | 参数 | 说明 | 版本 |
| --- | --- | --- | --- |
| clear | `(props: { onClear: () => void, text: string })` | 面板的清除按钮 | 2.40.0 |
| confirm | `(props: { onConfirm: () => void, disabled: boolean, text: string })` | 面板的确认按钮 | 2.40.0 |

### DateTime, Month, Quarter Slots

| 名称 | 参数 | 说明 | 版本 |
| --- | --- | --- | --- |
| clear | `(props: { onClear: () => void, text: string })` | 面板的清除按钮 | 2.40.0 |
| confirm | `(props: { onConfirm: () => void, disabled: boolean, text: string })` | 面板的确认按钮 | 2.40.0 |
| now | `(props: { onNow: () => void, text: string })` | 面板的此刻按钮 | 2.40.0 |

### DatePicker Methods

| 名称  | 类型         | 说明 | 版本   |
| ----- | ------------ | ---- | ------ |
| focus | `() => void` | 聚焦 | 2.24.2 |
| blur  | `() => void` | 失焦 | 2.24.2 |

---

<!-- Source: https://www.naiveui.com/zh-CN/components/dynamic-input.md -->

