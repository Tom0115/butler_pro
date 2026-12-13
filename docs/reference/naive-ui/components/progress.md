# 进度 Progress

不知道说点啥，但是还是得写点东西，让这个页面看起来舒展一点。

## 演示

### 圈

进度可以是个圈，它支持 `default`、`info`、`success`、`warning` 和 `error` 的 `status`。

```vue
<script lang="ts" setup>
import { ref } from 'vue'

const percentage = ref(0)

function add() {
  percentage.value += 10
  if (percentage.value > 100) {
    percentage.value = 0
  }
}

function minus() {
  percentage.value -= 10
  if (percentage.value < 0) {
    percentage.value = 100
  }
}
</script>

<template>
  <n-space vertical>
    <n-space>
      <n-progress type="circle" :percentage="percentage" />
      <n-progress type="circle" status="info" :percentage="percentage" />
      <n-progress type="circle" status="success" :percentage="percentage" />
      <n-progress type="circle" status="warning" :percentage="percentage" />
      <n-progress type="circle" status="error" :percentage="percentage" />
    </n-space>
    <n-space>
      <n-button @click="minus">
        减 10%
      </n-button>
      <n-button @click="add">
        加 10%
      </n-button>
    </n-space>
  </n-space>
</template>
```

### 线型

事实上线型的进度条不需要这么多种样子，但是既然 UI 画了，我也就实现了。它支持 `default`、`info`、`success`、`warning` 和 `error` 的 `status`。

```vue
<script lang="ts" setup>
import { ref } from 'vue'

const percentage = ref(0)

function add() {
  percentage.value += 10
  if (percentage.value > 100) {
    percentage.value = 0
  }
}

function minus() {
  percentage.value -= 10
  if (percentage.value < 0) {
    percentage.value = 100
  }
}
</script>

<template>
  <n-space vertical>
    <n-progress type="line" :percentage="percentage" :show-indicator="false" />
    <n-progress type="line" :percentage="percentage" />
    <n-progress
      type="line"
      :percentage="percentage"
      indicator-placement="inside"
    />
    <n-progress
      type="line"
      status="info"
      :percentage="percentage"
      :show-indicator="false"
    />
    <n-progress type="line" status="info" :percentage="percentage" />
    <n-progress
      type="line"
      status="info"
      :percentage="percentage"
      indicator-placement="inside"
    />
    <n-progress
      type="line"
      status="success"
      :percentage="percentage"
      :show-indicator="false"
    />
    <n-progress type="line" status="success" :percentage="percentage" />
    <n-progress
      type="line"
      status="success"
      :percentage="percentage"
      indicator-placement="inside"
    />
    <n-progress
      type="line"
      status="warning"
      :percentage="percentage"
      :show-indicator="false"
    />
    <n-progress type="line" status="warning" :percentage="percentage" />
    <n-progress
      type="line"
      status="warning"
      :percentage="percentage"
      indicator-placement="inside"
    />
    <n-progress
      type="line"
      status="error"
      :percentage="percentage"
      :show-indicator="false"
    />
    <n-progress type="line" status="error" :percentage="percentage" />
    <n-progress
      type="line"
      status="error"
      :percentage="percentage"
      indicator-placement="inside"
    />
    <n-space>
      <n-button @click="minus">
        减 10%
      </n-button>
      <n-button @click="add">
        加 10%
      </n-button>
    </n-space>
  </n-space>
</template>
```

### 偏移

环状的进度可以偏移。

```vue
<template>
  <n-progress type="circle" :percentage="80" :offset-degree="120" />
</template>
```

### 好几个圈

或许你们的产品经理想要这种效果。

