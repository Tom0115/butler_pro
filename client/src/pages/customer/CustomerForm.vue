<script setup lang="ts">
import { NButton, NForm, NFormItem, NInput } from 'naive-ui';
import FormShell from '@/components/shells/FormShell.vue';
import { CUSTOMER_TEXT_LIMITS, TEXT_LIMITS } from '@butler/api-contracts';
import { dialog } from '@/api/toast';
import { registerTabGuard } from '@/composables/tab-guard';
import { useCustomerForm } from './use-customer-form';

defineOptions({ name: 'CustomerForm' });

/**
 * 客户新建 / 编辑页（5.7，与商品表单同模式）：基础信息 / 辅助信息两段 + 底部固定操作栏。
 * 表单逻辑（装载/校验/提交）在 use-customer-form。
 * 无供应商形态；无初始欠款/信用额度（期初欠款在资金域录入，见 REQUIREMENTS 3.5）。
 */
const router = useRouter();
const route = useRoute();
const {
  isCreate,
  entityLabel,
  formRef,
  formModel,
  isDirty,
  saving,
  nameRule,
  submit,
} = useCustomerForm({
  onSavedToList: () => void router.push('/customer'),
});

// tabKey 单实例换单守卫（2026-10-09，与商品表单同模式）：导航可从任何页发起，守卫走全局
// 注册表；确认放行后 use-customer-form 的路由 watch 重装载
registerTabGuard(route.meta.tabKey ?? 'CustomerForm', async () => {
  if (!isDirty()) return true;
  return new Promise<boolean>((resolve) => {
    dialog.warning({
      title: '放弃未保存的修改？',
      content: '当前表单有未保存的修改，切换后将丢失。',
      positiveText: '放弃修改并切换',
      negativeText: '留在本页',
      onPositiveClick: () => resolve(true),
      onNegativeClick: () => resolve(false),
    });
  });
});

function cancel() {
  void router.push('/customer');
}
</script>

<template>
  <form-shell>
    <n-form
      ref="formRef"
      :model="formModel"
      label-placement="left"
      label-width="104"
    >
      <h3 class="mb-4 text-lg font-semibold text-strong">
        基础信息
      </h3>
      <div class="grid max-w-form-narrow grid-cols-2 gap-x-[56px]">
        <n-form-item
          :label="`${entityLabel}名称`"
          path="name"
          :rule="nameRule"
        >
          <n-input
            v-model:value="formModel.name"
            :maxlength="CUSTOMER_TEXT_LIMITS.name"
            clearable
          />
        </n-form-item>
        <n-form-item
          label="联系人"
          path="contact"
        >
          <n-input
            v-model:value="formModel.contact"
            :maxlength="CUSTOMER_TEXT_LIMITS.contact"
          />
        </n-form-item>
        <n-form-item
          label="联系电话"
          path="phone"
        >
          <n-input
            v-model:value="formModel.phone"
            :maxlength="CUSTOMER_TEXT_LIMITS.phone"
          />
        </n-form-item>
        <n-form-item
          label="邮箱"
          path="email"
        >
          <n-input
            v-model:value="formModel.email"
            :maxlength="CUSTOMER_TEXT_LIMITS.email"
          />
        </n-form-item>
        <n-form-item
          label="联系地址"
          path="address"
        >
          <n-input
            v-model:value="formModel.address"
            :maxlength="CUSTOMER_TEXT_LIMITS.address"
            placeholder="请输入详细地址"
          />
        </n-form-item>
      </div>

      <h3 class="mt-6 mb-4 text-lg font-semibold text-strong">
        辅助信息
      </h3>
      <div class="grid max-w-form-narrow grid-cols-2 gap-x-[56px]">
        <n-form-item
          label="客户税号"
          path="taxNo"
        >
          <n-input
            v-model:value="formModel.taxNo"
            :maxlength="CUSTOMER_TEXT_LIMITS.taxNo"
          />
        </n-form-item>
        <n-form-item
          label="开户银行"
          path="bankName"
        >
          <n-input
            v-model:value="formModel.bankName"
            :maxlength="CUSTOMER_TEXT_LIMITS.bankName"
          />
        </n-form-item>
        <n-form-item
          label="银行账号"
          path="bankAccount"
        >
          <n-input
            v-model:value="formModel.bankAccount"
            :maxlength="CUSTOMER_TEXT_LIMITS.bankAccount"
          />
        </n-form-item>
        <n-form-item
          label="微信号"
          path="wechat"
        >
          <n-input
            v-model:value="formModel.wechat"
            :maxlength="CUSTOMER_TEXT_LIMITS.wechat"
          />
        </n-form-item>
        <n-form-item
          label="备注"
          path="remark"
          class="col-span-2"
        >
          <n-input
            v-model:value="formModel.remark"
            type="textarea"
            :rows="2"
            :maxlength="TEXT_LIMITS.remark"
          />
        </n-form-item>
      </div>
    </n-form>

    <template #footer>
      <n-button @click="cancel">
        取 消
      </n-button>
      <n-button
        v-if="isCreate"
        :loading="saving"
        @click="submit('saveAndNew')"
      >
        保存并新增
      </n-button>
      <n-button
        type="primary"
        :loading="saving"
        @click="submit('save')"
      >
        保 存
      </n-button>
    </template>
  </form-shell>
</template>
