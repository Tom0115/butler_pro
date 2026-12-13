# 时间 Time

Time 提供一些基本的时间格式化功能。

## 演示

### 基础用法

```vue
<script lang="ts" setup>
const time = new Date(0)
</script>

<template>
  <n-time :time="0" />
  <br>
  <n-time :time="time" />
</template>
```

### 类型

`date`、`datetime` 或者 `relative`。

```vue
<script lang="ts" setup>
const time = new Date(0)
</script>

<template>
  <n-time :time="0" type="date" />
  <br>
  <n-time :time="time" type="datetime" />
</template>
```

### 格式化

格式化时间， 详尽文档请查看 [date-fns format](https://date-fns.org/v2.6.0/docs/format)。

```vue
<template>
  <n-time :time="0" format="yyyy-MM-dd" />
  <br>
  <n-time :time="0" format="yyyy-MM-dd hh:mm" />
  <br>
  <n-time :time="0" format="yyyy-MM-dd hh:mm:ss" />
</template>
```

### 相对时间

时间组件使用 `date-fns` 的 [`formatDistanceStrict`](https://date-fns.org/v2.28.0/docs/formatDistanceStrict) 格式化相对时间。

如果你对于显示没有很多定制化的要求，这个一般够用了。

```vue
<template>
  <n-time :time="0" :to="86400000" type="relative" />
  <br>
  <n-time :time="0" :to="864000000" type="relative" />
  <br>
  <n-time :time="0" :to="8640000000" type="relative" />
</template>
```

### Unix 时间戳

使用 Unix 时间戳作为时间。

```vue
<template>
  <n-time :time="4320000000" :to="8640000000" />
  <br>
  <n-time :time="4320000" :to="8640000" unix />
  <br>
  <n-time :time="4320000000" format="yyyy-MM-dd hh:mm:ss" />
  <br>
  <n-time :time="4320000" format="yyyy-MM-dd hh:mm:ss" unix />
</template>
```

### 时区

```vue
<template>
  上海 <n-time time-zone="Asia/Shanghai" /><br>匹兹堡
  <n-time time-zone="America/New_York" /><br>UTC <n-time time-zone="UTC" />
</template>
```

## API

### Time Props

| 名称 | 类型 | 默认值 | 说明 | 版本 |
| --- | --- | --- | --- | --- |
| format | `string` | `undefined` | 时间格式化字符串，详情见 [format](https://date-fns.org/v2.23.0/docs/format) |  |
| time | `number \| Date` | `Date.now()` | 时间 |  |
| time-zone | `string` | `undefined` | 格式化值时使用的时区，遵循 [iana time zones](https://www.iana.org/time-zones) 格式。你可以使用 `Intl.supportedValuesOf('timeZone')` 来查看支持的时区 | 2.30.0 |
| to | `number \| Date` | `Date.now()` | 目标时间 |  |
| type | `'relative' \| 'date' \| 'datetime'` | `'datetime'` | 时间类型 |  |
| unix | `boolean` | `false` | `unix` 时间戳 |  |

---

<!-- Source: https://www.naiveui.com/zh-CN/components/timeline.md -->