```vue
<script lang="ts" setup>
import { ref } from 'vue'

const percentage = ref(0)

function add() {
  percentage.value += 10
  if (percentage.value > 100) {
    percentage.value = 0
  }
}

function minus() {
  percentage.value -= 10
  if (percentage.value < 0) {
    percentage.value = 100
  }
}
</script>

<template>
  <n-space vertical>
    <n-el>
      <n-progress
        type="multiple-circle"
        :stroke-width="6"
        :circle-gap="0.5"
        :percentage="[
          percentage,
          (percentage + 10) % 100,
          (percentage + 20) % 100,
          (percentage + 30) % 100,
        ]"
        :color="[
          'var(--info-color)',
          'var(--success-color)',
          'var(--warning-color)',
          'var(--error-color)',
        ]"
        :rail-style="[
          { stroke: 'var(--info-color)', opacity: 0.3 },
          { stroke: 'var(--success-color)', opacity: 0.3 },
          { stroke: 'var(--warning-color)', opacity: 0.3 },
          { stroke: 'var(--error-color)', opacity: 0.3 },
        ]"
      >
        <div style="text-align: center">
          圈圈赛跑！
        </div>
      </n-progress>
    </n-el>
    <n-space>
      <n-button @click="minus">
        减 10%
      </n-button>
      <n-button @click="add">
        加 10%
      </n-button>
    </n-space>
  </n-space>
</template>
```

### 仪表盘

可能你还需要`gap-degree` 和 `gap-offset-degree` 两个属性来自定义仪表盘。

```vue
<template>
  <n-space>
    <n-progress type="dashboard" gap-position="bottom" :percentage="80" />
    <n-progress
      type="dashboard"
      :gap-offset-degree="120"
      :gap-degree="120"
      :percentage="80"
    />
  </n-space>
</template>
```

### 自定义指示标

你可以自定义指示标内容。

```vue
<template>
  <n-progress type="circle" :percentage="20">
    <span style="text-align: center">20% 很小</span>
  </n-progress>
  <n-progress type="line" status="success" :percentage="20">
    别在这里写太长的内容，不然线会很短
  </n-progress>
</template>
```

### 自定义颜色

如果你觉得内置的颜色不行 🙅‍♂️。

```vue
<script lang="ts" setup>
import { useThemeVars } from 'naive-ui'
import { changeColor } from 'seemly'

const themeVars = useThemeVars()
</script>

<template>
  <n-progress
    style="margin: 0 8px 12px 0"
    type="circle"
    :percentage="20"
    :color="themeVars.successColor"
    :rail-color="changeColor(themeVars.successColor, { alpha: 0.2 })"
    :indicator-text-color="themeVars.successColor"
  />
  <n-progress
    style="width: 120px; margin: 0 8px 12px 0"
    type="multiple-circle"
    :stroke-width="10"
    :circle-gap="10"
    :percentage="[50, 25]"
    :color="[themeVars.infoColor, themeVars.infoColor]"
    :rail-color="[
      changeColor(themeVars.infoColor, { alpha: 0.2 }),
      changeColor(themeVars.infoColor, { alpha: 0.2 }),
    ]"
  />
  <n-progress
    type="line"
    indicator-placement="inside"
    :color="themeVars.errorColor"
    :rail-color="changeColor(themeVars.errorColor, { alpha: 0.2 })"
    :percentage="20"
  />
  <n-progress
    type="line"
    :color="themeVars.warningColor"
    :rail-color="changeColor(themeVars.warningColor, { alpha: 0.2 })"
    :percentage="20"
    :indicator-text-color="themeVars.warningColor"
  />
</template>
```

### 不要指示标

不要也可以。

```vue
<template>
  <n-progress
    style="margin: 0 8px 12px 0"
    type="circle"
    :show-indicator="false"
    status="success"
    :percentage="20"
  />
  <n-progress
    style="width: 120px; margin: 0 8px 12px 0"
    type="multiple-circle"
    :percentage="[50, 25]"
    :show-indicator="false"
  />
  <n-progress
    type="line"
    :show-indicator="false"
    status="success"
    :percentage="20"
  />
</template>
```

### 高度 & 圆角

如果你对高度和圆角不满意。

```vue
<template>
  <n-space vertical>
    <n-progress
      type="line"
      :percentage="50"
      :height="24"
      :border-radius="4"
      :fill-border-radius="0"
    />
    <n-progress
      type="line"
      status="error"
      :percentage="50"
      :height="24"
      border-radius="12px 12px 0 0"
      fill-border-radius="12px 0 12px 12px"
    >
      一种艺术
    </n-progress>
  </n-space>
</template>
```

