<script setup lang="ts">
import ListShell from '@/components/list-shell.vue';
import {
  NButton,
  NForm,
  NFormItem,
  NInput,
  NModal,
  NPopconfirm,
  type FormInst,
  type FormItemRule,
} from 'naive-ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
import type { CustomerDto, SupplierDto } from '@butler/api-contracts';
import { partnerApi } from '@/api/partner';
import { AgTable, cellRendererFn, type AgTableColumn } from '@/components/ag-table';
import AppIcon from '@/components/app-icon/app-icon.vue';
import MoneyInput from '@/components/money-input/money-input.vue';
import SearchInput from '@/components/search-input/search-input.vue';
import { usePermission } from '@/composables/use-permission';
import { useDebounced } from '@/composables/use-debounced';
import { usePagination } from '@/composables/use-pagination';
import { useQuickCreateParam } from '@/composables/use-quick-create';
import { toastSuccess } from '@/api/toast';
import { money } from '@/utils/format';

type PartnerRow = SupplierDto | CustomerDto;

/** 编辑态：id = 0 表示新建 */
type EditingTarget = { id: number };

/**
 * 供应商/客户管理共享页（3.1/5.7，kind 分支模式同 fund/balance-page）：
 * 列表 + 搜索 + 分页 + 建档/编辑弹窗 + 删除。名称唯一由后端拦截；
 * 期初应收/应付随建档录入，余额页（M5）按流水实时推导。
 * 菜单"新增"快捷入口（/product/<kind>/create 重定向带 ?create=1）：进入即开新建弹窗。
 */
const props = defineProps<{ kind: 'supplier' | 'customer' }>();

const isSupplier = computed(() => props.kind === 'supplier');
const entityLabel = computed(() => (isSupplier.value ? '供应商' : '客户'));
const balanceLabel = computed(() => (isSupplier.value ? '期初应付' : '期初应收'));

const queryClient = useQueryClient();
const { has } = usePermission();
const canManage = has('product.manage');

const keyword = ref('');
const debouncedKeyword = useDebounced(keyword);
const { page, pageSize, setPage, pagination } = usePagination();

const listQuery = useQuery({
  queryKey: ['partner', computed(() => props.kind), 'list', { page, pageSize, keyword: debouncedKeyword }],
  queryFn: () =>
    isSupplier.value
      ? partnerApi.supplierList({ page: page.value, pageSize: pageSize.value, keyword: debouncedKeyword.value || undefined })
      : partnerApi.customerList({ page: page.value, pageSize: pageSize.value, keyword: debouncedKeyword.value || undefined }),
  placeholderData: (prev) => prev,
});
const { data: listData, isFetching, refetch } = listQuery;

const editing = ref<EditingTarget | null>(null);
const formRef = ref<FormInst | null>(null);
// 联系人/电话/地址/期初/备注两类共有；邮箱及之后为客户专属（供应商分支不提交）
const emptyForm = () => ({
  name: '',
  contact: '',
  phone: '',
  address: '',
  email: '',
  wechat: '',
  taxNo: '',
  bankName: '',
  bankAccount: '',
  openingBalance: '',
  remark: '',
});
const formModel = reactive(emptyForm());
const { mutateAsync: saveAsync, isPending: saving } = useMutation({
  mutationFn: (values: typeof formModel) => {
    const base = {
      name: values.name.trim(),
      contact: values.contact.trim() || null,
      phone: values.phone.trim() || null,
      address: values.address.trim() || null,
      openingBalance: values.openingBalance || '0',
      remark: values.remark.trim() || null,
    };
    if (isSupplier.value) {
      return editing.value?.id
        ? partnerApi.supplierUpdate({ id: editing.value.id, ...base })
        : partnerApi.supplierCreate(base);
    }
    const body = {
      ...base,
      email: values.email.trim() || null,
      wechat: values.wechat.trim() || null,
      taxNo: values.taxNo.trim() || null,
      bankName: values.bankName.trim() || null,
      bankAccount: values.bankAccount.trim() || null,
    };
    return editing.value?.id
      ? partnerApi.customerUpdate({ id: editing.value.id, ...body })
      : partnerApi.customerCreate(body);
  },
  onSuccess: () => {
    toastSuccess('保存成功');
    editing.value = null;
    void queryClient.invalidateQueries({ queryKey: ['partner', props.kind] });
  },
});

