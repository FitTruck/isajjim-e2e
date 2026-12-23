import { expect, test } from '@playwright/test';
import { button, login, pickRoomPhoto } from './support/app';
import { FRONTEND, signUp } from './support/stack';

test('user is told which photo had no recognised belongings', async ({ page, request }) => {
  await login(page, await signUp(request));
  // The fake AI finds belongings in every readable photo, so the saved ones are all shown
  // under the second photo. Everything else in the response is real.
  await page.route(/\/api\/v1\/estimates\/\d+$/, async route => {
    if (route.request().method() !== 'GET') return route.continue();
    const response = await route.fetch();
    const body = await response.json();
    const images = body.data?.images ?? [];
    const found = images.flatMap((image: any) => image.furnitureList ?? []);
    if (found.length === 0) return route.fulfill({ response });
    images.forEach((image: any, i: number) => {
      image.furnitureList = i === 1 ? found.map((item: any) => ({ ...item, evidence: null })) : [];
    });
    await route.fulfill({ response, json: body });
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

test('belongings seen in two photos appear in both and count once', async ({ page, request }) => {
  await login(page, await signUp(request));
  await pickRoomPhoto(page, 2);
  await button(page, '다음').click();

  await expect(page).toHaveURL(`${FRONTEND}/result`, { timeout: 90_000 });
  await expect(button(page, '1번 소파'), 'marked on both photos').toHaveCount(2);
  await expect(page.getByText(/사진에서 짐을 찾지 못했어요/)).toHaveCount(0);

  await page.getByRole('tab', { name: '전체 목록' }).click();
  await expect(button(page, '소파 수량 늘리기')).toHaveCount(1);
});
