import type { UserInfoDto } from '@butler/api-contracts';

type UserDisplaySource = Pick<UserInfoDto, 'name' | 'username'> | null | undefined;

export function displayNameOf(user: UserDisplaySource): string {
  const name = user?.name?.trim();
  if (name) return name;
  const username = user?.username?.trim();
  if (username) return username;
  return '用户';
}

export function avatarTextOf(user: UserDisplaySource): string | null {
  if (!user) return null;
  const source = user.name?.trim() || user.username?.trim();
  if (!source) return null;
  const first = Array.from(source)[0];
  return first ? first.toUpperCase() : null;
}
