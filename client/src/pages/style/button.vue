<template>
  <main class="min-h-screen bg-canvas">
    <div class="mx-auto max-w-form space-y-6 px-8 py-8">
      <header class="space-y-2">
        <h1 class="text-20 font-extrabold text-strong">
          控件规格 · 按钮 / 输入框 / 下拉 / 表单 / 反馈
        </h1>
        <p class="text-13 text-secondary">
          Naive UI 经 naive-theme 钉色：五色 base 600 / hover 500 / pressed 700，输入与下拉的 hover/focus 不做覆盖、走 Naive 原生规则（悬停描边上主色 500，聚焦描边 500 + 2px 主色环），圆角走控件档 6px、small 描边控件 chip 档 4px；按钮实心不落 minor：tiny 4 / small 6 / 常规 6，禁用为 Naive 原生透明度衰减。文字档：主墨 900（数据·控件字·正文·标题同墨）/ 说明 600 / 占位 500（4.6:1 过 AA）/ 禁用 400，四档收口；选中态文字走 hue text 槽 primary 700；图标档：操控把手 900、伴随与关闭 600。
        </p>
      </header>

      <section class="space-y-4 rounded-container border border-divider bg-surface p-5">
        <h2 class="text-16 font-semibold text-strong">
          实心按钮 · 五色 + 次操作
        </h2>
        <div class="flex flex-wrap items-center gap-3">
          <n-button
            v-for="h in hues"
            :key="h.key"
            :type="h.key"
          >
            {{ h.label }}
          </n-button>
          <n-button>次操作</n-button>
        </div>
      </section>

      <section class="space-y-4 rounded-container border border-divider bg-surface p-5">
        <h2 class="text-16 font-semibold text-strong">
          primary 交互态（定格列 = 实例级 overrides 钉成常驻外观）
        </h2>
        <div class="flex flex-wrap items-start gap-8">
          <div
            v-for="s in primaryStates"
            :key="s.label"
            class="flex flex-col items-center gap-2"
          >
            <n-button
              type="primary"
              :theme-overrides="s.overrides"
            >
              新建采购单
            </n-button>
            <span class="text-12 text-aux">{{ s.label }}</span>
          </div>
        </div>
        <p class="text-13 text-secondary">
          真实交互态请直接把鼠标悬停到上面的实心按钮上（hover 变亮 500、按下变深 700）。
        </p>
      </section>

      <section class="space-y-4 rounded-container border border-divider bg-surface p-5">
        <h2 class="text-16 font-semibold text-strong">
          五色 hover 定格对照（同一时刻的悬停观感）
        </h2>
        <div class="flex flex-wrap items-start gap-8">
          <div
            v-for="h in hues"
            :key="h.key"
            class="flex flex-col items-center gap-2"
          >
            <n-button
              :type="h.key"
              :theme-overrides="stuckHue(h.key, h.tier.hover)"
            >
              {{ h.label }}
            </n-button>
            <span class="text-12 text-aux">{{ h.label }} hover 500</span>
          </div>
        </div>
      </section>

      <section class="space-y-4 rounded-container border border-divider bg-surface p-5">
        <h2 class="text-16 font-semibold text-strong">
          形态变体（primary / default）
        </h2>
        <div class="flex flex-wrap items-center gap-3">
          <n-button
            type="primary"
            secondary
          >
            secondary
          </n-button>
          <n-button
            type="primary"
            dashed
          >
            dashed
          </n-button>
          <n-button
            type="primary"
            text
          >
            text
          </n-button>
          <n-button
            type="primary"
            quaternary
          >
            quaternary
          </n-button>
          <n-button
            type="primary"
            circle
          >
            圆
          </n-button>
          <n-button secondary>
            secondary
          </n-button>
          <n-button dashed>
            dashed
          </n-button>
          <n-button text>
            text
          </n-button>
          <n-button quaternary>
            quaternary
          </n-button>
          <n-button circle>
            圆
          </n-button>
        </div>
      </section>

      <section class="space-y-4 rounded-container border border-divider bg-surface p-5">
        <h2 class="text-16 font-semibold text-strong">
          尺寸（small 28 / medium 34 / large 40）
        </h2>
        <div class="flex flex-wrap items-center gap-3">
          <n-button
            type="primary"
            size="small"
          >
            small
          </n-button>
          <n-button
            type="primary"
            size="medium"
          >
            medium
          </n-button>
          <n-button
            type="primary"
            size="large"
          >
            large
          </n-button>
        </div>
      </section>

      <section class="space-y-4 rounded-container border border-divider bg-surface p-5">
        <h2 class="text-16 font-semibold text-strong">
          禁用与加载
        </h2>
        <div class="flex flex-wrap items-center gap-3">
          <n-button
            type="primary"
            disabled
          >
            新建采购单
          </n-button>
          <n-button
            type="error"
            disabled
          >
            作废单据
          </n-button>
          <n-button disabled>
            次操作
          </n-button>
          <n-button
            type="primary"
            loading
          >
            提交中
          </n-button>
        </div>
      </section>
      <section class="space-y-4 rounded-container border border-divider bg-surface p-5">
        <h2 class="text-16 font-semibold text-strong">
          输入框 · 基础态（定格列 = 实例级 overrides 钉成常驻外观）
        </h2>
        <div class="flex flex-wrap items-start gap-8">
          <div class="flex w-60 shrink-0 flex-col gap-2">
            <span class="text-12 text-aux">常规（placeholder 400）</span>
            <n-input
              v-model:value="emptyValue"

              placeholder="输入 SKU / 名称"
            />
          </div>
          <div class="flex w-60 shrink-0 flex-col gap-2">
            <span class="text-12 text-aux">有值</span>
            <n-input
              v-model:value="filledValue"
            />
          </div>
          <div class="flex w-60 shrink-0 flex-col gap-2">
            <span class="text-12 text-aux">hover 定格 500</span>
            <n-input
              v-model:value="filledValue"

              :theme-overrides="inputHoverPin"
            />
          </div>
          <div class="flex w-60 shrink-0 flex-col gap-2">
            <span class="text-12 text-aux">focus 定格 500 + 环</span>
            <n-input
              v-model:value="filledValue"

              :theme-overrides="inputFocusPin"
            />
          </div>
          <div class="flex w-60 shrink-0 flex-col gap-2">
            <span class="text-12 text-aux">禁用</span>
            <n-input
              value="不锈钢货架 A 型"

              disabled
            />
          </div>
        </div>
        <p class="text-13 text-secondary">
          真实交互请直接点进第一个输入框（悬停描边上主色 500，聚焦描边 500 + 2px 主色环；定格列只能钉住描边，环需实际聚焦查看）。
        </p>
      </section>

      <section class="space-y-4 rounded-container border border-divider bg-surface p-5">
        <h2 class="text-16 font-semibold text-strong">
          输入框 · 校验态 / 尺寸 / 多行
        </h2>
        <div class="flex flex-wrap items-start gap-8">
          <div class="flex w-60 shrink-0 flex-col gap-2">
            <span class="text-12 text-aux">status=error</span>
            <n-input
              v-model:value="errorValue"

              status="error"
            />
          </div>
          <div class="flex w-60 shrink-0 flex-col gap-2">
            <span class="text-12 text-aux">status=warning</span>
            <n-input
              v-model:value="warningValue"

              status="warning"
            />
          </div>
          <div class="flex w-60 shrink-0 flex-col gap-2">
            <span class="text-12 text-aux">status=success</span>
            <n-input
              v-model:value="successValue"

              status="success"
            />
          </div>
          <div class="flex w-60 shrink-0 flex-col gap-2">
            <span class="text-12 text-aux">size=small</span>
            <n-input
              v-model:value="filledValue"

              size="small"
            />
          </div>
          <div class="flex w-60 shrink-0 flex-col gap-2">
            <span class="text-12 text-aux">size=large</span>
            <n-input
              v-model:value="filledValue"

              size="large"
            />
          </div>
        </div>
        <n-input
          v-model:value="longValue"
          type="textarea"
          placeholder="多行备注…"
        />
        <p class="text-13 text-secondary">
          status=success 无视觉是 Naive 原生行为（Input 仅实现 warning/error 两档 status），非主题缺失。
        </p>
      </section>

      <section class="space-y-4 rounded-container border border-divider bg-surface p-5">
        <h2 class="text-16 font-semibold text-strong">
          下拉选择 · 基础态（定格列 = 实例级 overrides 钉成常驻外观）
        </h2>
        <div class="flex flex-wrap items-start gap-8">
          <div class="flex w-60 shrink-0 flex-col gap-2">
            <span class="text-12 text-aux">常规（placeholder 400）</span>
            <n-select
              v-model:value="emptySelect"

              :options="categoryOptions"
              placeholder="选择分类"
            />
          </div>
          <div class="flex w-60 shrink-0 flex-col gap-2">
            <span class="text-12 text-aux">单选有值</span>
            <n-select
              v-model:value="singleSelect"

              :options="categoryOptions"
            />
          </div>
          <div class="flex w-60 shrink-0 flex-col gap-2">
            <span class="text-12 text-aux">hover 定格 500</span>
            <n-select
              v-model:value="singleSelect"

              :options="categoryOptions"
              :theme-overrides="selectHoverPin"
            />
          </div>
          <div class="flex w-60 shrink-0 flex-col gap-2">
            <span class="text-12 text-aux">focus 定格 500 + 环</span>
            <n-select
              v-model:value="singleSelect"

              :options="categoryOptions"
              :theme-overrides="selectFocusPin"
            />
          </div>
          <div class="flex w-60 shrink-0 flex-col gap-2">
            <span class="text-12 text-aux">禁用</span>
            <n-select
              value="五金"

              :options="categoryOptions"
              disabled
            />
          </div>
          <div class="flex w-60 shrink-0 flex-col gap-2">
            <span class="text-12 text-aux">多选标签（max 2）</span>
            <n-select
              v-model:value="multiSelect"

              :options="categoryOptions"
              multiple
              :max-tag-count="2"
            />
          </div>
        </div>
        <p class="text-13 text-secondary">
          下拉面板与菜单项颜色由 theme-vars 全量供源，选中项为 hue text 槽 primary-700；面板圆角 6px、选项高亮 2px（naive-patches 分化，见 frontend.md）；真实交互请直接点开面板。
        </p>
      </section>

      <section class="space-y-4 rounded-container border border-divider bg-surface p-5">
        <h2 class="text-16 font-semibold text-strong">
          下拉选择 · 校验态
        </h2>
        <div class="flex flex-wrap items-start gap-8">
          <div class="flex w-60 shrink-0 flex-col gap-2">
            <span class="text-12 text-aux">status=error</span>
            <n-select
              v-model:value="singleSelect"

              :options="categoryOptions"
              status="error"
            />
          </div>
          <div class="flex w-60 shrink-0 flex-col gap-2">
            <span class="text-12 text-aux">status=warning</span>
            <n-select
              v-model:value="singleSelect"

              :options="categoryOptions"
              status="warning"
            />
          </div>
          <div class="flex w-60 shrink-0 flex-col gap-2">
            <span class="text-12 text-aux">status=success</span>
            <n-select
              v-model:value="singleSelect"

              :options="categoryOptions"
              status="success"
            />
          </div>
        </div>
        <p class="text-13 text-secondary">
          status=success 无视觉是 Naive 原生行为（InternalSelection 仅实现 warning/error 两档 status），非主题缺失。
        </p>
      </section>

      <section class="space-y-4 rounded-container border border-divider bg-surface p-5">
        <h2 class="text-16 font-semibold text-strong">
          表单族 · 日期与数量
        </h2>
        <div class="flex flex-wrap items-start gap-8">
          <div class="flex w-60 shrink-0 flex-col gap-2">
            <span class="text-12 text-aux">日期（formatted-value）</span>
            <n-date-picker
              v-model:formatted-value="dateValue"
              type="date"
              value-format="yyyy-MM-dd"
            />
          </div>
          <div class="flex w-60 shrink-0 flex-col gap-2">
            <span class="text-12 text-aux">日期禁用</span>
            <n-date-picker
              v-model:formatted-value="dateValue"
              type="date"
              value-format="yyyy-MM-dd"
              disabled
            />
          </div>
          <div class="flex w-60 shrink-0 flex-col gap-2">
            <span class="text-12 text-aux">数量（InputNumber）</span>
            <n-input-number
              v-model:value="numberValue"
              :min="0"
            />
          </div>
          <div class="flex w-60 shrink-0 flex-col gap-2">
            <span class="text-12 text-aux">数量禁用</span>
            <n-input-number
              v-model:value="numberValue"
              :min="0"
              disabled
            />
          </div>
        </div>
        <p class="text-13 text-secondary">
          日期按坑 50 用 formatted-value + value-format="yyyy-MM-dd"（naive 格式 token 是 date-fns 风格小写）；面板与聚焦环由 common 五色推导，预期零适配。
        </p>
      </section>

      <section class="space-y-4 rounded-container border border-divider bg-surface p-5">
        <h2 class="text-16 font-semibold text-strong">
          表单族 · 单选 / 复选 / 开关
        </h2>
        <div class="flex flex-wrap items-start gap-8">
          <div class="flex w-60 shrink-0 flex-col gap-2">
            <span class="text-12 text-aux">单选组</span>
            <n-radio-group v-model:value="radioValue">
              <n-radio value="主仓">
                主仓
              </n-radio>
              <n-radio value="次仓">
                次仓
              </n-radio>
              <n-radio
                value="在途仓"
                disabled
              >
                在途仓
              </n-radio>
            </n-radio-group>
          </div>
          <div class="flex w-60 shrink-0 flex-col gap-2">
            <span class="text-12 text-aux">复选组</span>
            <n-checkbox-group v-model:value="checkValues">
              <div class="flex flex-col gap-2">
                <n-checkbox value="批次管理">
                  批次管理
                </n-checkbox>
                <n-checkbox value="效期管理">
                  效期管理
                </n-checkbox>
                <n-checkbox value="序列号">
                  序列号
                </n-checkbox>
                <n-checkbox
                  value="已锁库位"
                  disabled
                >
                  已锁库位
                </n-checkbox>
              </div>
            </n-checkbox-group>
          </div>
          <div class="flex w-60 shrink-0 flex-col gap-2">
            <span class="text-12 text-aux">开关三态</span>
            <div class="flex flex-col gap-2">
              <div class="flex items-center gap-3">
                <n-switch v-model:value="switchOn" />
                <span class="text-13 text-body">开启</span>
              </div>
              <div class="flex items-center gap-3">
                <n-switch v-model:value="switchOff" />
                <span class="text-13 text-body">关闭</span>
              </div>
              <div class="flex items-center gap-3">
                <n-switch
                  v-model:value="switchLocked"
                  disabled
                />
                <span class="text-13 text-body">禁用</span>
              </div>
            </div>
          </div>
        </div>
        <p class="text-13 text-secondary">
          选中/勾选/开启态均为 primary 600（common 单源推导），radio / checkbox / switch 预期零适配。
        </p>
      </section>

      <section class="space-y-4 rounded-container border border-divider bg-surface p-5">
        <h2 class="text-16 font-semibold text-strong">
          反馈族 · Modal / Dialog / Drawer
        </h2>
        <div class="flex flex-wrap items-center gap-3">
          <n-button @click="showCardModal = true">
            打开卡片弹窗
          </n-button>
          <n-button @click="showConfirmModal = true">
            打开作废确认
          </n-button>
          <n-button @click="showDrawer = true">
            打开侧抽屉
          </n-button>
        </div>
        <n-modal
          v-model:show="showCardModal"
          preset="card"
          title="新增基础资料"
          :style="{ width: '520px' }"
        >
          <div class="space-y-3 text-13 text-body">
            <p>表单内容区占位：弹层内边距为 naive Card 原生，页面壳不干预。</p>
            <p>弹窗卡片圆角实测 corner.overlay 12px（naive-theme Modal 分层），遮罩与表面由 common 供源。</p>
          </div>
          <template #footer>
            <div class="flex justify-end gap-3">
              <n-button @click="showCardModal = false">
                取消
              </n-button>
              <n-button
                type="primary"
                @click="showCardModal = false"
              >
                确认
              </n-button>
            </div>
          </template>
        </n-modal>
        <n-modal
          v-model:show="showConfirmModal"
          preset="dialog"
          type="warning"
          title="作废单据"
          content="作废即反向冲正：库存回滚、操作留痕，单据状态置为已作废。"
          positive-text="作废"
          negative-text="取消"
          @positive-click="showConfirmModal = false"
        />
        <n-drawer
          v-model:show="showDrawer"
          :width="420"
        >
          <n-drawer-content
            title="单据详情"
            closable
          >
            <div class="space-y-3 text-13 text-body">
              <p>抽屉宽度为结构常量 420px；表面、分隔线与关闭按钮均由 common 供源。</p>
            </div>
            <template #footer>
              <div class="flex justify-end gap-3">
                <n-button @click="showDrawer = false">
                  关闭
                </n-button>
              </div>
            </template>
          </n-drawer-content>
        </n-drawer>
        <p class="text-13 text-secondary">
          Modal 卡片圆角走 corner.overlay 12px（naive-theme Modal 分层），Dialog 复合值由 common 五色推导；生产上 toast/confirm 走 api/toast discrete API，此处为形态定格。
        </p>
      </section>

      <section class="space-y-4 rounded-container border border-divider bg-surface p-5">
        <h2 class="text-16 font-semibold text-strong">
          反馈族 · Message / Notification
        </h2>
        <div class="space-y-3">
          <div class="flex flex-wrap items-center gap-3">
            <span class="w-60 shrink-0 text-12 text-aux">message（顶部居中）</span>
            <n-button @click="message.success('保存成功')">
              成功
            </n-button>
            <n-button @click="message.warning('库存不足，请核对')">
              警告
            </n-button>
            <n-button @click="message.error('作废失败：单据已被锁定')">
              错误
            </n-button>
            <n-button @click="message.info('数据已同步')">
              信息
            </n-button>
          </div>
          <div class="flex flex-wrap items-center gap-3">
            <span class="w-60 shrink-0 text-12 text-aux">notification（右上角）</span>
            <n-button @click="notify('success')">
              成功
            </n-button>
            <n-button @click="notify('warning')">
              警告
            </n-button>
            <n-button @click="notify('error')">
              错误
            </n-button>
            <n-button @click="notify('info')">
              信息
            </n-button>
          </div>
        </div>
        <p class="text-13 text-secondary">
          走 api/toast discrete API（生产同源：同一 overrides 单例 + zhCN locale），不依赖页面 Provider；notification 右上角堆叠、默认可关闭，四色由 common 单供。
        </p>
      </section>

      <section class="space-y-4 rounded-container border border-divider bg-surface p-5">
        <h2 class="text-16 font-semibold text-strong">
          分页 · Pagination
        </h2>
        <div class="space-y-3">
          <div class="flex flex-wrap items-center gap-3">
            <span class="w-60 shrink-0 text-12 text-aux">常规（页码模式）</span>
            <n-pagination
              v-model:page="pageValue"
              :page-count="12"
            />
          </div>
          <div class="flex flex-wrap items-center gap-3">
            <span class="w-60 shrink-0 text-12 text-aux">条数模式 + 页大小</span>
            <n-pagination
              v-model:page="pageValue"
              v-model:page-size="pageSizeValue"
              :item-count="137"
              :page-sizes="[20, 50, 100]"
              show-size-picker
            />
          </div>
          <div class="flex flex-wrap items-center gap-3">
            <span class="w-60 shrink-0 text-12 text-aux">禁用</span>
            <n-pagination
              :page="3"
              :page-count="12"
              disabled
            />
          </div>
        </div>
        <p class="text-13 text-secondary">
          ProTable 接入前的独立定格；页码项圆角走 chip 档 4px，选中项 primary-600，页大小选择器触发器钉 Pagination.peers.Select.peers.InternalSelection 同 chip（簇内统一；大小选择器走两跳 Select peers，坑 247 同型）、省略号「…」菜单吃 Popselect 钉档。字与图标=主墨 900。
        </p>
      </section>

      <section class="space-y-4 rounded-container border border-divider bg-surface p-5">
        <h2 class="text-16 font-semibold text-strong">
          下拉菜单 · Dropdown
        </h2>
        <div class="flex flex-wrap items-center gap-3">
          <n-dropdown
            trigger="click"
            placement="bottom-start"
            :options="menuOptions"
            @select="onMenuSelect"
          >
            <n-button>常规菜单</n-button>
          </n-dropdown>
          <n-dropdown
            trigger="click"
            placement="bottom-start"
            :options="dividerOptions"
            @select="onMenuSelect"
          >
            <n-button>分割线 + 禁用项</n-button>
          </n-dropdown>
          <n-dropdown
            trigger="click"
            placement="bottom-start"
            :options="groupedOptions"
            @select="onMenuSelect"
          >
            <n-button>分组标题</n-button>
          </n-dropdown>
        </div>
        <p class="text-13 text-secondary">
          面板圆角走 common 控件档 6px（与 Select 面板同档同值）；选项 hover 高亮 2px（naive-patches 分化，::before 左右内缩 4px 同心）。壳层账号菜单接线契约：trigger="click" placement="bottom-end"，options 用 个人中心 / divider / 退出登录 结构，onSelect 分发 profile / logout。
        </p>
      </section>

      <section class="space-y-4 rounded-container border border-divider bg-surface p-5">
        <h2 class="text-16 font-semibold text-strong">
          浮层提示 · Popover / Tooltip
        </h2>
        <div class="flex flex-wrap items-center gap-3">
          <n-popover
            trigger="hover"
            placement="top"
          >
            <template #trigger>
              <n-button>Popover · hover（标题 + 正文）</n-button>
            </template>
            <template #header>
              <span class="text-13 font-semibold text-strong">批次效期</span>
            </template>
            <span class="text-13 text-body">展示商品批次与效期明细，用于入库与出库的效期校验。</span>
          </n-popover>
          <n-popover
            trigger="click"
            placement="bottom"
          >
            <template #trigger>
              <n-button>Popover · click（富内容）</n-button>
            </template>
            <div class="w-70 space-y-2">
              <p class="text-13 font-semibold text-strong">
                采购单 CG-20261213-001
              </p>
              <p class="text-13 text-body">
                供应商「华南五金批发」共 6 行明细，含 2 行待入库；金额合计 ¥12,480.00。
              </p>
              <n-button
                size="tiny"
                type="primary"
              >
                查看完整单据
              </n-button>
            </div>
          </n-popover>
          <n-tooltip placement="top">
            <template #trigger>
              <n-button>Tooltip · top</n-button>
            </template>
            截断文本的完整内容提示
          </n-tooltip>
          <n-tooltip placement="right">
            <template #trigger>
              <n-button>Tooltip · right</n-button>
            </template>
            图标按钮的功能提示
          </n-tooltip>
          <n-tooltip placement="bottom">
            <template #trigger>
              <span class="inline-flex">
                <n-button disabled>禁用按钮挂提示</n-button>
              </span>
            </template>
            禁用元素外包 span 承接 hover
          </n-tooltip>
        </div>
        <p class="text-13 text-secondary">
          走 api/toast discrete API（生产同源：同一 overrides 单例 + zhCN locale），不依赖页面 Provider；notification 右上角堆叠、默认可关闭，四色由 common 单供。
        </p>
      </section>

      <section class="space-y-4 rounded-container border border-divider bg-surface p-5">
        <h2 class="text-16 font-semibold text-strong">
          空态与滚动条 · 裁量定格
        </h2>
        <div class="flex flex-wrap items-start gap-8">
          <div class="flex w-60 shrink-0 flex-col gap-2">
            <span class="text-12 text-aux">空态（文字=secondary 5.82:1）</span>
            <n-empty description="暂无数据" />
          </div>
          <div class="flex w-60 shrink-0 flex-col gap-2">
            <span class="text-12 text-aux">定制滚动条（thumb=半透明墨 strong 20%）</span>
            <div class="h-32">
              <n-scrollbar>
                <div class="space-y-2 p-3">
                  <p
                    v-for="i in 12"
                    :key="i"
                    class="text-13 text-body"
                  >
                    滚动内容行 {{ i }}——滚动条 thumb 已从 naive 硬编码透明黑改为半透明墨（strong 20% / hover 35%）。
                  </p>
                </div>
              </n-scrollbar>
            </div>
          </div>
          <div class="flex w-60 shrink-0 flex-col gap-2">
            <span class="text-12 text-aux">原生滚动条（浏览器默认，留档对照）</span>
            <div class="h-32 overflow-y-auto rounded-container border border-divider p-3">
              <p
                v-for="i in 12"
                :key="i"
                class="text-13 text-body"
              >
                原生滚动内容行 {{ i }}——原生滚动条走浏览器默认样式，不接刻度；naive 定制滚动条（下拉/NScrollbar）才吃 scrollbarColor。
              </p>
            </div>
          </div>
        </div>
        <p class="text-13 text-secondary">
          裁量定格：空态文字从 disabled 2.40 提到 secondary 5.82（达 AA，列表页空态高频）；滚动条 thumb 从硬编码透明黑改为半透明墨（strong 20%/35%，仅 naive 定制滚动条消费，原生滚动条留浏览器默认）；两者均为可回调的设计裁量。
        </p>
      </section>

      <section class="space-y-4 rounded-container border border-divider bg-surface p-5">
        <h2 class="text-16 font-semibold text-strong">
          标签 · Tag（文字档对应）
        </h2>
        <div class="flex flex-wrap items-center gap-3">
          <n-tag>默认标签（墨字 900）</n-tag>
          <n-tag type="primary">
            在途
          </n-tag>
          <n-tag type="success">
            入库完成
          </n-tag>
          <n-tag type="warning">
            效期预警
          </n-tag>
          <n-tag type="error">
            已作废
          </n-tag>
          <n-tag closable>
            可关闭（关闭图标 600）
          </n-tag>
          <n-tag
            checkable
            :checked="true"
          >
            可勾选已选
          </n-tag>
          <n-tag checkable>
            可勾选未选（墨字 900）
          </n-tag>
        </div>
        <p class="text-13 text-secondary">
          无 type 的默认标签=值=控件墨 900（多选触发器标签/DynamicTags 同源）；带 type 走各自语义槽不入中性阶；可勾选三槽同钉 900，选中态走 primary 底反白；圆角钉 chip 档 4px（勾选框仍 minor 2px）。
        </p>
      </section>

      <section class="space-y-4 rounded-container border border-divider bg-surface p-5">
        <h2 class="text-16 font-semibold text-strong">
          密表 · DataTable（文字档对应）
        </h2>
        <n-data-table
          :columns="tableColumns"
          :data="tableRows"
          size="small"
        />
        <p class="text-13 text-secondary">
          表头=次级墨 600（结构说明退位，sunken 底）；单元格=控件墨 900（数据主角）；排序箭头跟表头 600 同档（宿主内嵌指示，不与数据争墨）；行 hover=surface-hover。
        </p>
      </section>

      <section class="space-y-4 rounded-container border border-divider bg-surface p-5">
        <h2 class="text-16 font-semibold text-strong">
          表单档 · Form（标签/必填/反馈）
        </h2>
        <n-form
          label-width="88"
          label-placement="left"
        >
          <n-form-item
            label="供应商"
            required
            validation-status="error"
            feedback="请选择供应商"
          >
            <n-input
              v-model:value="formSupplier"
              placeholder="选择或输入供应商"
            />
          </n-form-item>
          <n-form-item
            label="入库数量"
            validation-status="warning"
            feedback="超过当前安全库存上限"
          >
            <n-input-number
              v-model:value="formQty"
              :min="0"
            />
          </n-form-item>
          <n-form-item
            label="单据号"
            feedback="禁用只读数据=次级墨"
          >
            <n-input
              value="CG-20261213-001"
              disabled
            />
          </n-form-item>
          <n-form-item label="备注">
            <n-input
              v-model:value="formRemark"
              placeholder="可留空"
            />
          </n-form-item>
        </n-form>
        <p class="text-13 text-secondary">
          标签=说明档 600（值=主墨 900，13:1 压 5.8:1 两倍余，同字号也分层）；必填星=error 语义色；反馈文字非状态=次级 600、错误/警告=语义色。
        </p>
      </section>

      <section class="space-y-4 rounded-container border border-divider bg-surface p-5">
        <h2 class="text-16 font-semibold text-strong">
          图标档 · 四类定格
        </h2>
        <div class="flex flex-wrap items-start gap-8">
          <div class="flex w-60 shrink-0 flex-col gap-2">
            <span class="text-12 text-aux">操控把手（控件墨 900）</span>
            <n-select
              v-model:value="iconSelect"
              :options="categoryOptions"
              clearable
            />
            <n-pagination
              v-model:page="iconPage"
              :page-count="5"
            />
          </div>
          <div class="flex w-60 shrink-0 flex-col gap-2">
            <span class="text-12 text-aux">伴随指示（次级墨 600）</span>
            <n-input
              v-model:value="iconSearch"
              placeholder="搜索 SKU / 名称"
            >
              <template #prefix>
                <svg
                  viewBox="0 0 24 24"
                  width="14"
                  height="14"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  stroke-linecap="round"
                >
                  <circle
                    cx="11"
                    cy="11"
                    r="7"
                  />
                  <path d="m20 20-3.5-3.5" />
                </svg>
              </template>
            </n-input>
            <n-empty
              description="空态插画（次级墨）"
              size="small"
            />
          </div>
          <div class="flex w-60 shrink-0 flex-col gap-2">
            <span class="text-12 text-aux">关闭钮（次级墨 600）</span>
            <n-tag closable>
              标签关闭钮
            </n-tag>
            <n-button @click="showIconDialog = true">
              弹层关闭钮
            </n-button>
          </div>
          <div class="flex w-60 shrink-0 flex-col gap-2">
            <span class="text-12 text-aux">语义图标（hue 色）</span>
            <div class="flex flex-wrap gap-3">
              <n-button
                size="tiny"
                @click="message.success('保存成功')"
              >
                success
              </n-button>
              <n-button
                size="tiny"
                @click="message.error('作废失败')"
              >
                error
              </n-button>
            </div>
            <span class="text-12 text-aux">清除钮（占位 500 / hover 次级）——选中下拉或输入后悬停可见</span>
          </div>
        </div>
        <p class="text-13 text-secondary">
          操控把手=控件墨 900（下拉展开箭头/翻页/步进/日期翻月——整个点击目标就是图标，与分页图标先例同族）；伴随指示=次级墨 600（前后缀/空态插画/排序箭头跟随宿主档）；关闭钮=次级墨 600（chrome，naive 硬编码 rgba(0,0,0,.6) 已接入刻度）；语义图标走五色不入中性阶。
        </p>
        <n-modal
          v-model:show="showIconDialog"
          preset="card"
          title="弹层关闭钮定格"
          :style="{ width: '360px' }"
        >
          <div class="text-13 text-body">
            右上角关闭钮走 common.closeIconColor=次级墨 600，圆角 corner.minor。
          </div>
        </n-modal>
      </section>
    </div>
  </main>
