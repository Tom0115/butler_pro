# 回到顶部 Back Top

它可以帮你回到你曾经到过的地方。不过时间是回不去了。

## 演示

向下滚动页面查看效果。

### 基础用法

BackTop 会找到首个可滚动的祖先元素并且监听它的滚动事件。

```vue
<template>
  <n-back-top :right="100" />
</template>
```

### 可视高度

可以改变 Back Top 的可视高度。

```vue
<template>
  <n-back-top :bottom="100" :visibility-height="300">
    <div
      style="
        width: 200px;
        height: 40px;
        line-height: 40px;
        text-align: center;
        font-size: 14px;
      "
    >
      可视高度：300px
    </div>
  </n-back-top>
</template>
```

### 改变位置

例如：right 40px & bottom 160px。

```vue
<template>
  <n-back-top :right="40" :bottom="160">
    <div
      style="
        width: 200px;
        height: 40px;
        line-height: 40px;
        text-align: center;
        font-size: 14px;
      "
    >
      改变位置
    </div>
  </n-back-top>
</template>
```

### 监听目标

你可以设定监听哪个元素来触发 Back Top。

```vue
<script lang="ts" setup>
import { ref } from 'vue'

const scrollContainer = ref<HTMLElement | undefined>(undefined)

const target = () => scrollContainer.value
</script>

<template>
  <n-back-top :listen-to="target" :bottom="220" :visibility-height="10">
    <div
      style="
        width: 200px;
        height: 40px;
        line-height: 40px;
        text-align: center;
        font-size: 14px;
      "
    >
      指定目标
    </div>
  </n-back-top>
  <div
    ref="scrollContainer"
    style="overflow: auto; height: 72px; line-height: 1.5"
  >
    这块应该写一个有意思的笑话。<br>
    这块应该写一个有意思的笑话。<br>
    这块应该写一个有意思的笑话。<br>
    这块应该写一个有意思的笑话。<br>
    这块应该写一个有意思的笑话。<br>
    这块应该写一个有意思的笑话。<br>
    这块应该写一个有意思的笑话。<br>
  </div>
</template>
```

## API

### BackTop Props

| 名称 | 类型 | 默认值 | 说明 |
| --- | --- | --- | --- |
| bottom | `number \| string` | `40` | BackTop 距离页面底部的高度 |
| listen-to | `string \| HTMLElement` | `undefined` | 监听滚动的元素，如果为 `undefined` 会监听距离最近的一个可滚动的祖先节点 |
| right | `number \| string` | `40` | BackTop 距离页面右侧的宽度 |
| show | `boolean` | `undefined` | 是否显示 BackTop（受控） |
| to | `string \| HTMLElement` | `'body'` | BackTop 渲染的容器节点 |
| visibility-height | `number` | `180` | 滚动时触发显示回到顶部的高度 |
| on-update:show | `(value: boolean) => void` | `undefined` | BackTop 的 show 改变时触发事件 |

---

<!-- Source: https://www.naiveui.com/zh-CN/components/breadcrumb.md -->

