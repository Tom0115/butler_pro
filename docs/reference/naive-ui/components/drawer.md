# 抽屉 Drawer

我感觉和 Modal 功能差不太多，位置有点差别。

> **提示**
>
> 如果你需要使用 `n-drawer-content`，`n-drawer` 的 `native-scrollbar` 需要保持为 `true`。

## 演示

### 基础用法

```vue
<script lang="ts" setup>
import type { DrawerPlacement } from 'naive-ui'
import { ref } from 'vue'

const active = ref(false)
const placement = ref<DrawerPlacement>('right')
function activate(place: DrawerPlacement) {
  active.value = true
  placement.value = place
}
</script>

<template>
  <n-button-group>
    <n-button @click="activate('top')">
      上
    </n-button>
    <n-button @click="activate('right')">
      右
    </n-button>
    <n-button @click="activate('bottom')">
      下
    </n-button>
    <n-button @click="activate('left')">
      左
    </n-button>
  </n-button-group>
  <n-drawer v-model:show="active" :width="502" :placement="placement">
    <n-drawer-content title="斯通纳">
      《斯通纳》是美国作家约翰·威廉姆斯在 1965 年出版的小说。
    </n-drawer-content>
  </n-drawer>
</template>
```

### 多个抽屉

```vue
<script lang="ts" setup>
import { ref } from 'vue'

const showOuter = ref(false)
const showInner = ref(false)

function doShowOuter() {
  showOuter.value = true
}

function doShowInner() {
  showInner.value = true
}
</script>

<template>
  <n-button @click="doShowOuter">
    来一个！
  </n-button>
  <n-drawer v-model:show="showOuter" :width="502">
    <n-drawer-content title="斯通纳">
      《斯通纳》是美国作家约翰·威廉姆斯在 1965 年出版的小说。
      <template #footer>
        <n-button @click="doShowInner">
          再来一个！
        </n-button>
      </template>
    </n-drawer-content>
    <n-drawer v-model:show="showInner" :width="251">
      <n-drawer-content title="斯通纳">
        《斯通纳》是美国作家约翰·威廉姆斯在 1965 年出版的小说。
      </n-drawer-content>
    </n-drawer>
  </n-drawer>
</template>
```

### 可关闭

在 `n-drawer-content` 设定 `closable`。

```vue
<script lang="ts" setup>
import { ref } from 'vue'

const show = ref(false)
</script>

<template>
  <n-button @click="show = true">
    打开
  </n-button>
  <n-drawer v-model:show="show" :width="502">
    <n-drawer-content title="斯通纳" closable>
      《斯通纳》是美国作家约翰·威廉姆斯在 1965 年出版的小说。
    </n-drawer-content>
  </n-drawer>
</template>
```

### 显示在指定区域

你可以通过设定 `to` 属性来自定义显示区域。记得要设定 `:trap-focus="false"` 和 `:block-scroll="false"`，否则 drawer 外的内容将无法被聚焦，body 也将无法滚动。

```vue
<script lang="ts" setup>
import type { DrawerPlacement } from 'naive-ui'
import { ref } from 'vue'

const active = ref(false)
const placement = ref<DrawerPlacement>('right')
function activate(place: DrawerPlacement) {
  active.value = true
  placement.value = place
}
</script>

<template>
  <n-button-group>
    <n-button @click="activate('top')">
      上
    </n-button>
    <n-button @click="activate('right')">
      右
    </n-button>
    <n-button @click="activate('bottom')">
      下
    </n-button>
    <n-button @click="activate('left')">
      左
    </n-button>
  </n-button-group>
  <div
    id="drawer-target"
    style="
      position: relative;
      width: 100%;
      height: 300px;
      border: 1px solid rgba(128, 128, 128, 0.2);
      margin-top: 10px;
      display: flex;
      align-items: center;
      justify-content: center;
      overflow: hidden;
    "
  >
    显示区域
  </div>
  <n-drawer
    v-model:show="active"
    :width="200"
    :height="200"
    :placement="placement"
    :trap-focus="false"
    :block-scroll="false"
    to="#drawer-target"
  >
    <n-drawer-content title="斯通纳">
      《斯通纳》是美国作家约翰·威廉姆斯在 1965 年出版的小说。
    </n-drawer-content>
  </n-drawer>
</template>
```