</template>

<script setup lang="ts">
import { ref } from 'vue';
import { NButton, NCheckbox, NCheckboxGroup, NDataTable, NDatePicker, NDrawer, NDrawerContent, NDropdown, NEmpty, NForm, NFormItem, NInput, NInputNumber, NModal, NPagination, NPopover, NRadio, NRadioGroup, NScrollbar, NSelect, NSwitch, NTag, NTooltip } from 'naive-ui';
import type { DataTableColumns, DropdownOption, GlobalThemeOverrides } from 'naive-ui';
import { message, notification } from '@/api/toast';
import { error, info, primary, success, warning, withAlpha } from '@/styles/tokens';

defineOptions({ name: 'StyleButton' });

const formSupplier = ref('');
const formQty = ref(12);
const formRemark = ref('');
const iconSelect = ref('五金');
const iconPage = ref(4);
const iconSearch = ref('');
const showIconDialog = ref(false);

const tableColumns: DataTableColumns<{ name: string; spec: string; qty: number; price: string }> = [
  { title: '商品', key: 'name' },
  { title: '规格', key: 'spec' },
  { title: '数量', key: 'qty', sorter: (a, b) => a.qty - b.qty },
  { title: '单价（元）', key: 'price' },
];
const tableRows = [
  { name: '不锈钢货架 A 型', spec: '120×45×180', qty: 24, price: '128.00' },
  { name: '五金挂件包', spec: '50 枚/包', qty: 130, price: '6.50' },
  { name: '玻璃器皿箱', spec: '24 只/箱', qty: 8, price: '45.00' },
];

