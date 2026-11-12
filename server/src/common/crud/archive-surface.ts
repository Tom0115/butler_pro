export type ArchiveSurface = 'manage' | 'picker';

export function resolveArchiveSurface(input: { surface?: ArchiveSurface }): ArchiveSurface {
  return input.surface ?? 'manage';
}
