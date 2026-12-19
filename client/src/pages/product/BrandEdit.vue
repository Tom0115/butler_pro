<template>
  <form-shell>
    <n-text
      depth="1"
      tag="h2"
      class="text-20 font-semibold"
    >
      {{ isEdit ? '品牌编辑' : '新增品牌' }}
    </n-text>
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
    <template #footer>
      <n-radio
        disabled
        checked
      >
        禁用选中
      </n-radio>
      <n-radio disabled>
        禁用未选
      </n-radio>
      <n-button
        disabled
        @click="backToList"
      >
        返回列表
      </n-button>
      <n-button
        type="primary"
        :loading="saving"
        @click="onSave"
      >
        保存
      </n-button>
    </template>
  </form-shell>
</template>

<script setup lang="ts">
import { BRAND_NAME_MAX, TEXT_LIMITS } from '@butler/api-contracts';
import type { FormInst, FormRules } from 'naive-ui';
import type { BrandBaseline } from '@/utils/brand-patch';
import { brandCreate, brandDetail, brandUpdate } from '@/api/dictionaries';
import FormShell from '@/components/shells/FormShell.vue';
import { message } from '@/api/toast';
import { NON_NAV_ROUTE_DEFS, type NonNavRouteKey } from '@/app/route-defs.non-nav';
import { useTabDirtyGuard } from '@/composables/tabbar/use-tab-dirty-guard';
import { useTabbarStore } from '@/stores/tabbar';
import { buildBrandPatch } from '@/utils/brand-patch';

defineOptions({ name: 'ProductBrandEdit' });

const ROUTE_NAME = 'ProductBrandEdit' satisfies NonNavRouteKey;

const router = useRouter();
const route = useRoute();
const tabbar = useTabbarStore();

const formRef = ref<FormInst | null>(null);
const loading = ref(false);
const saving = ref(false);
const formModel = reactive({ name: '', remark: '' });
const baseline = ref<BrandBaseline | null>(null);
let baselineVersion = 0;
const loadedName = ref<string | null>(null);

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
    baseline.value = null;
    baselineVersion = 0;
    loadedName.value = null;
    formModel.name = '';
    formModel.remark = '';
    tabbar.setTabEntity(route, null);
    return;
  }
  loading.value = true;
  try {
    const dto = await brandDetail(id);
    baseline.value = { name: dto.name, remark: dto.remark, status: dto.status };
    baselineVersion = dto.version;
    loadedName.value = dto.name;
    formModel.name = dto.name;
    formModel.remark = dto.remark ?? '';
    tabbar.setTabEntity(route, dto.name);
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
    if (route.name !== ROUTE_NAME) return;
    if (id === loadedId) return;
    loadedId = id;
    void loadFor(id);
  },
  { immediate: true },
);

const dirty = computed(() => {
  if (!baseline.value) return formModel.name !== '' || formModel.remark !== '';
  return buildBrandPatch(baseline.value, {
    name: formModel.name,
    remark: formModel.remark,
    status: baseline.value.status,
  }).changed;
});

useTabDirtyGuard(NON_NAV_ROUTE_DEFS.ProductBrandEdit.tabKey, dirty);

onActivated(() => {
  tabbar.setTabEntity(route, loadedName.value);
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
    if (isEdit.value && baseline.value) {
      const { patch, changed } = buildBrandPatch(baseline.value, {
        name: formModel.name,
        remark: formModel.remark,
        status: baseline.value.status,
      });
      if (!changed) {
        message.info('没有需要保存的修改');
        return;
      }
      const dto = await brandUpdate({
        id: editId.value as string,
        version: baselineVersion,
        ...patch,
      });
      baseline.value = { name: dto.name, remark: dto.remark, status: dto.status };
      baselineVersion = dto.version;
      formModel.name = dto.name;
      formModel.remark = dto.remark ?? '';
      message.success('已保存');
    } else {
      const name = formModel.name.trim();
      const remark = formModel.remark.trim();
      const dto = await brandCreate({ name, ...(remark === '' ? {} : { remark }) });
      baseline.value = { name: dto.name, remark: dto.remark, status: dto.status };
      baselineVersion = dto.version;
      formModel.name = dto.name;
      formModel.remark = dto.remark ?? '';
      message.success(`已创建「${dto.name}」`);
      await router.replace({
        path: NON_NAV_ROUTE_DEFS.ProductBrandEdit.path,
        query: { id: dto.id },
      });
    }
  } catch (error) {
    message.error(error instanceof Error ? error.message : '保存失败，请重试');
  } finally {
    saving.value = false;
  }
}
</script>