const { mutate: deleteMutate } = useMutation({
  mutationFn: (id: number) =>
    isSupplier.value ? partnerApi.supplierDelete({ id }) : partnerApi.customerDelete({ id }),
  onSuccess: () => {
    toastSuccess('删除成功');
    void queryClient.invalidateQueries({ queryKey: ['partner', props.kind] });
  },
});

// 菜单"新增"快捷入口：进入即开新建弹窗
useQuickCreateParam(() => (editing.value = { id: 0 }));

// 打开时清残留再灌值（防回显串值，见 3b308db 提交教训）
watch(editing, (e) => {
  if (!e) return;
  Object.assign(formModel, emptyForm());
  formRef.value?.restoreValidation();
  if (e.id !== 0) {
    const row = listData.value?.list.find((r) => r.id === e.id);
    if (row) {
      formModel.name = row.name;
      formModel.contact = row.contact ?? '';
      formModel.phone = row.phone ?? '';
      formModel.address = row.address ?? '';
      formModel.openingBalance = row.openingBalance;
      formModel.remark = row.remark ?? '';
      if (!isSupplier.value) {
        const c = row as CustomerDto;
        formModel.email = c.email ?? '';
        formModel.wechat = c.wechat ?? '';
        formModel.taxNo = c.taxNo ?? '';
        formModel.bankName = c.bankName ?? '';
        formModel.bankAccount = c.bankAccount ?? '';
      }
    }
  }
});

const nameRule: FormItemRule = {
  required: true,
  message: `请输入${entityLabel.value}名称`,
  trigger: 'blur',
};

async function handleOk(): Promise<boolean> {
  try {
    await formRef.value?.validate();
  } catch {
    return false;
  }
  try {
    await saveAsync(formModel);
    return true;
  } catch {
    return false;
  }
}

const columns = computed<AgTableColumn<PartnerRow>[]>(() => [
  { field: 'name', headerName: '名称', width: isSupplier.value ? 200 : 220, tooltipField: 'name' },
  ...(isSupplier.value
    ? ([
        { field: 'contact', headerName: '联系人', width: 100, valueFormatter: (p: { value?: string | null }) => p.value ?? '—' },
        { field: 'phone', headerName: '电话', width: 130, valueFormatter: (p: { value?: string | null }) => p.value ?? '—' },
        { field: 'address', headerName: '地址', flex: 1, minWidth: 140, tooltipField: 'address', valueFormatter: (p: { value?: string | null }) => p.value ?? '—' },
      ] as AgTableColumn<PartnerRow>[])
    : ([
        { field: 'phone', headerName: '电话', width: 140, valueFormatter: (p: { value?: string | null }) => p.value ?? '—' },
      ] as AgTableColumn<PartnerRow>[])),
  { field: 'openingBalance', headerName: balanceLabel.value, width: 120, valueFormatter: (p) => money(p.value) },
  {
    field: 'remark',
    headerName: '备注',
    flex: 1,
    minWidth: 120,
    tooltipField: 'remark',
    valueFormatter: (p) => p.value ?? '—',
  },
  { field: 'createdAt', headerName: '创建时间', width: 170 },
  ...(canManage
    ? ([
        {
          colId: 'actions',
          headerName: '操作',
          width: 130,
          pinned: 'right' as const,
          cellRenderer: cellRendererFn<PartnerRow, unknown>((p) => {
            const row = p.data;
            if (!row) return null;
            return h('span', { style: { display: 'inline-flex', gap: '4px' } }, [
              h(
                NButton,
                { text: true, type: 'primary', size: 'small', onClick: () => (editing.value = { id: row.id }) },
                () => '编辑',
              ),
              h(
                NPopconfirm,
                { onPositiveClick: () => deleteMutate(row.id) },
                {
                  default: () => `删除后不可恢复，确认删除该${entityLabel.value}？`,
                  trigger: () => h(NButton, { text: true, type: 'error', size: 'small' }, () => '删除'),
                },
              ),
            ]);
          }),
        },
      ] as AgTableColumn<PartnerRow>[])
    : []),
]);
</script>

