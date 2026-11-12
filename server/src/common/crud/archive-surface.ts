export type ArchiveSurface = 'manage' | 'picker';

export function resolveArchiveSurface(input: {
  surface?: ArchiveSurface;
  searchScope?: ArchiveSurface;
}): ArchiveSurface {
  return input.surface ?? input.searchScope ?? 'manage';
}
