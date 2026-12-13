# 列表 List

想让列表看起来优雅真的挺难的。但是也不能不做这个组件啊。

## 演示

### 基础用法

```vue
<template>
  <n-list>
    <template #header>
      hhh
    </template>
    <template #footer>
      fff
    </template>
    <n-list-item>
      <template #prefix>
        <n-button>Prefix</n-button>
      </template>
      <template #suffix>
        <n-button>Suffix</n-button>
      </template>
      <n-thing title="Thing" title-extra="extra" description="description">
        Biu<br>
        Biu<br>
        Biu<br>
      </n-thing>
    </n-list-item>
    <n-list-item>
      <n-thing title="Thing" title-extra="extra" description="description" />
    </n-list-item>
  </n-list>
</template>
```

### 可悬浮

```vue
<template>
  <n-list hoverable clickable>
    <n-list-item>
      <n-thing title="相见恨晚" content-style="margin-top: 10px;">
        <template #description>
          <n-space size="small" style="margin-top: 4px">
            <n-tag :bordered="false" type="info" size="small">
              暑夜
            </n-tag>
            <n-tag :bordered="false" type="info" size="small">
              晚春
            </n-tag>
          </n-space>
        </template>
        奋勇呀然后休息呀<br>
        完成你伟大的人生
      </n-thing>
    </n-list-item>
    <n-list-item>
      <n-thing title="他在时间门外" content-style="margin-top: 10px;">
        <template #description>
          <n-space size="small" style="margin-top: 4px">
            <n-tag :bordered="false" type="info" size="small">
              环形公路
            </n-tag>
            <n-tag :bordered="false" type="info" size="small">
              潜水艇司机
            </n-tag>
          </n-space>
        </template>
        最新的打印机<br>
        复制着彩色傀儡<br>
        早上好我的罐头先生<br>
        让他带你去被工厂敲击
      </n-thing>
    </n-list-item>
  </n-list>
</template>
```

### 边框

List 可以控制边框。

```vue
<template>
  <n-list bordered>
    <template #header>
      hhh
    </template>
    <template #footer>
      fff
    </template>
    <n-list-item>
      <template #prefix>
        <n-button>Prefix</n-button>
      </template>
      <template #suffix>
        <n-button>Suffix</n-button>
      </template>
      <n-thing title="Thing" title-extra="extra" description="description">
        Biu<br>
        Biu<br>
        Biu<br>
      </n-thing>
    </n-list-item>
    <n-list-item>
      <n-thing title="Thing" title-extra="extra" description="description">
        Biu<br>
        Biu<br>
        Biu<br>
      </n-thing>
      <template #suffix>
        <n-button>Suffix</n-button>
      </template>
    </n-list-item>
  </n-list>
</template>
```

## API

### List Props

| 名称         | 类型      | 默认值  | 说明                     | 版本   |
| ------------ | --------- | ------- | ------------------------ | ------ |
| bordered     | `boolean` | `false` | 是否显示边框             |        |
| clickable    | `boolean` | `false` | 列表项是否有可点击样式   | 2.32.2 |
| hoverable    | `boolean` | `false` | 列表项是否有悬浮样式     | 2.32.2 |
| show-divider | `boolean` | `true`  | 是否显示标项之间的分割线 | 2.32.2 |

### List Slots

| 名称    | 参数 | 说明           |
| ------- | ---- | -------------- |
| default | `()` | 列表的内容     |
| footer  | `()` | 列表底部的内容 |
| header  | `()` | 列表头部的内容 |

### ListItem Slots

| 名称    | 参数 | 说明             |
| ------- | ---- | ---------------- |
| default | `()` | 列表项的内容     |
| prefix  | `()` | 列表项的首部内容 |
| suffix  | `()` | 列表项的尾部内容 |

---

<!-- Source: https://www.naiveui.com/zh-CN/components/log.md -->