### 自定义头部和底部内容

```vue
<script lang="ts" setup>
import { ref } from 'vue'

const active = ref(false)
function activate() {
  active.value = true
}
</script>

<template>
  <n-button-group>
    <n-button @click="activate">
      打开
    </n-button>
  </n-button-group>
  <n-drawer v-model:show="active" :width="502">
    <n-drawer-content>
      <template #header>
        Header
      </template>
      <template #footer>
        <n-button>Footer</n-button>
      </template>
    </n-drawer-content>
  </n-drawer>
</template>
```

### 滚动内容

这是一个滚动内容的演示。

```vue
<script lang="ts" setup>
import { ref } from 'vue'

const show = ref(false)
</script>

<template>
  <n-button @click="show = !show">
    打开
  </n-button>
  <n-drawer v-model:show="show" :width="480">
    <n-drawer-content title="Stoner" :native-scrollbar="false">
      William Stoner is born on a small farm in 1891. One day his father
      suggests he should attend the University of Missouri to study agriculture.
      Stoner agrees but, while studying a compulsory literature course, he
      quickly falls in love with literary studies. Without telling his parents,
      Stoner quits the agriculture program and studies only the humanities. He
      completes his MA in English and begins teaching. In graduate school, he is
      friendly with fellow students Gordon Finch and Dave Masters. World War I
      begins, and Gordon and Dave enlist. Despite pressure from Gordon, Stoner
      decides to remain in school during the war. Masters is killed in France,
      while Finch sees action and becomes an officer. At a faculty party, Stoner
      meets and becomes infatuated with a young woman named Edith, who is
      staying with an aunt for a few weeks. Stoner woos Edith, and she agrees to
      marry him. Stoner's marriage to Edith is bad from the start. It gradually
      becomes clear that Edith has profound emotional problems. Significantly,
      she is bitter about having cancelled a trip to Europe with her aunt to
      marry Stoner. After three years of marriage, Edith suddenly informs Stoner
      that she wants a baby. She suddenly becomes passionate sexually, but this
      period is brief. When their daughter Grace is born, Edith remains
      bedridden for nearly a year, and Stoner largely cares for their child
      alone. He grows close with his young daughter, who spends most of her time
      with him in his study. Stoner gradually realizes that Edith is waging a
      campaign to separate him from his daughter emotionally. For the most part,
      Stoner accepts Edith's mistreatment. He begins to teach with more
      enthusiasm, but still, year in and year out, his marriage with Edith
      remains perpetually unsatisfactory and fraught. Grace becomes an unhappy,
      secretive child who smiles and laughs often but is emotionally hollow. At
      the University, Finch becomes the acting dean of the faculty. Stoner feels
      compelled by his conscience to fail a student named Charles Walker. He is
      a close protégé of a colleague, Professor Hollis Lomax, and like him is
      physically disabled. The student is clearly dishonest and cannot fulfil
      the requirements of Stoner's course but, despite this, the decision to
      expel or retain Walker is put on hold. After his promotion to head of the
      department, Lomax takes every opportunity to exact revenge upon Stoner
      throughout the rest of his career. A collaboration between Stoner and a
      younger instructor in the department, Katherine Driscoll, develops into a
      romantic love affair. Ironically, after the affair begins, Stoner's
      relationships with Edith and Grace also improve. At some point, Edith
      finds out about the affair, but does not seem to mind it. When Lomax
      learns about it, however, he begins to put pressure on Katherine, who also
      teaches in the English department. Stoner and Driscoll agree it best to
      end the affair so as not to derail the academic work they both feel called
      to follow. Katherine quietly slips out of town, never to be seen by him
      again. Eventually, Stoner, older now and hard of hearing, is beginning to
      become a legendary figure in the English department despite Lomax's
      opposition. He begins to spend more time at home, ignoring Edith's signs
      of displeasure at his presence. Entering adulthood, Grace enrolls at the
      University of Missouri. The following year, Grace announces she is
      pregnant and marries the father of her child. Grace's husband enlists in
      the army and dies before the baby is born. Grace goes to St. Louis with
      the baby to live with her husband's parents. She visits Stoner and Edith
      occasionally, and Stoner realizes that Grace has developed a drinking
      problem. As Stoner's life is coming to an end, his daughter Grace comes to
      visit him. Deeply unhappy and addicted to alcohol, Grace halfheartedly
      tries to reconcile with Stoner, and he sees that his daughter, like her
      mother, will never be happy. When Grace leaves, Stoner feels as though the
      young child that he loved died long ago. Stoner thinks back over his life.
      He thinks about where he failed, and wonders if he could have been more
      loving to Edith, if he could have been stronger, or if he could have
      helped her more. Later, he believes that he is wrong to think of himself
      as a failure. During an afternoon when he is alone, he sees various young
      students passing by on their way to class outside his window, and he dies,
      dropping his copy of the one book that he published years earlier as a
      young professor.
    </n-drawer-content>
  </n-drawer>
</template>
```

