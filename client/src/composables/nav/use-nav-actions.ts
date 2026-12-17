import { isNavigationFailure } from 'vue-router';
import { message } from '@/api/toast';
import type { NavActionHandlers } from '@/app/nav/actions';
import { createNavActionHandlers } from '@/app/nav/action-handlers';

export function useNavActions(): NavActionHandlers {
  const router = useRouter();
  return createNavActionHandlers({
    navigate: (target) => {
      void router.push(target).catch((error: unknown) => {
        if (isNavigationFailure(error)) return;
        console.error('[nav-actions] 导航失败', error);
      });
    },
    notify: (text) => message.info(text),
  });
}
