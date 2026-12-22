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

test('user flips through every truck in the loading preview', async ({ page, request }) => {
  await login(page, await signUp(request));
  await pickRoomPhoto(page);
  await button(page, '다음').click();
  await expect(page).toHaveURL(`${FRONTEND}/result`, { timeout: 90_000 });

  // The fake analysis finds one sofa and one dining table. Twelve sofas need three trucks.
  for (let sofas = 2; sofas <= 12; sofas++) {
    const changed = page.waitForResponse(response =>
      response.request().method() === 'PATCH' && response.url().endsWith('/furniture'));
    await button(page, '소파 수량 늘리기').click();
    expect((await changed).status()).toBe(200);
  }
  await button(page, '다음').click();
  await expect(page.getByRole('heading', { name: '분석 결과' })).toBeVisible();

  const previous = button(page, '이전 트럭 보기');
  const next = button(page, '다음 트럭 보기');
  await expect(page.getByText('1번 트럭 · 전체 3대')).toBeVisible();
  await expect(previous).toBeHidden();

  await next.click();
  await expect(page.getByText('2번 트럭 · 전체 3대')).toBeVisible();
  await expect(previous).toBeVisible();

  await next.click();
  await expect(page.getByText('3번 트럭 · 전체 3대')).toBeVisible();
  await expect(next).toBeHidden();

  await previous.click();
  await expect(page.getByText('2번 트럭 · 전체 3대')).toBeVisible();
  // Flipping stays on the result screen instead of opening the full-screen view.
  await expect(page.getByRole('heading', { name: '예상 적재 모습' })).toBeHidden();
});
