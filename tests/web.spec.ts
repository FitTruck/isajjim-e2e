import { expect, test } from '@playwright/test';
import { FRONTEND, ROOM_PHOTO, signUp } from './support/stack';

// The core user journey in the real web build: sign in, pick a photo, wait for
// the AI analysis, and see the detected furniture with a truck estimate.

test('user uploads a room photo and sees the analysed furniture', async ({ page, request }) => {
  const session = await signUp(request);
  const query = new URLSearchParams({ accessToken: session.accessToken, refreshToken: session.refreshToken });
  await page.goto(`${FRONTEND}/oauth2/callback?${query}`);
  await expect(page).toHaveURL(`${FRONTEND}/`);

  await page.goto(`${FRONTEND}/upload`);
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: '앨범에서 사진 추가' }).click();
  await (await chooser).setFiles(ROOM_PHOTO);

  await page.getByRole('button', { name: '다음', exact: true }).click();

  await expect(page).toHaveURL(`${FRONTEND}/result`, { timeout: 90_000 });
  await expect(page.getByRole('heading', { name: '이삿짐 확인' })).toBeVisible();
  await expect(page.getByRole('button', { name: '소파 위치 보기' })).toBeVisible();
  await expect(page.getByRole('button', { name: '식탁 위치 보기' })).toBeVisible();

  // The truck estimate is computed from the analysed sizes on the next step.
  await page.getByRole('button', { name: '다음', exact: true }).click();
  await expect(page.getByRole('heading', { name: '분석 결과' })).toBeVisible();
  await expect(page.getByText(/톤 트럭/).first()).toBeVisible();
});