### 进行时

```vue
<template>
  <n-progress
    type="line"
    :percentage="60"
    indicator-placement="inside"
    processing
  />
</template>
```

### 渐变色

你或许想要不用颜色的组合。

```vue
<script lang="ts" setup>
import { useThemeVars } from 'naive-ui'
import { changeColor } from 'seemly'
import { ref } from 'vue'

const percentage = ref(80)
const themeVars = useThemeVars()
</script>

<template>
  <n-flex vertical>
    <n-progress
      type="line"
      :percentage="percentage"
      :show-indicator="false"
      :color="{ stops: ['white', 'pink'] }"
    />
    <n-flex>
      <n-progress
        type="circle"
        :percentage="percentage"
        :color="{ stops: ['#E3F2FD', '#2080f0'] }"
      />
      <n-progress
        style="width: 120px; margin: 0 8px 12px 0"
        type="multiple-circle"
        :stroke-width="10"
        :circle-gap="10"
        :percentage="[80, 70]"
        :color="[
          { stops: ['white', '#18a058'] },
          { stops: ['#E3F2FD', '#2080f0'] },
        ]"
        :rail-color="[
          changeColor(themeVars.infoColor, { alpha: 0.2 }),
          changeColor(themeVars.infoColor, { alpha: 0.2 }),
        ]"
      />
    </n-flex>
  </n-flex>
</template>
```

## API

### Progress Props

| 名称 | 类型 | 默认值 | 说明 | 版本 |
| --- | --- | --- | --- | --- |
| border-radius | `number \| string` | `undefined` | `'line'` 类型进度条的圆角半径，不填写则维持高度的一半 |  |
| circle-gap | `number` | `1` | 当类型是 `'multiple-circle'` 的时候圈之间的距离，假设 `viewbox` 的尺寸是 `100` |  |
| color | `string \| string[] \| { stops: string[] } \| Array<{ stops: string[] }>` | `undefined` | 进度条颜色，`{ stops: string[] }` 表示渐变色，`stops` 数组长度必须为 2，第一个元素为渐变的起始颜色，第二个元素为渐变的终止颜色 | 2.40.2 开始支持 `stops` |
| fill-border-radius | `number \| string` | `undefined` | `'line'` 类型进度条填充的圆角半径，不填写则维持 `border-radius` |  |
| gap-degree | `number` | `75` | 仪表盘进度条缺口角度，取值范围 0 ~ 360 | 2.25.2 |
| gap-offset-degree | `number` | `0` | 仪表盘进度条缺口位置 | 2.25.2 |
| height | `number` | `undefined` | `'line'` 类型进度条的高度，不填写则维持默认高度 |  |
| indicator-placement | `'inside' \| 'outside'` | `'outside'` | `'line'` 类型设置指示标位置 |  |
| indicator-text-color | `string` | `undefined` | 指示标文本颜色 |  |
| offset-degree | `number` | `0` | 进度的偏移角度，只对 `'circle'` 类型生效 | 2.24.0 |
| percentage | `number \| number[]` | `0` | 百分比的值 |  |
| processing | `boolean` | `false` | 处理中状态 |  |
| rail-color | `string \| string[]` | `undefined` | 轨道的颜色 |  |
| rail-style | `string \| CSS \| Array<string \| CSS>` | `undefined` | 轨道的对象 |  |
| show-indicator | `boolean` | `true` | 是否显示指示标 |  |
| status | `'default' \| 'success' \| 'error' \| 'warning' \| 'info'` | `'default'` | 进度条状态 |  |
| stroke-width | `number` | `7` | 进度条宽度 |  |
| type | `'line' \| 'circle' \| 'multiple-circle' \| 'dashboard'` | `'line'` | 进度条类型 | `'dashboard'` 2.25.2 |
| unit | `string` | `%` | 进度条单位 |  |

### Progress Slots

| 名称    | 参数 | 说明           |
| ------- | ---- | -------------- |
| default | `()` | 指示标里的内容 |

---

<!-- Source: https://www.naiveui.com/zh-CN/components/result.md -->