const emptyValue = ref('');
const filledValue = ref('不锈钢货架 A 型');
const errorValue = ref('HW-0000');
const warningValue = ref('批号即将到期');
const successValue = ref('校验通过');
const longValue = ref('');
const emptySelect = ref(null);
const singleSelect = ref('五金');
const multiSelect = ref(['五金', '耗材', '玻璃器皿']);
const dateValue = ref('2026-12-13');
const numberValue = ref(24);
const pageValue = ref(3);
const pageSizeValue = ref(20);

const menuOptions: DropdownOption[] = [
  { label: '查看详情', key: 'view' },
  { label: '编辑', key: 'edit' },
  { label: '导出', key: 'export' },
];
const dividerOptions: DropdownOption[] = [
  { label: '查看详情', key: 'view' },
  { type: 'divider', key: 'd1' },
  { label: '作废单据', key: 'void', disabled: true },
];
const groupedOptions: DropdownOption[] = [
  {
    type: 'group',
    label: '基础操作',
    key: 'base',
    children: [
      { label: '查看详情', key: 'view' },
      { label: '编辑', key: 'edit' },
    ],
  },
  {
    type: 'group',
    label: '危险操作',
    key: 'risk',
    children: [{ label: '作废单据', key: 'void', disabled: true }],
  },
];

