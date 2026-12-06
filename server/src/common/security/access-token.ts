import { JwtService } from '@nestjs/jwt';

export const JWT_EXPIRES = '7d';
export const SESSION_EXPIRED_MESSAGE = '登录已过期，请重新登录';

export interface JwtClaims {
  sub: string;
  username: string;
  name: string;
  tokenVersion: number;
}

const jwtBySecret = new Map<string, JwtService>();

function jwtFor(secret: string): JwtService {
  let service = jwtBySecret.get(secret);
  if (!service) {
    service = new JwtService({
      secret,
      signOptions: { expiresIn: JWT_EXPIRES, algorithm: 'HS256' },
    });
    jwtBySecret.set(secret, service);
  }
  return service;
}

export async function signAccessToken(secret: string, claims: JwtClaims): Promise<string> {
  return jwtFor(secret).signAsync(claims);
}

export async function verifyAccessToken(
  secret: string,
  token: string,
): Promise<JwtClaims & { iat?: number; exp?: number }> {
  return jwtFor(secret).verifyAsync(token, { algorithms: ['HS256'] });
}
