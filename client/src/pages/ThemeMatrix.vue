<script setup lang="ts">
import { ref } from 'vue';
import StatusTag from '@/components/status/StatusTag.vue';

const modalOpen = ref(false);
const drawerOpen = ref(false);

const options = [
  { label: '选项一', value: 'a' },
  { label: '选项二', value: 'b' },
];
</script>

<template>
  <main class="min-h-screen bg-canvas p-6 text-body">
    <div class="mx-auto flex max-w-3xl flex-col gap-4">
      <a-card title="Button">
        <div class="flex flex-wrap items-center gap-2">
          <a-button
            size="small"
            data-size-probe="small"
          >
            小按钮
          </a-button>
          <a-button data-size-probe="medium">
            中按钮
          </a-button>
          <a-button
            size="large"
            data-size-probe="large"
          >
            大按钮
          </a-button>
        </div>
        <div class="mt-2 flex flex-wrap items-center gap-2">
          <a-button>默认</a-button>
          <a-button type="primary">
            主操作
          </a-button>
          <a-button danger>
            危险
          </a-button>
          <a-button type="text">
            文字
          </a-button>
          <a-button
            color="default"
            variant="solid"
          >
            Solid
          </a-button>
          <a-button
            type="primary"
            disabled
          >
            禁用
          </a-button>
          <a-button loading>
            加载
          </a-button>
          <a-button
            type="primary"
            loading
          >
            加载
          </a-button>
        </div>
      </a-card>

      <a-card title="Tag 与状态标签">
        <div class="flex flex-wrap items-center gap-2">
          <a-tag>默认</a-tag>
        </div>
        <div class="mt-3 flex flex-wrap items-center gap-2">
          <status-tag tone="neutral">
            草稿
          </status-tag>
          <status-tag tone="success">
            已审
          </status-tag>
          <status-tag tone="warning">
            部分退货
          </status-tag>
          <status-tag tone="danger">
            负库存
          </status-tag>
          <status-tag tone="info">
            处理中
          </status-tag>
          <status-tag tone="primary">
            进行中
          </status-tag>
        </div>
      </a-card>

      <a-card title="输入">
        <div class="flex flex-col gap-3">
          <a-input placeholder="请输入" />
          <a-input
            disabled
            placeholder="禁用"
          />
          <a-select
            :options="options"
            placeholder="请选择"
          />
        </div>
      </a-card>

      <a-card title="Form">
        <a-form layout="vertical">
          <a-form-item
            label="商品名称"
            required
          >
            <a-input placeholder="请输入" />
          </a-form-item>
          <a-form-item
            label="库存下限"
            validate-status="error"
            help="不能小于 0"
          >
            <a-input value="-1" />
          </a-form-item>
          <a-form-item
            label="备注"
            validate-status="warning"
            help="接近最大长度"
          >
            <a-input placeholder="选填" />
          </a-form-item>
          <a-form-item label="禁用项">
            <a-input
              disabled
              value="禁用"
            />
          </a-form-item>
        </a-form>
      </a-card>

      <a-card title="DatePicker">
        <div class="flex flex-col gap-3">
          <a-date-picker placeholder="选择日期" />
          <a-date-picker
            disabled
            placeholder="禁用"
          />
          <a-range-picker />
        </div>
      </a-card>

      <a-card title="Tabs">
        <a-tabs default-active-key="1">
          <a-tab-pane
            key="1"
            tab="页签一"
          >
            内容一
          </a-tab-pane>
          <a-tab-pane
            key="2"
            tab="页签二"
          >
            内容二
          </a-tab-pane>
        </a-tabs>
      </a-card>

      <a-card title="Modal">
        <a-button @click="modalOpen = true">
          打开弹窗
        </a-button>
        <a-modal
          v-model:open="modalOpen"
          title="示例弹窗"
        >
          <p>
            弹窗内容
          </p>
        </a-modal>
      </a-card>

      <a-card title="Drawer">
        <a-button @click="drawerOpen = true">
          打开抽屉
        </a-button>
        <a-drawer
          v-model:open="drawerOpen"
          title="示例抽屉"
        >
          <p>
            抽屉内容
          </p>
        </a-drawer>
      </a-card>

      <a-card title="反馈与分页">
        <div class="flex flex-col gap-3">
          <a-alert
            type="success"
            message="库存正常"
          />
          <a-alert
            type="warning"
            message="低于库存下限"
          />
          <a-alert
            type="error"
            message="负库存"
          />
          <a-pagination :total="50" />
        </div>
      </a-card>
    </div>
  </main>
</template>