function onMenuSelect(key: string | number) {
  message.info(`onSelect: ${key}`);
}
const radioValue = ref('主仓');
const checkValues = ref(['批次管理']);
const switchOn = ref(true);
const switchOff = ref(false);
const switchLocked = ref(true);
const showCardModal = ref(false);
const showConfirmModal = ref(false);
const showDrawer = ref(false);

const noticeCopy = {
  success: { title: '入库完成', content: '采购单 CG-20261213-001 已入库，库存与金额已更新。' },
  warning: { title: '批号即将到期', content: '商品「不锈钢货架 A 型」有 3 件库存将于 7 天内到期，请及时处理。' },
  error: { title: '作废失败', content: '单据已被下游引用，无法作废；请先处理关联单据。' },
  info: { title: '数据已同步', content: '基础资料变更已同步至全部页签。' },
} as const;

function notify(type: keyof typeof noticeCopy) {
  notification[type]({ ...noticeCopy[type], duration: 6000 });
}

const categoryOptions = [
  { label: '五金', value: '五金' },
  { label: '耗材', value: '耗材' },
  { label: '玻璃器皿', value: '玻璃器皿' },
  { label: '包装', value: '包装' },
];

const inputHoverPin: NonNullable<GlobalThemeOverrides['Input']> = {
  border: `1px solid ${primary.hover}`,
};
const inputFocusPin: NonNullable<GlobalThemeOverrides['Input']> = {
  border: `1px solid ${primary.hover}`,
  borderFocus: `1px solid ${primary.hover}`,
  boxShadowFocus: `0 0 0 2px ${withAlpha(primary.base, 0.2)}`,
};
const selectHoverPin: NonNullable<GlobalThemeOverrides['Select']> = {
  peers: {
    InternalSelection: {
      border: `1px solid ${primary.hover}`,
    },
  },
};
const selectFocusPin: NonNullable<GlobalThemeOverrides['Select']> = {
  peers: {
    InternalSelection: {
      border: `1px solid ${primary.hover}`,
      borderFocus: `1px solid ${primary.hover}`,
      boxShadowFocus: `0 0 0 2px ${withAlpha(primary.base, 0.2)}`,
    },
  },
};

