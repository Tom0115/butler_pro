
export function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

export function containsPattern(value: string): string {
  return `%${escapeLikePattern(value)}%`;
}

export function prefixPattern(value: string): string {
  return `${escapeLikePattern(value)}%`;
}
