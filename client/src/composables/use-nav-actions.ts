import { message } from '@/api/toast';
import type { NavActionHandlers } from '@/app/nav-actions';
import { createNavActionHandlers } from '@/app/nav-action-handlers';

export function useNavActions(): NavActionHandlers {
  const router = useRouter();
  return createNavActionHandlers({
    navigate: (target) => {
      void router.push(target);
    },
    notify: (text) => message.info(text),
  });
}
