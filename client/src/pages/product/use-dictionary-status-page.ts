import { computed, reactive, ref, watch, type Ref } from 'vue';
import type { DropdownOption, FormInst, FormRules } from 'naive-ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
import { type BatchDeleteResult, type BatchStatusResult } from '@butler/api-contracts';
import { invalidateProductGraph } from '@/api/product';
import type { RequestError } from '@/api/client';
import { usePagination } from '@/composables/use-pagination';
import { useDebounced } from '@/composables/use-debounced';
import { dialog, toastSuccess, toastWarning } from '@/api/toast';
import { formatBatchSkipped, summarizeBatchStatus } from '@/utils/batch-skip';

export interface DictionaryEditShape<S extends string> {
  id: string;
  name: string;
  remark?: string | null;
  status?: S;
  version?: number;
}

export interface DictionaryStatusPageConfig<
  TList extends {
    id: string;
    name: string;
    remark?: string | null;
    status: S;
    version: number;
  },
  S extends string,
  TBaseline,
  TPatch extends { status?: S },
  TCreateBody,
  TUpdateBody,
> {
  domain: string;
  noun: string;
  nameMax: number;
  enabled: S;
  disabled: S;
  statusNames: Record<S, string>;
  versionConflictCode: string;
  notFoundCode: string;

  list: (q: {
    keyword?: string;
    status?: S;
    page: number;
    pageSize: number;
  }) => Promise<{ list: TList[]; total: number }>;
  create: (body: TCreateBody, opts?: { presentFailure?: (err: RequestError) => boolean }) => Promise<unknown>;
  update: (body: TUpdateBody, opts?: { presentFailure?: (err: RequestError) => boolean }) => Promise<unknown>;
  remove: (body: { id: string; version: number }) => Promise<unknown>;
  batchStatus: (body: { ids: string[]; status: S }) => Promise<BatchStatusResult>;
  batchDelete: (body: { ids: string[] }) => Promise<BatchDeleteResult>;
  detail: (body: { id: string }) => Promise<TList>;

  baselineOf: (e: DictionaryEditShape<S>) => TBaseline;
  buildPatch: (
    baseline: TBaseline,
    form: { name: string; remark: string; status: S },
  ) => { changed: boolean; patch: TPatch };
  createBody: (values: { name: string; remark: string }) => TCreateBody;
  updateBody: (id: string, version: number, patch: TPatch) => TUpdateBody;
}

export function useDictionaryStatusPage<
  TList extends {
    id: string;
    name: string;
    remark?: string | null;
    status: S;
    version: number;
  },
  S extends string,
  TBaseline,
  TPatch extends { status?: S },
  TCreateBody,
  TUpdateBody,