<template>
  <ListShell>
    <div style="margin-bottom: 16px; display: flex; gap: 8px">
      <SearchInput
        v-model:value="keyword"
        placeholder="名称 / 联系人 / 电话"
        style="width: 240px"
        @update:value="() => setPage(1)"
      />
      <NButton @click="() => refetch()">
        <template #icon>
          <AppIcon
            name="refresh"
            :size="14"
          />
        </template>
      </NButton>
      <NButton
        v-if="canManage"
        type="primary"
        @click="editing = { id: 0 }"
      >
        <template #icon>
          <AppIcon
            name="plus"
            :size="14"
          />
        </template>
        新增{{ entityLabel }}
      </NButton>
    </div>

    <AgTable
      row-key="id"
      :persistence-key="`product.${kind}`"
      :columns="columns"
      :row-data="listData?.list"
      :loading="isFetching"
      :pagination="pagination(listData?.total ?? 0)"
    />

    <NModal
      :show="!!editing"
      preset="card"
      :title="editing?.id ? `编辑${entityLabel}` : `新增${entityLabel}`"
      style="width: 520px"
      @update:show="(v: boolean) => !v && (editing = null)"
    >
      <NForm
        ref="formRef"
        :model="formModel"
        label-placement="left"
        :label-width="92"
        :show-require-mark="true"
      >
        <NFormItem
          :label="`${entityLabel}名称`"
          path="name"
          :rule="nameRule"
        >
          <NInput
            v-model:value="formModel.name"
            :maxlength="100"
            placeholder="重名会被拦截"
          />
        </NFormItem>
        <div style="display: flex; gap: 12px">
          <NFormItem
            label="联系人"
            path="contact"
            style="width: 50%"
          >
            <NInput
              v-model:value="formModel.contact"
              :maxlength="50"
            />
          </NFormItem>
          <NFormItem
            label="电话"
            path="phone"
            style="width: 50%"
          >
            <NInput
              v-model:value="formModel.phone"
              :maxlength="20"
            />
          </NFormItem>
        </div>
        <NFormItem
          label="联系地址"
          path="address"
        >
          <NInput
            v-model:value="formModel.address"
            :maxlength="200"
          />
        </NFormItem>
        <template v-if="!isSupplier">
          <div style="display: flex; gap: 12px">
            <NFormItem
              label="邮箱"
              path="email"
              style="width: 50%"
            >
              <NInput
                v-model:value="formModel.email"
                :maxlength="100"
              />
            </NFormItem>
            <NFormItem
              label="微信号"
              path="wechat"
              style="width: 50%"
            >
              <NInput
                v-model:value="formModel.wechat"
                :maxlength="50"
              />
            </NFormItem>
          </div>
          <NFormItem
            label="客户税号"
            path="taxNo"
          >
            <NInput
              v-model:value="formModel.taxNo"
              :maxlength="50"
            />
          </NFormItem>
          <div style="display: flex; gap: 12px">
            <NFormItem
              label="开户银行"
              path="bankName"
              style="width: 50%"
            >
              <NInput
                v-model:value="formModel.bankName"
                :maxlength="100"
              />
            </NFormItem>
            <NFormItem
              label="银行账号"
              path="bankAccount"
              style="width: 50%"
            >
              <NInput
                v-model:value="formModel.bankAccount"
                :maxlength="50"
              />
            </NFormItem>
          </div>
        </template>
        <NFormItem
          :label="balanceLabel"
          path="openingBalance"
        >
          <MoneyInput
            v-model:model-value="formModel.openingBalance"
            :precision="2"
            min="-99999999"
            max="99999999"
            style="width: 180px"
          />
        </NFormItem>
        <NFormItem
          label="备注"
          path="remark"
        >
          <NInput
            v-model:value="formModel.remark"
            type="textarea"
            :rows="2"
            :maxlength="200"
          />
        </NFormItem>
      </NForm>
      <template #footer>
        <div class="flex justify-end gap-[8px]">
          <NButton
            :disabled="saving"
            @click="editing = null"
          >
            取消
          </NButton>
          <NButton
            type="primary"
            :loading="saving"
            @click="handleOk"
          >
            确认
          </NButton>
        </div>
      </template>
    </NModal>
  </ListShell>
</template>
