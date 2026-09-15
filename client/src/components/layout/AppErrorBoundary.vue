<script setup lang="ts">
import { NButton, NResult } from 'naive-ui';
defineOptions({ name: 'AppErrorBoundary' });

const error = ref<Error | null>(null);

// C5：路由树顶层错误边界——组件异常显示兜底页而非白屏
onErrorCaptured((err) => {
  error.value = err instanceof Error ? err : new Error(String(err));
  console.error('[ErrorBoundary]', error.value);
  return false; // 阻止继续向上传播（避免控制台重复报错）
});

function backHome() {
  error.value = null;
  window.location.assign('/');
}
</script>

<template>
  <n-result
    v-if="error"
    status="error"
    title="页面出错了"
    :description="error.message"
  >
    <template #footer>
      <n-button
        type="primary"
        @click="backHome"
      >
        回到首页
      </n-button>
    </template>
  </n-result>
  <slot v-else />
</template>
