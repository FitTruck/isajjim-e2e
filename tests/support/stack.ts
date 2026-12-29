import { createSign, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { APIRequestContext } from '@playwright/test';

export const BACKEND = 'http://localhost:8080';
export const AI = 'http://localhost:8000';
export const FRONTEND = 'http://localhost:8081';
export const PARTNER = 'http://localhost:8082';
export const ROOM_PHOTO = join(__dirname, '..', '..', 'fixtures', 'room.jpg');

const dir = join(__dirname, '..', '..', '.e2e');

export interface Stack {
  authToken: string;
  dbPassword: string;
  kakaoClientId: string;
  kakaoIssuer: string;
  kid: string;
}

export const stack: Stack = JSON.parse(readFileSync(join(dir, 'stack.json'), 'utf8'));

export interface Session {
  subject: string;
  userId: number;
  accessToken: string;
  refreshToken: string;
}

const b64 = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');

/** An ID token signed with the throwaway key behind the stack's fake Kakao JWKS. */
function kakaoIdToken(subject: string): string {
  const now = Math.floor(Date.now() / 1000);
  const body = `${b64({ alg: 'RS256', typ: 'JWT', kid: stack.kid })}.${b64({
    iss: stack.kakaoIssuer, aud: stack.kakaoClientId, sub: subject,
    iat: now, exp: now + 300, nickname: 'e2e', email: `${subject}@example.org`,
  })}`;
  const signature = createSign('RSA-SHA256').update(body).sign(readFileSync(join(dir, 'kakao-private.pem')));
  return `${body}.${signature.toString('base64url')}`;
}

/** Signs up a fresh user through the public app-login endpoint, as the mobile app does. */
export async function signUp(request: APIRequestContext): Promise<Session> {
  const subject = `e2e-${randomUUID()}`;
  const response = await request.post(`${BACKEND}/api/v1/auth/oauth/register?provider=KAKAO`, {
    data: { idToken: kakaoIdToken(subject), termsAgreed: true },
  });
  if (!response.ok()) throw new Error(`sign-up failed: ${response.status()} ${await response.text()}`);
  return { ...(await response.json()).data, subject };
}
