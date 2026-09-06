import { onMounted } from 'vue';
import { useRoute, useRouter } from 'vue-router';

/**
 * 菜单"新增"快捷入口（/xxx/create 重定向至列表页带 ?create=1）：
 * 进入页面即消费该参数并执行一次回调（如自动打开新建弹窗）。
 */
export function useQuickCreateParam(onCreate: () => void) {
  const route = useRoute();
  const router = useRouter();

  onMounted(() => {
    if (route.query.create === '1') {
      void router.replace({ query: {} });
      onCreate();
    }
    // 仅挂载时执行一次（跳转参数只需消费一次）
  });
}
