# 分割线 Divider

分割一些内容。

## 演示

### 基础

```vue
<template>
  啊
  <n-divider />
  啊
</template>
```

### 标题

```vue
<template>
  啊
  <n-divider title-placement="left">
    左
  </n-divider>
  啊
  <n-divider title-placement="right">
    右
  </n-divider>
  啊
  <n-divider dashed>
    虚线
  </n-divider>
  啊
</template>
```

### 垂直

```vue
<template>
  这个<n-divider vertical />看起来<n-divider vertical />好像不是很显眼，额...
</template>
```

## API

### Divider Props

| 名称 | 类型 | 默认值 | 说明 |
| --- | --- | --- | --- |
| dashed | `boolean` | `false` | 是否使用虚线分割 |
| title-placement | `'left' \| 'right' \| 'center'` | `'center'` | 标题的位置 |
| vertical | `boolean` | `false` | 是否垂直分隔 |

### Divider Slots

| 名称    | 参数 | 说明         |
| ------- | ---- | ------------ |
| default | `()` | 分割线的标题 |

---

<!-- Source: https://www.naiveui.com/zh-CN/components/dropdown.md -->