type HueKey = 'primary' | 'info' | 'success' | 'warning' | 'error';
type HueTier = Record<'base' | 'hover' | 'pressed' | 'bg' | 'surface' | 'border' | 'text', string>;

type HueDef = { key: HueKey; label: string; tier: HueTier };

const hues: HueDef[] = [
  { key: 'primary', label: '新建采购单', tier: primary },
  { key: 'info', label: '标记在途', tier: info },
  { key: 'success', label: '确认入库', tier: success },
  { key: 'warning', label: '生成预警', tier: warning },
  { key: 'error', label: '作废单据', tier: error },
];

function stuckHue(key: HueKey, color: string): GlobalThemeOverrides {
  return {
    common: {
      [`${key}Color`]: color,
      [`${key}ColorHover`]: color,
      [`${key}ColorPressed`]: color,
      [`${key}ColorSuppl`]: color,
    },
  } as GlobalThemeOverrides;
}

const primaryStates: Array<{ label: string; overrides: GlobalThemeOverrides | undefined }> = [
  { label: '常规 600', overrides: undefined },
  { label: 'hover 定格 500', overrides: stuckHue('primary', primary.hover) },
  { label: 'pressed 定格 700', overrides: stuckHue('primary', primary.pressed) },
  { label: 'focus 定格（naive 无环，观感同 hover）', overrides: stuckHue('primary', primary.hover) },
];
</script>
