# 页头 PageHeader

我感觉你很可能用不上这个组件，因为根据你拿到的设计稿很可能是重写一个简单。

## 演示

### 基础用法

```vue
<script lang="ts" setup>
import { useMessage } from 'naive-ui'

const message = useMessage()

function handleBack() {
  message.info('[onBack]')
}

const options = [
  {
    label: '催更',
    key: '1'
  },
  {
    label: '催更',
    key: '2'
  },
  {
    label: '催更',
    key: '3'
  }
]
</script>

<template>
  <n-page-header subtitle="让你的听觉更懂视觉" @back="handleBack">
    <n-grid :cols="5">
      <n-gi>
        <n-statistic label="正片" value="125 集" />
      </n-gi>
      <n-gi>
        <n-statistic label="嘉宾" value="22 位" />
      </n-gi>
      <n-gi>
        <n-statistic label="道歉" value="36 次" />
      </n-gi>
      <n-gi>
        <n-statistic label="话题" value="83 个" />
      </n-gi>
      <n-gi>
        <n-statistic label="参考链接" value="2,346 个" />
      </n-gi>
    </n-grid>
    <template #title>
      <a href="https://anyway.fm/" style="text-decoration: none; color: inherit">Anyway.FM</a>
    </template>
    <template #header>
      <n-breadcrumb>
        <n-breadcrumb-item>播客</n-breadcrumb-item>
        <n-breadcrumb-item>精选</n-breadcrumb-item>
        <n-breadcrumb-item>超级精选</n-breadcrumb-item>
        <n-breadcrumb-item>Anyway.FM</n-breadcrumb-item>
      </n-breadcrumb>
    </template>
    <template #avatar>
      <n-avatar
        src="https://cdnimg103.lizhi.fm/user/2017/02/04/2583325032200238082_160x160.jpg"
      />
    </template>
    <template #extra>
      <n-space>
        <n-button>催更</n-button>
        <n-dropdown :options="options" placement="bottom-start">
          <n-button :bordered="false" style="padding: 0 4px">
            ···
          </n-button>
        </n-dropdown>
      </n-space>
    </template>
    <template #footer>
      截止到 2021 年 4 月 3 日
    </template>
  </n-page-header>
</template>
```

## API

### PageHeader Props

| 名称 | 类型 | 默认值 | 说明 |
| --- | --- | --- | --- |
| extra | `string` | `undefined` | 额外的文本信息，当使用 `extra` 插槽时该参数无效 |
| subtitle | `string` | `undefined` | 副标题 |
| title | `string` | `undefined` | 主标题 |
| on-back | `() => void` | `undefined` | 点击返回按钮的回调 |

### PageHeader Slots

| 名称     | 参数 | 说明       | 版本   |
| -------- | ---- | ---------- | ------ |
| avatar   | `()` | 图片信息   |        |
| header   | `()` | 头部信息   |        |
| default  | `()` | 内容       |        |
| extra    | `()` | 额外信息   |        |
| footer   | `()` | 底部信息   |        |
| subtitle | `()` | 副标题信息 |        |
| title    | `()` | 标题信息   |        |
| back     | `()` | 返回图标   | 2.24.2 |

---

<!-- Source: https://www.naiveui.com/zh-CN/components/tag.md -->

