# 跑马灯 Marquee

我有一个高中同学，当时他的口头禅是：“滚滚滚。”

自 `2.40.2` 开始提供。

## 演示

### 基础用法

在跑马灯中输入文字：

```vue
<template>
  <n-marquee>
    谁用运气换呼吸 谁用灵魂换稻米 谁用运气换呼吸 谁用灵魂换稻米
  </n-marquee>
</template>
```

### 图片

你可以将任何内容放入跑马灯中。

```vue
<template>
  <n-marquee>
    <n-image
      width="80"
      height="80"
      src="https://07akioni.oss-cn-beijing.aliyuncs.com/07akioni.jpeg"
      style="margin-right: 24px"
    />
  </n-marquee>
</template>
```

### 自动填充

使用 `auto-fill` 属性让内容铺满空白空间。

```vue
<template>
  <n-marquee auto-fill>
    <n-image
      width="80"
      height="80"
      src="https://07akioni.oss-cn-beijing.aliyuncs.com/07akioni.jpeg"
      style="margin-right: 24px"
    />
  </n-marquee>
</template>
```

## API

### Marquee Props

| 名称      | 类型      | 默认值  | 说明                           | 版本   |
| --------- | --------- | ------- | ------------------------------ | ------ |
| auto-fill | `boolean` | `false` | 是否重复的用内容铺满容器的空白 | 2.40.2 |
| speed     | `number`  | `48`    | 移动的速度，单位是像素每秒     | 2.40.2 |

### Marquee Slots

| 名称    | 参数 | 说明 | 版本   |
| ------- | ---- | ---- | ------ |
| default | `()` | 内容 | 2.40.2 |

---

<!-- Source: https://www.naiveui.com/zh-CN/components/message.md -->

