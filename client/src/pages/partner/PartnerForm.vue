<script setup lang="ts">
import { NButton, NForm, NFormItem, NInput, NTooltip } from 'naive-ui';
import AppIcon from '@/components/ui/AppIcon.vue';
import FormShell from '@/components/page/FormShell.vue';
import MoneyInput from '@/components/ui/MoneyInput.vue';
import { usePartnerForm } from './use-partner-form';

defineOptions({ name: 'PartnerForm' });

/**
 * 客户/供应商新建 / 编辑页（5.7，与商品表单同模式）：基础信息 / 辅助信息两段 + 底部固定操作栏。
 * 表单逻辑（装载/校验/提交）在 use-partner-form，客户/供应商形态由路由 meta.kind 区分
 * （基础信息两类一致；辅助信息中客户税号/银行字段仅客户有）。
 */
const router = useRouter();
const { isCustomer, isCreate, entityLabel, balanceLabel, balanceHelp, formRef, formModel, saving, nameRule, submit } =
  usePartnerForm({ onSavedToList: () => void router.push(isCustomer ? '/customer' : '/purchase/supplier') });

function cancel() {
  void router.push(isCustomer ? '/customer' : '/purchase/supplier');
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
      <h3 class="mb-[16px] text-[16px] font-semibold text-black/88">
        基础信息
      </h3>
      <div class="grid max-w-[720px] grid-cols-2 gap-x-[56px]">
        <n-form-item
          :label="`${entityLabel}名称`"
          path="name"
          :rule="nameRule"
        >
          <n-input
            v-model:value="formModel.name"
            :maxlength="100"
            clearable
            placeholder="重名会被拦截"
          />
        </n-form-item>
        <n-form-item
          :label="balanceLabel"
          path="openingBalance"
        >
          <money-input
            v-model:model-value="formModel.openingBalance"
            :precision="2"
            min="-99999999"
            max="99999999"
            class="w-full"
          />
          <n-tooltip :style="{ maxWidth: '260px' }">
            <template #trigger>
              <app-icon
                name="circle-help"
                :size="14"
                class="ml-[8px]! flex-none cursor-help text-black/35"
              />
            </template>
            {{ balanceHelp }}
          </n-tooltip>
        </n-form-item>
        <n-form-item
          label="联系人"
          path="contact"
        >
          <n-input
            v-model:value="formModel.contact"
            :maxlength="50"
            placeholder="请输入"
          />
        </n-form-item>
        <n-form-item
          label="联系电话"
          path="phone"
        >
          <n-input
            v-model:value="formModel.phone"
            :maxlength="20"
            placeholder="请输入"
          />
        </n-form-item>
        <n-form-item
          label="邮箱"
          path="email"
        >
          <n-input
            v-model:value="formModel.email"
            :maxlength="100"
            placeholder="请输入"
          />
        </n-form-item>
        <n-form-item
          label="联系地址"
          path="address"
        >
          <n-input
            v-model:value="formModel.address"
            :maxlength="200"
            placeholder="请输入详细地址"
          />
        </n-form-item>
      </div>

      <h3 class="mt-[24px] mb-[16px] text-[16px] font-semibold text-black/88">
        辅助信息
      </h3>
      <div class="grid max-w-[720px] grid-cols-2 gap-x-[56px]">
        <n-form-item
          label="微信号"
          path="wechat"
        >
          <n-input
            v-model:value="formModel.wechat"
            :maxlength="50"
            placeholder="请输入"
          />
        </n-form-item>
        <n-form-item
          v-if="isCustomer"
          label="客户税号"
          path="taxNo"
        >
          <n-input
            v-model:value="formModel.taxNo"
            :maxlength="50"
            placeholder="对公开票用"
          />
        </n-form-item>
        <n-form-item
          label="开户银行"
          path="bankName"
        >
          <n-input
            v-model:value="formModel.bankName"
            :maxlength="100"
            placeholder="请输入"
          />
        </n-form-item>
        <n-form-item
          label="银行账号"
          path="bankAccount"
        >
          <n-input
            v-model:value="formModel.bankAccount"
            :maxlength="50"
            placeholder="请输入"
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
            :maxlength="200"
            placeholder="请输入"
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
