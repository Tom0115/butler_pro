import { CUSTOMER_SCOPE, type CustomerScope } from '@butler/api-contracts';

export type ArchiveSurface = CustomerScope;

export function resolveArchiveSurface(input: { surface?: ArchiveSurface }): ArchiveSurface {
  return input.surface ?? CUSTOMER_SCOPE.MANAGE;
}
