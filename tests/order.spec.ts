import { expect, test } from '@playwright/test';
import { button, getEstimate, login, PHONE, pickRoomPhoto } from './support/app';
import { BACKEND, FRONTEND, signUp } from './support/stack';

test.use({ viewport: PHONE });

// Every choice below, as the screen labels it and as the backend must store it.
const HOME = {
  buildingType: 'APARTMENT', roomSize: 'UNDER_10', roomType: 'STUDIO', floor: 'FL_3',
  elevator: true, ladderTruck: 'NOT_REQUIRED', parking: true, duplex: false, groundStair: false,
};
const HOME_CHOICES = ['아파트', '10평 미만', '원룸', '가능', '필요 없어요', '건물 앞 가능'];

test('user completes a moving request and the server keeps every detail', async ({ page, request }) => {
  const session = await signUp(request);
  await login(page, session);
  // Only the external address search is replaced. The chosen address goes through the real form.
  await page.route('**/postcode/prod/postcode.v2.js', route => route.fulfill({
    contentType: 'application/javascript',
    body: `window.kakao = { Postcode: function (options) {
      this.embed = (_, { q }) => options.oncomplete({ address: q, userSelectedType: 'R' });
    } };`,
  }));

  await pickRoomPhoto(page);
  const created = page.waitForResponse(response =>
    response.request().method() === 'POST' && response.url() === `${BACKEND}/api/v1/estimates`);
  await button(page, '다음').click();
  const estimateId = (await (await created).json()).data.estimateId;
  await expect(page).toHaveURL(`${FRONTEND}/result`, { timeout: 90_000 });

  const changed = page.waitForResponse(response =>
    response.request().method() === 'PATCH' && response.url().endsWith('/furniture'));
  await button(page, '소파 수량 늘리기').click();
  expect((await changed).status()).toBe(200);
  await button(page, '다음').click();
  await expect(page.getByRole('heading', { name: '분석 결과' })).toBeVisible();
  await button(page, '저장하고 계속').click();

  for (const address of ['서울 출발로 1', '서울 도착로 2']) {
    await page.getByPlaceholder('도로명, 건물명 지번으로 검색').fill(address);
    await button(page, '검색').click();
    await page.getByPlaceholder('건물명, 동/호수 등 상세주소').fill(`${address} 101호`);
    await page.getByPlaceholder('층수 입력').fill('3');
    for (const choice of HOME_CHOICES) await button(page, choice).click();
    await button(page, '다음').click();
  }

  const day = new Date();
  day.setDate(day.getDate() + 7);
  const [month, date] = [day.getMonth() + 1, day.getDate()];
  // The label may continue with a holiday name or '손 없는 날'.
  await page.getByRole('button', { name: new RegExp(`^${month}월 ${date}일`) }).first().click();
  await button(page, '오전 10시').click();
  await button(page, '다음').click();

  await expect(page.getByRole('heading', { name: '이사 정보 확인' })).toBeVisible();
  const submitted = page.waitForRequest(req => req.method() === 'PATCH' && req.url().endsWith('/items'));
  await button(page, '견적 요청하기').click();
  const { items } = (await submitted).postDataJSON();
  await expect(page.getByText('견적 받는 중')).toBeVisible();

  const stored = await getEstimate(request, session, estimateId);
  expect(stored.startLocation).toEqual({ address: '서울 출발로 1', detailAddress: '서울 출발로 1 101호', ...HOME });
  expect(stored.endLocation).toEqual({ address: '서울 도착로 2', detailAddress: '서울 도착로 2 101호', ...HOME });
  expect(stored.preferredMovingDate)
    .toBe([day.getFullYear(), month, date].map(part => String(part).padStart(2, '0')).join('-'));
  const furniture = stored.images[0].furnitureList.map((f: any) => [f.label, f.quantity]).sort();
  expect(furniture).toEqual([['DINING_TABLE', 1], ['SOFA', 2]]);
  expect(items.map((item: any) => item.category)).toContain('TRUCK');
  expect(stored.items).toHaveLength(items.length);
  expect(stored.items).toEqual(expect.arrayContaining(
    items.map(({ category, type, quantity }: any) => ({ category, itemType: type, quantity })),
  ));
});
