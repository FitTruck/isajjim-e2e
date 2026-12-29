import { readFileSync } from 'node:fs';
import { expect, type APIRequestContext, type Page } from '@playwright/test';
import { BACKEND, FRONTEND, PARTNER, ROOM_PHOTO, type Session } from './stack';

/** The app is designed for phones; tests that walk through its forms use this size. */
export const PHONE = { width: 390, height: 844 };

export const roomPhoto = readFileSync(ROOM_PHOTO);
/** Uploads like any photo, but the AI server cannot decode it. */
export const unreadablePhoto = Buffer.from('not an image '.repeat(200));

export const auth = (session: Session) => ({ Authorization: `Bearer ${session.accessToken}` });

export const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

/** Opens the address the backend redirects to after a social login on the web. */
async function openCallback(page: Page, session: Session, origin: string) {
  const tokens = new URLSearchParams({ accessToken: session.accessToken, refreshToken: session.refreshToken });
  await page.goto(`${origin}/oauth2/callback#${tokens}`);
}

export function loginPartner(page: Page, session: Session) {
  return openCallback(page, session, PARTNER);
}

export async function login(page: Page, session: Session) {
  await openCallback(page, session, FRONTEND);
  await expect(page).toHaveURL(`${FRONTEND}/`);
}

export async function pickRoomPhoto(page: Page, count = 1) {
  await page.goto(`${FRONTEND}/upload`);
  const chooser = page.waitForEvent('filechooser');
  await button(page, '앨범에서 사진 추가').click();
  await (await chooser).setFiles(Array(count).fill(ROOM_PHOTO));
}

export async function uploadPhotos(
  request: APIRequestContext, session: Session, photos: Buffer[], folder = 'ROOM',
): Promise<string[]> {
  const signed = await request.post(`${BACKEND}/api/v1/presigned-url`, {
    headers: auth(session), data: { folder, fileNames: photos.map((_, i) => `room-${i}.jpg`) },
  });
  expect(signed.status(), await signed.text()).toBe(200);
  const { urls } = (await signed.json()).data;

  for (const [i, { presignedUrl }] of urls.entries()) {
    const put = await request.put(presignedUrl, { headers: { 'Content-Type': 'image/jpeg' }, data: photos[i] });
    expect(put.status(), 'storage accepts the presigned upload').toBe(200);
  }
  return urls.map((url: { fileUrl: string }) => url.fileUrl);
}

export async function createEstimate(request: APIRequestContext, session: Session, photos: Buffer[]): Promise<number> {
  const created = await request.post(`${BACKEND}/api/v1/estimates`, {
    headers: auth(session), data: { imageUrls: await uploadPhotos(request, session, photos) },
  });
  expect(created.status(), await created.text()).toBe(200);
  return (await created.json()).data.estimateId;
}

export async function getEstimate(request: APIRequestContext, session: Session, estimateId: number) {
  const response = await request.get(`${BACKEND}/api/v1/estimates/${estimateId}`, { headers: auth(session) });
  expect(response.status(), await response.text()).toBe(200);
  return (await response.json()).data;
}

export async function analysisOutcome(request: APIRequestContext, session: Session, estimateId: number) {
  let estimate: any;
  await expect.poll(async () => {
    estimate = await getEstimate(request, session, estimateId);
    return estimate.aiStatus;
  }, { message: 'AI analysis finishes', timeout: 60_000, intervals: [500, 1000] })
    .toMatch(/^(COMPLETED|FAILED)$/);
  return estimate;
}
