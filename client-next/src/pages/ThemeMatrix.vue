<script setup lang="ts">
import {
  Alert as AntAlert,
  Button as AntButton,
  Card as AntCard,
  Input as AntInput,
  Pagination as AntPagination,
  Select as AntSelect,
  Tag as AntTag,
} from 'antdv-next';
import StatusTag from '@/components/status/StatusTag.vue';

const options = [
  { label: '选项一', value: 'a' },
  { label: '选项二', value: 'b' },
];
</script>

<template>
  <main class="min-h-screen bg-canvas p-6 text-body">
    <div class="mx-auto flex max-w-3xl flex-col gap-4">
      <ant-card title="Button">
        <div class="flex flex-wrap items-center gap-2">
          <ant-button>默认</ant-button>
          <ant-button type="primary">
            主操作
          </ant-button>
          <ant-button danger>
            危险
          </ant-button>
          <ant-button type="text">
            文字
          </ant-button>
          <ant-button
            type="primary"
            disabled
          >
            禁用
          </ant-button>
        </div>
      </ant-card>

      <ant-card title="Tag 与状态标签">
        <div class="flex flex-wrap items-center gap-2">
          <ant-tag>默认</ant-tag>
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
      </ant-card>

      <ant-card title="输入">
        <div class="flex flex-col gap-3">
          <ant-input placeholder="请输入" />
          <ant-select
            :options="options"
            placeholder="请选择"
          />
        </div>
      </ant-card>

      <ant-card title="反馈与分页">
        <div class="flex flex-col gap-3">
          <ant-alert
            type="success"
            message="库存正常"
          />
          <ant-alert
            type="warning"
            message="低于库存下限"
          />
          <ant-alert
            type="error"
            message="负库存"
          />
          <ant-pagination :total="50" />
        </div>
      </ant-card>
    </div>
  </main>
</template>
