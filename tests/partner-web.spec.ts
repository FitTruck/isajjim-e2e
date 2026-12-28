import { expect, test } from '@playwright/test';
import { button, loginPartner, PHONE } from './support/app';
import {
  addresses, approvedPartner, call, createAdmin, newDistrict, requestQuotes, selectQuote, uniqueWord,
} from './support/partner';
import { BACKEND, signUp } from './support/stack';

test.use({ viewport: PHONE });

test('a partner sends a quote on the web, sees the booking and cancels it', async ({ page, request }) => {
  const district = newDistrict();
  const partner = await approvedPartner(request, await createAdmin(request), district);
  const customer = await signUp(request);
  const customerName = `고객 ${uniqueWord()}`;
  await call(request, customer, 'PATCH', '/users/name', { name: customerName });
  const { quoteRequestId, movingDate } = await requestQuotes(request, customer, district);
  const customerView = () => call(request, customer, 'GET', `/quote-requests/${quoteRequestId}`);
  const privateInfo = [customerName, ...Object.values(addresses(district))
    .flatMap(({ address, detailAddress }) => [address.split(' ').at(-1)!, detailAddress])];

  await loginPartner(page, partner.session);
  await expect(page.getByRole('heading', { name: partner.companyName })).toBeVisible();
  await page.getByRole('button', { name: /새 견적 요청/ }).click();
  await page.getByRole('button', { name: /새 요청/ }).filter({ hasText: district }).click();
  await expect(button(page, '견적 작성하기')).toBeVisible();
  for (const text of privateInfo) await expect(page.getByText(text)).toHaveCount(0);

  const message = '포장과 가구 조립이 포함된 금액이에요';
  await button(page, '견적 작성하기').click();
  await page.getByRole('textbox', { name: '이사 총금액' }).fill('735000');
  await page.getByRole('textbox', { name: '고객에게 보낼 설명' }).fill(message);
  await button(page, '견적 보내기').click();
  const confirmation = page.getByRole('dialog');
  await expect(confirmation).toContainText('735,000원');
  await confirmation.getByRole('button', { name: '견적 보내기' }).click();
  await expect(page.getByText('견적을 보냈어요')).toBeVisible();
  await button(page, '보낸 견적 보기').click();
  await expect(page.getByRole('tab', { name: '견적 요청', selected: true })).toBeVisible();
  await expect(page.getByRole('tab', { name: /보낸 견적/, selected: true })).toBeVisible();
  const sent = page.getByRole('button', { name: /고객 확인 중/ }).filter({ hasText: district });
  await expect(sent).toContainText('735,000원');
  await sent.click();
  await expect(page.getByText(message)).toBeVisible();
  await button(page, '뒤로 가기').click();

  const partnerId = partner.session.userId;
  const offered = await customerView();
  expect(offered).toMatchObject({ status: 'OPEN', quotes: [{ partnerId, status: 'SENT', price: 735_000, message }] });
  expect(JSON.stringify(offered)).not.toContain(partner.contactPhone);
  const booked = await selectQuote(request, customer, quoteRequestId, partner);
  expect(booked).toMatchObject({
    status: 'RESERVED', quotes: [{ partnerId, status: 'SELECTED', price: 735_000, contactPhone: partner.contactPhone }],
  });

  await page.getByRole('tab', { name: '일정', exact: true }).click();
  const day = new Date(movingDate).toLocaleDateString('ko-KR', { timeZone: 'UTC', month: 'long', day: 'numeric' });
  await expect(page.getByRole('heading', { name: day })).toBeVisible();
  const booking = page.getByRole('button', { name: /예약 확정/ }).filter({ hasText: district });
  await expect(booking).toContainText('735,000원');
  await booking.click();
  for (const text of privateInfo) await expect(page.getByText(text)).toBeVisible();

  const reason = '이사 차량을 수리해야 해요';
  await button(page, '예약 취소하기').click();
  await page.getByRole('textbox', { name: '취소하는 이유' }).fill(reason);
  // Let the cancellation reach Spring, then drop only the first detail refresh.
  const detail = `${BACKEND}/api/v1/partner/quote-requests/${quoteRequestId}`;
  await page.route(detail, route => route.abort(), { times: 1 });
  await button(page, '예약 취소하기').click();
  await expect(page.getByText('인터넷에 연결되지 않았어요')).toBeVisible();
  for (const text of privateInfo) await expect(page.getByText(text)).toHaveCount(0);

  await button(page, '다시 시도').click();
  await expect(page.getByText('예약이 취소됐어요')).toBeVisible();
  await expect(page.getByText(reason)).toBeVisible();
  for (const text of privateInfo) await expect(page.getByText(text)).toHaveCount(0);
  const canceled = await customerView();
  expect(canceled).toMatchObject({
    status: 'CANCELED', canceledBy: 'PARTNER', cancelReason: reason, quotes: [{ partnerId, status: 'CANCELED' }],
  });
  expect(JSON.stringify(canceled)).not.toContain(partner.contactPhone);
  await button(page, '뒤로 가기').click();
  await expect(page.getByText('예정된 이사가 없어요', { exact: true })).toBeVisible();
});
