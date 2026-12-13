# 无内容 Empty

空<span style="opacity: 0;">空如</span>也。

## 演示

### 基础用法

```vue
<template>
  <n-empty description="你什么也找不到">
    <template #extra>
      <n-button size="small">
        看看别的
      </n-button>
    </template>
  </n-empty>
</template>
```

### 图标

自定义图标。

```vue
<script lang="ts" setup>
import { IosAirplane } from '@vicons/ionicons4'
</script>

<template>
  <n-empty description="是一个飞机">
    <template #icon>
      <n-icon>
        <IosAirplane />
      </n-icon>
    </template>
    <template #extra>
      <n-button size="small">
        看看别的
      </n-button>
    </template>
  </n-empty>
</template>
```

### 尺寸

有 `tiny`、 `small`、`medium`、`large` 和 `huge` 尺寸。

```vue
<template>
  <n-empty size="large" description="可以是大的">
    <template #extra>
      <n-button size="small">
        看看别的
      </n-button>
    </template>
  </n-empty>
</template>
```

## API

### Empty Props

| 名称 | 类型 | 默认值 | 说明 | 版本 |
| --- | --- | --- | --- | --- |
| description | `string` | `'无数据'` | 描述信息 |  |
| show-description | `boolean` | `true` | 是否展示描述信息 |  |
| show-icon | `boolean` | `true` | 是否展示图标 |  |
| size | `'tiny' \| 'small' \| 'medium' \| 'large' \| 'huge'` | `'medium'` | 尺寸大小 | 2.40.0 |

### Empty Slots

| 名称    | 参数 | 说明             |
| ------- | ---- | ---------------- |
| default | `()` | 代替 description |
| extra   | `()` | 扩展的内容       |
| icon    | `()` | 自定义图标       |

---

<!-- Source: https://www.naiveui.com/zh-CN/components/equation.md -->

