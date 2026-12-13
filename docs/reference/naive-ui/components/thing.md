# 东西 Thing

当你想要描述一个东西，使用 Thing。如果你觉得这个组件不能满足你的需求，可以自己写一个。

我其实很想把所有常用的布局都装到一个组件里，我想了很久，感觉这个组件确实已经存在了，那就是浏览器本身。

## 演示

### 基础用法

Thing 提供了很多 slot 来定制。

```vue
<script lang="ts" setup>
import { CashOutline as CashIcon } from '@vicons/ionicons5'
import { ref } from 'vue'

const avatar = ref(true)
const header = ref(true)
const headerExtra = ref(true)
const description = ref(true)
const footer = ref(true)
const action = ref(true)
</script>

<template>
  <n-row>
    <n-col :span="12">
      <n-checkbox v-model:checked="avatar">
        头像
      </n-checkbox>
    </n-col>
    <n-col :span="12">
      <n-checkbox v-model:checked="action">
        操作
      </n-checkbox>
    </n-col>
  </n-row>
  <n-row>
    <n-col :span="12">
      <n-checkbox v-model:checked="header">
        标题
      </n-checkbox>
    </n-col>
    <n-col :span="12">
      <n-checkbox v-model:checked="headerExtra">
        标题附加信息
      </n-checkbox>
    </n-col>
  </n-row>
  <n-row>
    <n-col :span="12">
      <n-checkbox v-model:checked="description">
        描述
      </n-checkbox>
    </n-col>
    <n-col :span="12">
      <n-checkbox v-model:checked="footer">
        底部
      </n-checkbox>
    </n-col>
  </n-row>
  <n-divider />
  <n-thing>
    <template v-if="avatar" #avatar>
      <n-avatar>
        <n-icon>
          <CashIcon />
        </n-icon>
      </n-avatar>
    </template>
    <template v-if="header" #header>
      货币
    </template>
    <template v-if="headerExtra" #header-extra>
      <n-button circle size="small">
        <template #icon>
          <CashIcon />
        </template>
      </n-button>
    </template>
    <template v-if="description" #description>
      描述
    </template>
    货币是为了提高交易效率而用于交换的中介商品。货币有多种形式，如贝壳粮食等自然物、金属纸张等加工品、银行卡信用卡等磁条卡、移动支付加密货币等APP。
    <template v-if="footer" #footer>
      尾部
    </template>
    <template v-if="action" #action>
      <n-space>
        <n-button size="small">
          <template #icon>
            <n-icon>
              <CashIcon />
            </n-icon>
          </template>
          1 块钱
        </n-button>
        <n-button size="small">
          <template #icon>
            <n-icon>
              <CashIcon />
            </n-icon>
          </template>
          10 块钱
        </n-button>
        <n-button size="small">
          <template #icon>
            <n-icon>
              <CashIcon />
            </n-icon>
          </template>
          100 块钱
        </n-button>
      </n-space>
    </template>
  </n-thing>
</template>
```

### 内容缩进

内容可以缩进到头像旁边。

```vue
<script lang="ts" setup>
import { CashOutline as CashIcon } from '@vicons/ionicons5'
import { ref } from 'vue'

const avatar = ref(true)
const header = ref(true)
const headerExtra = ref(true)
const description = ref(true)
const footer = ref(true)
const action = ref(true)
</script>

<template>
  <n-row>
    <n-col :span="12">
      <n-checkbox v-model:checked="avatar">
        头像
      </n-checkbox>
    </n-col>
    <n-col :span="12">
      <n-checkbox v-model:checked="action">
        操作
      </n-checkbox>
    </n-col>
  </n-row>
  <n-row>
    <n-col :span="12">
      <n-checkbox v-model:checked="header">
        标题
      </n-checkbox>
    </n-col>
    <n-col :span="12">
      <n-checkbox v-model:checked="headerExtra">
        标题附加信息
      </n-checkbox>
    </n-col>
  </n-row>
  <n-row>
    <n-col :span="12">
      <n-checkbox v-model:checked="description">
        描述
      </n-checkbox>
    </n-col>
    <n-col :span="12">
      <n-checkbox v-model:checked="footer">
        底部
      </n-checkbox>
    </n-col>
  </n-row>
  <n-divider />
  <n-thing content-indented>
    <template v-if="avatar" #avatar>
      <n-avatar>
        <n-icon>
          <CashIcon />
        </n-icon>
      </n-avatar>
    </template>
    <template v-if="header" #header>
      货币
    </template>
    <template v-if="headerExtra" #header-extra>
      <n-button circle size="small">
        <template #icon>
          <CashIcon />
        </template>
      </n-button>
    </template>
    <template v-if="description" #description>
      描述
    </template>
    货币是为了提高交易效率而用于交换的中介商品。货币有多种形式，如贝壳粮食等自然物、金属纸张等加工品、银行卡信用卡等磁条卡、移动支付加密货币等APP。
    <template v-if="footer" #footer>
      尾部
    </template>
    <template v-if="action" #action>
      <n-space>
        <n-button size="small">
          <template #icon>
            <n-icon>
              <CashIcon />
            </n-icon>
          </template>
          1 块钱
        </n-button>
        <n-button size="small">
          <template #icon>
            <n-icon>
              <CashIcon />
            </n-icon>
          </template>
          10 块钱
        </n-button>
        <n-button size="small">
          <template #icon>
            <n-icon>
              <CashIcon />
            </n-icon>
          </template>
          100 块钱
        </n-button>
      </n-space>
    </template>
  </n-thing>
</template>
```

## API

### Thing Props

| 名称 | 类型 | 默认值 | 说明 | 版本 |
| --- | --- | --- | --- | --- |
| content-indented | `boolean` | `false` | 是否启用内容缩进 |  |
| content | `string` | `undefined` | 内容区域 |  |
| content-class | `string` | `undefined` | 内容区域类名 | 2.36.0 |
| content-style | `string \| Object` | `undefined` | 内容区域样式 | 2.32.2 |
| description | `string` | `undefined` | 描述信息 |  |
| description-class | `string` | `undefined` | 描述信息区域类名 | 2.36.0 |
| description-style | `string \| Object` | `undefined` | 描述信息区域样式 | 2.32.2 |
| title-extra | `string` | `undefined` | 标题的附加信息 |  |
| title | `string` | `undefined` | 标题 |  |

### Thing Slots

| 名称         | 参数 | 说明             |
| ------------ | ---- | ---------------- |
| action       | `()` | 操作区域插槽     |
| avatar       | `()` | 头像区域插槽     |
| default      | `()` | 内容区域插槽     |
| description  | `()` | 描述区域插槽     |
| footer       | `()` | 尾部区域插槽     |
| header-extra | `()` | 头部附加区域插槽 |
| header       | `()` | 头部区域插槽     |

---

<!-- Source: https://www.naiveui.com/zh-CN/components/time.md -->