### 可调整宽高的抽屉

记得使用 `resizable` 的时候配合 `default-width` 或者 `default-height`。

```vue
<script lang="ts" setup>
import type { DrawerPlacement } from 'naive-ui'
import { ref } from 'vue'

const active = ref(false)
const placement = ref<DrawerPlacement>('right')
function activate(place: DrawerPlacement) {
  active.value = true
  placement.value = place
}
</script>

<template>
  <n-button-group>
    <n-button @click="activate('top')">
      上
    </n-button>
    <n-button @click="activate('right')">
      右
    </n-button>
    <n-button @click="activate('bottom')">
      下
    </n-button>
    <n-button @click="activate('left')">
      左
    </n-button>
  </n-button-group>
  <n-drawer
    v-model:show="active"
    :default-width="502"
    :placement="placement"
    resizable
  >
    <n-drawer-content title="斯通纳">
      《斯通纳》是美国作家约翰·威廉姆斯在 1965 年出版的小说。
    </n-drawer-content>
  </n-drawer>
</template>
```

## API

### Drawer Props

| 名称 | 类型 | 默认值 | 说明 | 版本 |
| --- | --- | --- | --- | --- |
| auto-focus | `boolean` | `true` | 是否自动聚焦 Drawer 第一个可聚焦的元素 | 2.24.2 |
| block-scroll | `boolean` | `true` | 是否在打开时禁用 body 滚动 | 2.28.3 |
| close-on-esc | `boolean` | `true` | 是否在摁下 Esc 键的时候关闭 Drawer | 2.24.2 |
| content-class | `string` | `undefined` | 抽屉可滚动内容节点的类名 | 2.37.0 |
| content-style | `string \| Object` | `undefined` | 抽屉可滚动内容节点的样式 |  |
| default-width | `number \| string` | `251` | 抽屉的默认宽度，在位置是 `left` 和 `right` 时生效 | 2.31.0 |
| default-height | `number \| string` | `251` | 抽屉的默认高度，在位置是 `top` 和 `bottom` 时生效 | 2.31.0 |
| display-directive | `'if' \| 'show'` | `'if'` | `n-drawer` 在控制内容是否渲染时使用的指令，`'if'` 对应 `v-if`，`'show'` 对应 `v-show` |  |
| height | `number \| string` | `undefined` | 抽屉的高度，在位置是 `top` 和 `bottom` 时生效 |  |
| mask-closable | `boolean` | `true` | 点击遮罩时是否发出 `update:show` 事件 |  |
| max-width | `number` | `undefined` | 拖动时的最大宽度 | 2.35.0 |
| max-height | `number` | `undefined` | 拖动时的最大高度 | 2.35.0 |
| min-width | `number` | `undefined` | 拖动时的最小宽度 | 2.35.0 |
| min-height | `number` | `undefined` | 拖动时的最小高度 | 2.35.0 |
| native-scrollbar | `boolean` | `true` | 是否使用原生滚动 |  |
| placement | `'top' \| 'right' \| 'bottom' \| 'left'` | `'right'` | 抽屉展示的位置 |  |
| resizable | `boolean` | `false` | 抽屉是否可以调整宽度、高度 | 2.31.0 |
| scrollbar-props | `ScrollbarProps` | `undefined` | 属性参考 [Scrollbar props](https://www.naiveui.com/zh-CN/components/scrollbar.md#Scrollbar-Props) |  |
| show | `boolean` | `false` | 是否展示抽屉 |  |
| show-mask | `boolean \| 'transparent'` | `true` | 是否显示遮罩，如果设为 `'transparent'` 会展示透明遮罩，如果设为 `false` 会禁用 `trap-focus` | 2.28.3 |
| to | `string \| HTMLElement` | `'body'` | 抽屉出现的区域 |  |
| trap-focus | `boolean` | `true` | 是否将焦点锁定在 Drawer 内部 | 2.24.2 |
| width | `number \| string` | `undefined` | 抽屉的宽度，在位置是 `left` 和 `right` 时生效 |  |
| z-index | `number` | `undefined` | 抽屉的 z-index | 2.24.0 |
| on-after-enter | `() => void` | `undefined` | Drawer 出现后的回调 | 2.28.0 |
| on-after-leave | `() => void` | `undefined` | Drawer 关闭后的回调 | 2.28.0 |
| on-esc | `() => void` | `undefined` | 焦点在 Drawer 内部时按下 Esc 键的回调 | 2.24.2 |
| on-mask-click | `(e: MouseEvent) => void` | `undefined` | 点击遮罩的回调 |  |
| on-update:height | `(height: number) => void` | `undefined` | 抽屉高度改变时执行的回调函数 | 2.31.0 |
| on-update:show | `(show: boolean) => void` | `undefined` | 抽屉显示状态改变时执行的回调函数 |  |
| on-update:width | `(width: number) => void` | `undefined` | 抽屉宽度改变时执行的回调函数 | 2.31.0 |

### DrawerContent Props

| 名称 | 类型 | 默认值 | 说明 | 版本 |
| --- | --- | --- | --- | --- |
| body-class | `string` | `undefined` | 主体 body 的类名 | 2.37.0 |
| body-style | `string \| Object` | `undefined` | 主体 body 的样式 |  |
| body-content-class | `string` | `undefined` | 主体可滚动内容节点的类名 | 2.37.0 |
| body-content-style | `string \| Object` | `undefined` | 主体可滚动内容节点的样式 |  |
| closable | `boolean` | `false` | 是否可关闭 |  |
| footer-class | `string` | `undefined` | 主体 footer 的类名 | 2.37.0 |
| footer-style | `string \| Object` | `undefined` | 主体 footer 的样式 |  |
| header-class | `string` | `undefined` | 主体 header 的类名 | 2.37.0 |
| header-style | `string \| Object` | `undefined` | 主体 header 的样式 |  |
| native-scrollbar | `boolean` | `true` | 主体部分是否使用原生滚动条 |  |
| scrollbar-props | `ScrollbarProps` | `undefined` | 属性参考 [Scrollbar props](https://www.naiveui.com/zh-CN/components/scrollbar.md#Scrollbar-Props) |  |
| title | `string` | `undefined` | 主体的标题 |  |

### Drawer Slots

| 名称    | 参数 | 说明       |
| ------- | ---- | ---------- |
| default | `()` | 抽屉的内容 |

### DrawerContent Slots

| 名称    | 参数 | 说明                   |
| ------- | ---- | ---------------------- |
| default | `()` | 抽屉主体的内容         |
| footer  | `()` | 抽屉主体 footer 的内容 |
| header  | `()` | 抽屉主体 header 的内容 |

---

<!-- Source: https://www.naiveui.com/zh-CN/components/marquee.md -->

