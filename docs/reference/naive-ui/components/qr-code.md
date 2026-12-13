# 二维码 QR Code

总是即将过期。

自 `2.36.0` 开始提供。

## 演示

### 基础用法

基础二维码。

```vue
<script lang="ts" setup>
import { ref } from 'vue'

const text = ref('雨淋湿了天空')
</script>

<template>
  <n-space vertical>
    <n-qr-code :value="text" />
    <n-input v-model:value="text" :maxlength="60" type="text" />
  </n-space>
</template>
```

### 图标

可以放一些代表性的图标。

```vue
<script lang="ts" setup></script>

<template>
  <n-space>
    <n-qr-code
      value="https://www.naiveui.com/"
      icon-src="https://07akioni.oss-cn-beijing.aliyuncs.com/07akioni.jpeg"
      error-correction-level="H"
    />
    <n-qr-code
      value="https://www.naiveui.com/"
      icon-src="https://07akioni.oss-cn-beijing.aliyuncs.com/07akioni.jpeg"
      icon-background-color="#333"
      error-correction-level="H"
    />
    <n-qr-code
      value="https://www.naiveui.com/"
      icon-src="https://07akioni.oss-cn-beijing.aliyuncs.com/07akioni.jpeg"
      type="svg"
      :icon-size="32"
      error-correction-level="H"
    />
  </n-space>
</template>
```

### 尺寸

它就像疯狂千层饼，无论大小，都会引领你进入另一个神秘的信息空间。

```vue
<script lang="ts" setup>
import { ref } from 'vue'

const text = ref('The rain dampened the sky')

const size = ref(110)

function add() {
  size.value += 10
  if (size.value > 200) {
    size.value = 110
  }
}

function minus() {
  size.value -= 10
  if (size.value < 20) {
    size.value = 110
  }
}
</script>

<template>
  <n-space vertical>
    <n-space>
      <n-button @click="minus">
        减 10
      </n-button>
      <n-button @click="add">
        加 10
      </n-button>
    </n-space>
    <n-qr-code :value="text" :size="size" />
  </n-space>
</template>
```

### 颜色

让二维码不再单调乏味。

```vue
<script lang="ts" setup>
import { ref } from 'vue'

const color = ref('#225A95FF')
</script>

<template>
  <n-flex>
    <n-qr-code value="https://www.naiveui.com/" color="#18a058" />
    <n-qr-code
      value="https://www.naiveui.com/"
      color="#409eff"
      background-color="#F5F5F5"
    />
  </n-flex>
  <n-flex vertical>
    <n-color-picker v-model:value="color" />
    <n-qr-code
      value="https://www.naiveui.com/"
      :color="color"
      background-color="#F5F5F5"
    />
  </n-flex>
</template>
```

### 纠错

使用 `error-correction-level` 来设定纠错级别。

```vue
<script lang="ts" setup>
import { ref } from 'vue'

const errorCorrectionLevel = ref('M')
const errorCorrectionOptions = [
  { value: 'L', label: 'L' },
  { value: 'M', label: 'M' },
  { value: 'Q', label: 'Q' },
  { value: 'H', label: 'H' }
]
</script>

<template>
  <n-space vertical>
    <n-qr-code
      value="犹如一位幽默风趣的魔术师，巧妙地将繁琐的信息变成了一个神秘的二维码"
      :error-correction-level="errorCorrectionLevel"
    />
    <n-radio-group v-model:value="errorCorrectionLevel">
      <n-radio-button
        v-for="errorCorrection in errorCorrectionOptions"
        :key="errorCorrection.value"
        :value="errorCorrection.value"
        :label="errorCorrection.label"
      />
    </n-radio-group>
  </n-space>
</template>
```

### 下载

下载二维码的代码实现，你也可以选择右键图片另存为。

```vue
<script lang="ts" setup>
function handleDownloadQRCode() {
  const canvas = document
    .querySelector('#qr-code')
    ?.querySelector<HTMLCanvasElement>('canvas')
  if (canvas) {
    const url = canvas.toDataURL()
    const a = document.createElement('a')
    a.download = 'QRCode.png'
    a.href = url
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
  }
}
</script>

<template>
  <n-space vertical>
    <n-qr-code id="qr-code" value="https://www.naiveui.com/" />
    <n-button @click="handleDownloadQRCode">
      下载
    </n-button>
  </n-space>
</template>
```

### 自定义渲染类型

通过设置 `type` 自定义渲染结果，提供 `canvas` 和 `svg` 两个选项。

```vue
<script lang="ts" setup>
import { ref } from 'vue'

const text = ref('雨淋湿了天空')
</script>

<template>
  <n-space>
    <n-qr-code :value="text" type="canvas" />
    <n-qr-code :value="text" type="svg" />
  </n-space>
</template>
```

## API

### QR Code Props

| 名称 | 类型 | 默认值 | 说明 | 版本 |
| --- | --- | --- | --- | --- |
| background-color | `string` | `'#FFF'` | 二维码背景颜色，值需要采用 `hex` 格式 | 2.36.0 |
| color | `string` | `'#000'` | 二维码颜色，值需要采用 `hex` 格式 | 2.36.0 |
| error-correction-level | `'L'` \| `'M'` \| `'Q'` \| `'H'` | `'M'` | 二维码纠错级别 | 2.36.0 |
| icon-background-color | `string` | `'#FFF'` | 图标背景颜色 | 2.36.0 |
| icon-border-radius | `number` | `4` | 图标背景圆角大小 | 2.36.0 |
| icon-size | `number` | `40` | 图标大小 | 2.36.0 |
| icon-src | `string` | `undefined` | 图标地址 | 2.36.0 |
| padding | `number \| string` | `12` | 二维码填充大小 | 2.36.0 |
| value | `string` | `''` | 文本信息 | 2.36.0 |
| size | `number` | `100` | 二维码大小 | 2.36.0 |
| type | `'canvas'` \| `'svg'` | `'canvas'` | 自定义二维码渲染类型 | 2.38.2 |

### 关于二维码纠错级别

二维码纠错级别是指在生成二维码时所使用的错误纠正能力，它决定了二维码在受到损坏或部分不可见时，仍然可以正确解码的能力。

二维码标准（如 QR 码）定义了四个纠错级别：L、M、Q 和 H。每个级别提供不同的纠错能力和容错性。

- `L（低）`：提供约 `7%` 的恢复能力
- `M（中）`：提供约 `15%` 的恢复能力
- `Q（高）`：提供约 `25%` 的恢复能力
- `H（最高）`：提供约 `30%` 的恢复能力

选择更高的纠错级别可以提高二维码的容错性，即在一定程度的损坏或变形下仍然能够正确解码，但同时会增加二维码的密度，使得二维码所占空间更大。

---

<!-- Source: https://www.naiveui.com/zh-CN/components/statistic.md -->