>(config: DictionaryStatusPageConfig<TList, S, TBaseline, TPatch, TCreateBody, TUpdateBody>) {
  const queryClient = useQueryClient();

  const keyword = ref('');
  const debouncedKeyword = useDebounced(keyword);
  const hideDisabled = ref(true);
  const { page, pageSize, setPage, clampTo } = usePagination();

  watch(debouncedKeyword, () => setPage(1));

  function onHideDisabled(v: boolean) {
    hideDisabled.value = v;
    setPage(1);
  }

  const listQuery = useQuery({
    queryKey: ['dictionaries', config.domain, 'list', debouncedKeyword, hideDisabled, page, pageSize],
    queryFn: () =>
      config.list({
        keyword: debouncedKeyword.value || undefined,
        status: hideDisabled.value ? config.enabled : undefined,
        page: page.value,
        pageSize: pageSize.value,
      }),
    placeholderData: (prev) => prev,
  });
  const { data: listData, isFetching } = listQuery;

  watch(
    () => listData.value?.total,
    (t) => clampTo(t),
  );

  function refreshList() {
    void queryClient.invalidateQueries({ queryKey: ['dictionaries', config.domain] });
    invalidateProductGraph(queryClient);
  }

  const editing = ref<DictionaryEditShape<S> | null>(null) as Ref<DictionaryEditShape<S> | null>;
  const formRef = ref<FormInst | null>(null);
  const formModel = reactive({
    name: '',
    remark: '',
    status: config.enabled,
  }) as { name: string; remark: string; status: S };

  const nameRules = computed<FormRules>(() => ({
    name: [
      { required: true, whitespace: true, message: `请输入${config.noun}名称`, trigger: ['input', 'blur'] },
      { max: config.nameMax, message: `名称最长 ${config.nameMax} 个字符`, trigger: ['input', 'blur'] },
    ],
  }));

  const baseline = ref(null) as Ref<TBaseline | null>;

  watch(editing, (e) => {
    if (!e) return;
    formModel.name = e.name;
    formModel.remark = e.remark ?? '';
    formModel.status = e.status ?? config.enabled;
    formRef.value?.restoreValidation();
    baseline.value = e.id ? config.baselineOf(e) : null;
  });

  const modalOpen = computed({
    get: () => !!editing.value,
    set: (v: boolean) => {
      if (!v) editing.value = null;
    },
  });

  function openCreate() {
    editing.value = { id: '', name: '', remark: '' };
  }
  function openEdit(row: TList) {
    editing.value = {
      id: row.id,
      name: row.name,
      remark: row.remark ?? undefined,
      status: row.status,
      version: row.version,
    };
  }

  const statusToggleId = ref<string | null>(null);

  const { mutateAsync: saveAsync, isPending: saving } = useMutation({
    mutationFn: (values: {
      id: string;
      patch: TPatch;
      version?: number;
      presentFailure?: (err: RequestError) => boolean;
    }) => {
      const opts: { presentFailure?: (err: RequestError) => boolean } = {};
      if (values.presentFailure) opts.presentFailure = values.presentFailure;
      return values.id
        ? config.update(config.updateBody(values.id, values.version ?? 0, values.patch), opts)
        : config.create(config.createBody({ name: formModel.name, remark: formModel.remark }), opts);
    },
    onSuccess: (_saved, values) => {
      const toggling = statusToggleId.value === values.id;
      toastSuccess(
        toggling
          ? values.patch.status === config.disabled
            ? `已停用${config.noun}`
            : `已启用${config.noun}`
          : '保存成功',
      );
      editing.value = null;
      if (!values.id) setPage(1);
      refreshList();
    },
    onSettled: () => {
      statusToggleId.value = null;
    },
  });

  async function handleOk(): Promise<boolean> {
    if (!editing.value) return false;
    try {
      await formRef.value?.validate();
    } catch {
      return false;
    }
    const id = editing.value.id;

    let patch: TPatch;
    if (!id || baseline.value == null) {
      patch = config.createBody({ name: formModel.name, remark: formModel.remark }) as unknown as TPatch;
    } else {
      const diff = config.buildPatch(baseline.value, {
        name: formModel.name,
        remark: formModel.remark,
        status: formModel.status,
      });
      if (!diff.changed) {
        editing.value = null;
        toastSuccess('没有需要保存的改动');
        return true;
      }
      patch = diff.patch;
    }

    try {
      await saveAsync({
        id,
        patch,
        ...(id ? { version: editing.value.version } : {}),
        presentFailure: (err) => presentSaveFailure(err, { id, patch }),
      });
      return true;
    } catch {
      return false;
    }
  }

  function presentSaveFailure(err: RequestError, ctx: { id: string; patch: TPatch }): boolean {
    if (err.code !== config.versionConflictCode) return false;
    if (!ctx.id) return false;
    showVersionConflict(ctx, err);
    return true;
  }

  function showVersionConflict(ctx: { id: string; patch: TPatch }, err: RequestError): void {
    const details = err.details as { currentVersion?: unknown } | undefined;
    const currentVersion =
      typeof details?.currentVersion === 'number' ? details.currentVersion : null;
    dialog.warning({
      title: `这个${config.noun}刚被其他人改过`,
      content:
        '为避免覆盖他人的改动，本次修改没有保存。你可以保留当前填写的内容、用最新版本号重新保存；也可以放弃本次修改、重新加载最新档案。',
      positiveText: '保留我的修改',
      negativeText: '重新加载最新数据',
      onPositiveClick: async () => {
        if (currentVersion == null) {
          toastWarning('没能取到最新版本号，本次修改仍未保存，请刷新页面后重试');
          return;
        }
        try {
          await saveAsync({
            id: ctx.id,
            patch: ctx.patch,
            version: currentVersion,
            presentFailure: (e) => presentSaveFailure(e, ctx),
          });
        } catch {
          toastWarning('仍未保存成功，请稍后重试');
        }
      },
      onNegativeClick: async () => {
        try {
          const fresh = await config.detail({ id: ctx.id });
          editing.value = {
            id: fresh.id,
            name: fresh.name,
            remark: fresh.remark ?? undefined,
            status: fresh.status,
            version: fresh.version,
          };
          toastWarning('已加载服务端最新内容，请确认后再保存');
        } catch (e) {
          editing.value = null;
          toastWarning(
            (e as RequestError).code === config.notFoundCode
              ? `这个${config.noun}已被删除，已关闭编辑窗口`
              : '没能取到最新内容，已关闭编辑窗口，请刷新列表后重试',
          );
        }
      },
    });
  }

  function toggleStatus(row: TList) {
    if (saving.value) return;
    statusToggleId.value = row.id;
    void saveAsync({
      id: row.id,
      patch: {
        status: row.status === config.enabled ? config.disabled : config.enabled,
      } as TPatch,
      version: row.version,
      presentFailure: (err) => {
        if (err.code !== config.versionConflictCode) return false;
        refreshList();
        toastWarning(`这个${config.noun}刚被其他人改过，列表已刷新，请确认后再操作`);
        return true;
      },
    }).catch(() => undefined);
  }

  const { mutate: deleteMutate } = useMutation({
    mutationFn: (input: { row: TList }) =>
      config.remove({ id: input.row.id, version: input.row.version }),
    onSuccess: () => {
      toastSuccess('删除成功');
      selectedKeys.value = [];
      refreshList();
    },
  });

  function confirmDelete(row: TList) {
    deleteMutate({ row });
  }

  const selectedKeys = ref<string[]>([]);
  const selectedCount = computed(() => selectedKeys.value.length);

  watch([debouncedKeyword, hideDisabled, page, pageSize], () => {
    selectedKeys.value = [];
  });

  const BATCH_ACTIONS: DropdownOption[] = [
    { label: '批量启用', key: 'enable' },
    { label: '批量停用', key: 'disable' },
    { label: '批量删除', key: 'delete' },
  ];

  const { mutate: batchStatusMutate, isPending: statusBatching } = useMutation({
    mutationFn: (input: { ids: string[]; status: S }) =>
      config.batchStatus({ ids: input.ids, status: input.status }),
    onSuccess: (r, input) => {
      const label = config.statusNames[input.status];
      const { updated, missing } = summarizeBatchStatus(r);
      if (updated === 0 && missing === 0) {
        toastSuccess(`所选${config.noun}均已是${label}状态，无需变更`);
      } else if (updated === 0) {
        toastSuccess(`所选 ${missing} 个${config.noun}已不存在（可能刚被他人删除），请刷新列表`);
      } else {
        const base =
          input.status === config.enabled
            ? `已启用 ${updated} 个${config.noun}`
            : `已停用 ${updated} 个${config.noun}（退出新建商品候选，历史商品不受影响）`;
        toastSuccess(missing > 0 ? `${base}；${missing} 个已不存在` : base);
      }
      selectedKeys.value = [];
      refreshList();
    },
  });

  const { mutate: batchDeleteMutate, isPending: batchDeleting } = useMutation({
    mutationFn: (input: { ids: string[] }) => config.batchDelete({ ids: input.ids }),
    onSuccess: (r) => {
      if (r.deleted) toastSuccess(`已删除 ${r.deleted} 个${config.noun}`);
      if (r.skipped.length) {
        toastWarning(`${formatBatchSkipped(r.skipped)}，未删除`);
      }
      if (!r.deleted && !r.skipped.length) {
        toastWarning(`没有可删除的${config.noun}（可能已被他人删除，请刷新）`);
      }
      selectedKeys.value = [];
      refreshList();
    },
  });

  function confirmBatchDelete(ids: string[]) {
    dialog.warning({
      title: `批量删除${config.noun}`,
      content: `确定删除已选的 ${ids.length} 个${config.noun}？已被商品引用的${config.noun}会被跳过。`,
      positiveText: '删除',
      negativeText: '取消',
      onPositiveClick: () => {
        batchDeleteMutate({ ids });
      },
    });
  }

  function onBatchAction(key: string | number) {
    if (!selectedKeys.value.length) {
      toastWarning(`请先勾选${config.noun}`);
      return;
    }
    const ids = selectedKeys.value.map(String);
    if (key === 'enable' || key === 'disable') {
      const status = key === 'enable' ? config.enabled : config.disabled;
      batchStatusMutate({ ids, status });
    }
    if (key === 'delete') confirmBatchDelete(ids);
  }

  return {
    keyword,
    hideDisabled,
    onHideDisabled,
    page,
    pageSize,
    listData,
    isFetching,
    refreshList,
    selectedKeys,
    selectedCount,
    batchActions: BATCH_ACTIONS,
    onBatchAction,
    statusBatching,
    batchDeleting,
    editing,
    modalOpen,
    formRef,
    formModel,
    nameRules,
    openCreate,
    openEdit,
    saving,
    handleOk,
    toggleStatus,
    confirmDelete,
  };
}
