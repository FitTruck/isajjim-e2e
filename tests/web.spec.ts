import { expect, test } from '@playwright/test';
import { button, login, pickRoomPhoto, unreadablePhoto } from './support/app';
import { FRONTEND, signUp } from './support/stack';

// The core user journey in the real web build: sign in, pick a photo, wait for
// the AI analysis, and see the detected furniture with a truck estimate.

test('user uploads a room photo and sees the analysed furniture', async ({ page, request }) => {
  await login(page, await signUp(request));
  await pickRoomPhoto(page);
  await button(page, '다음').click();

  await expect(page).toHaveURL(`${FRONTEND}/result`, { timeout: 90_000 });
  await expect(page.getByRole('heading', { name: '이삿짐 확인' })).toBeVisible();
  await expect(page.getByRole('button', { name: '소파 위치 보기' })).toBeVisible();
  await expect(page.getByRole('button', { name: '식탁 위치 보기' })).toBeVisible();

  // The truck estimate is computed from the analysed sizes on the next step.
  await button(page, '다음').click();
  await expect(page.getByRole('heading', { name: '분석 결과' })).toBeVisible();
  await expect(page.getByText(/톤 트럭/).first()).toBeVisible();
});

test('user recovers from a failed analysis by submitting the photo again', async ({ page, request }) => {
  await login(page, await signUp(request));
  // Only the stored bytes are damaged. The upload, the analysis and the failure callback are real.
  const upload = /X-Amz-Signature=/;
  await page.route(upload, route =>
    route.request().method() === 'PUT' ? route.continue({ postData: unreadablePhoto }) : route.continue());
  await pickRoomPhoto(page);
  await button(page, '다음').click();
  await expect(page.getByText('분석 결과를 불러오지 못했어요')).toBeVisible({ timeout: 60_000 });
  await expect(page).toHaveURL(`${FRONTEND}/upload`);

  // A failed estimate never changes, so recovering takes a new analysis of the same photo.
  await page.unroute(upload);
  await button(page, '사진으로 돌아가기').click();
  await button(page, '다음').click();
  await expect(page).toHaveURL(`${FRONTEND}/result`, { timeout: 90_000 });
  await expect(page.getByRole('button', { name: '소파 위치 보기' })).toBeVisible();
});
