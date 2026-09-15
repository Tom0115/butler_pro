<script setup lang="ts">
defineOptions({ name: 'RedirectView' });

/**
 * "刷新当前页"中转站：tab-bar 先把目标页从 KeepAlive 缓存逐出，再 replace 到 /redirect/<原路径>；
 * 本页挂载后立即 replace 回原路径（保留 query），目标页因缓存已清而重新走 setup。
 * 路由 meta.hideTab 标记本页不入页签、不入缓存。
 */
const route = useRoute();
const router = useRouter();

onMounted(() => {
  const path = Array.isArray(route.params.path) ? route.params.path.join('/') : (route.params.path ?? '');
  void router.replace({ path: `/${path}`, query: route.query });
});
</script>

<template>
  <div />
</template>
