import { expect, test } from '@playwright/test';
import { button, login, pickRoomPhoto, unreadablePhoto } from './support/app';
import { FRONTEND, signUp } from './support/stack';

test('user is told which photo had no recognised belongings', async ({ page, request }) => {
  await login(page, await signUp(request));
  // Only the first photo is damaged in storage, so the analysis itself still succeeds.
  const firstUpload = page.waitForResponse(/\/presigned-url$/)
    .then(async response => (await response.json()).data.urls[0].presignedUrl as string);
  await page.route(/X-Amz-Signature=/, async route => {
    const damaged = route.request().method() === 'PUT' && route.request().url() === await firstUpload;
    await route.continue(damaged ? { postData: unreadablePhoto } : {});
  });
  await pickRoomPhoto(page, 2);
  await button(page, '다음').click();

  await expect(page).toHaveURL(`${FRONTEND}/result`, { timeout: 90_000 });
  await expect(page.getByText('사진 2장 중 1번째 사진에서 짐을 찾지 못했어요')).toBeVisible();

  // The belongings found in the other photo can still be ordered.
  await page.getByRole('tab', { name: '전체 목록' }).click();
  await expect(button(page, '소파 수량 늘리기')).toBeVisible();
  await expect(button(page, '다음')).toBeEnabled();
});
