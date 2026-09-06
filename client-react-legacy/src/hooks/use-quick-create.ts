import { useEffect } from 'react';
import { useSearchParams } from 'react-router';

/**
 * 菜单"新增"快捷入口（/xxx/create 重定向至列表页带 ?create=1）：
 * 进入页面即消费该参数并执行一次回调（如自动打开新建弹窗）。
 */
export function useQuickCreateParam(onCreate: () => void) {
  const [searchParams, setSearchParams] = useSearchParams();
  useEffect(() => {
    if (searchParams.get('create') === '1') {
      setSearchParams({}, { replace: true });
      onCreate();
    }
    // 仅挂载时执行一次（跳转参数只需消费一次）
  }, []);
}
