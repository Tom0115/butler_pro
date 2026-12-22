import { computed, toValue, type MaybeRefOrGetter } from 'vue';
import { useQuery } from '@tanstack/vue-query';
import type { BrandListQuery } from '@butler/api-contracts';
import { brandApi } from '@/api/brand';

export const brandKeys = {
  all: ['brand'] as const,
  list: (params: BrandListQuery) => ['brand', 'list', params] as const,
};

export function useBrandList(params: MaybeRefOrGetter<BrandListQuery>) {
  return useQuery({
    queryKey: computed(() => brandKeys.list(toValue(params))),
    queryFn: ({ queryKey, signal }) => {
      const query = queryKey[2] as BrandListQuery;
      return brandApi.list(query, { signal });
    },
  });
}
