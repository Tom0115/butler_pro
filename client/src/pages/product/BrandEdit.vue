<template>
  <div class="h-full overflow-y-auto">
    <div class="mx-auto w-full max-w-form-narrow px-3 py-6">
      <h2 class="text-20 font-semibold text-strong">
        {{ isEdit ? '品牌编辑' : '新增品牌' }}
      </h2>
      <n-form
        ref="formRef"
        :model="formModel"
        :rules="rules"
        label-placement="left"
        label-width="80"
        class="mt-6"
        :disabled="loading"
      >
        <n-form-item
          label="品牌名称"
          path="name"
        >
          <n-input
            v-model:value="formModel.name"
            :maxlength="BRAND_NAME_MAX"
            show-count
            placeholder="请输入品牌名称"
            @keydown.enter.prevent="onSave"
          />
        </n-form-item>
        <n-form-item
          label="备注"
          path="remark"
        >
          <n-input
            v-model:value="formModel.remark"
            type="textarea"
            :maxlength="TEXT_LIMITS.remark"
            show-count
            placeholder="选填"
          />
        </n-form-item>
      </n-form>
      <div class="mt-2 flex justify-end gap-2">
        <n-button @click="backToList">
          返回列表
        </n-button>
        <n-button
          type="primary"
          :loading="saving"
          @click="onSave"
        >
          保存
        </n-button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { BRAND_NAME_MAX, TEXT_LIMITS } from '@butler/api-contracts';
import type { FormInst, FormRules } from 'naive-ui';
import type { BrandBaseline } from '@/utils/brand-patch';
import { brandCreate, brandDetail, brandUpdate } from '@/api/dictionaries';
import { dialog, message } from '@/api/toast';
import { BRAND_EDIT_ROUTE } from '@/app/route-defs';
import { registerTabGuard } from '@/composables/tab-guard';
import { buildBrandPatch } from '@/utils/brand-patch';

defineOptions({ name: BRAND_EDIT_ROUTE.name });

const router = useRouter();
const route = useRoute();

const formRef = ref<FormInst | null>(null);
const loading = ref(false);
const saving = ref(false);
const formModel = reactive({ name: '', remark: '' });
let baseline: BrandBaseline | null = null;
let baselineVersion = 0;

const rules: FormRules = {
  name: [{ required: true, message: '请输入品牌名称', trigger: 'blur' }],
};

const editId = computed(() => {
  const value = route.query.id;
  return typeof value === 'string' && value !== '' ? value : null;
});

const isEdit = computed(() => editId.value != null);

async function loadFor(id: string | null) {
  if (!id) {
    baseline = null;
    baselineVersion = 0;
    formModel.name = '';
    formModel.remark = '';
    return;
  }
  loading.value = true;
  try {
    const dto = await brandDetail(id);
    baseline = { name: dto.name, remark: dto.remark, status: dto.status };
    baselineVersion = dto.version;
    formModel.name = dto.name;
    formModel.remark = dto.remark ?? '';
  } catch (error) {
    message.error(error instanceof Error ? error.message : '加载品牌失败，请重试');
  } finally {
    loading.value = false;
  }
}

let loadedId: string | null = null;

watch(
  editId,
  (id) => {
    if (route.name !== BRAND_EDIT_ROUTE.name) return;
    if (id === loadedId) return;
    loadedId = id;
    void loadFor(id);
  },
  { immediate: true },
);

const dirty = computed(() => {
  if (!baseline) return formModel.name !== '' || formModel.remark !== '';
  return buildBrandPatch(baseline, {
    name: formModel.name,
    remark: formModel.remark,
    status: baseline.status,
  }).changed;
});

registerTabGuard(BRAND_EDIT_ROUTE.tabKey, async () => {
  if (!dirty.value) return true;
  return await new Promise<boolean>((resolve) => {
    dialog.warning({
      title: '有未保存的修改',
      content: '离开将丢失当前页签的修改内容，确定放弃吗？',
      positiveText: '放弃修改',
      negativeText: '继续编辑',
      onPositiveClick: () => resolve(true),
      onNegativeClick: () => resolve(false),
      onClose: () => resolve(false),
      onMaskClick: () => resolve(false),
    });
  });
});

function backToList() {
  void router.push({ path: '/product/brand' });
}

async function onSave() {
  try {
    await formRef.value?.validate();
  } catch {
    return;
  }
  saving.value = true;
  try {
    if (isEdit.value && baseline) {
      const { patch, changed } = buildBrandPatch(baseline, {
        name: formModel.name,
        remark: formModel.remark,
        status: baseline.status,
      });
      if (!changed) {
        message.info('没有需要保存的修改');
        return;
      }
      const dto = await brandUpdate({ id: editId.value as string, version: baselineVersion, ...patch });
      baseline = { name: dto.name, remark: dto.remark, status: dto.status };
      baselineVersion = dto.version;
      formModel.name = dto.name;
      formModel.remark = dto.remark ?? '';
      message.success('已保存');
    } else {
      const name = formModel.name.trim();
      const remark = formModel.remark.trim();
      const dto = await brandCreate({ name, ...(remark === '' ? {} : { remark }) });
      baseline = { name: dto.name, remark: dto.remark, status: dto.status };
      baselineVersion = dto.version;
      formModel.name = dto.name;
      formModel.remark = dto.remark ?? '';
      message.success(`已创建「${dto.name}」`);
      await router.replace({ path: BRAND_EDIT_ROUTE.path, query: { id: dto.id } });
    }
  } catch (error) {
    message.error(error instanceof Error ? error.message : '保存失败，请重试');
  } finally {
    saving.value = false;
  }
}
</script>
