import { expect, test } from '@playwright/test';
import { button, login, loginPartner, PHONE } from './support/app';
import { bringMovingDayForward } from './support/db';
import {
  addresses, api, approvedPartner, call, createAdmin, newDistrict, requestQuotes, selectQuote, sendQuote, uniqueWord,
} from './support/partner';
import { FRONTEND, signUp } from './support/stack';

test.use({ viewport: PHONE });

// Both apps are open side by side and no backend response is replaced.
// The stack sets no fee rate, so payment is off, as it is in production until the fee is decided.
test('a customer books the quote a partner sent and both finish the move on their screens', async ({ page, browser, request }) => {
  const [admin, customer, district] = [await createAdmin(request), await signUp(request), newDistrict()];
  const customerName = `고객 ${uniqueWord()}`;
  await call(request, customer, 'PATCH', '/users/name', { name: customerName });
  const chosen = await approvedPartner(request, admin, district);
  const other = await approvedPartner(request, admin, district);
  const { quoteRequestId } = await requestQuotes(request, customer, district);
  await sendQuote(request, other, quoteRequestId, 520_000);

  const partnerPage = await (await browser.newContext({ viewport: PHONE })).newPage();
  await loginPartner(partnerPage, chosen.session);
  await partnerPage.getByRole('button', { name: /새 견적 요청/ }).click();
  await partnerPage.getByRole('button', { name: /새 요청/ }).filter({ hasText: district }).click();
  await button(partnerPage, '견적 작성하기').click();
  const message = '포장과 가구 조립이 포함된 금액이에요';
  await partnerPage.getByRole('textbox', { name: '이사 총금액' }).fill('450000');
  await partnerPage.getByRole('textbox', { name: '고객에게 보낼 설명' }).fill(message);
  await button(partnerPage, '견적 보내기').click();
  await partnerPage.getByRole('dialog').getByRole('button', { name: '견적 보내기' }).click();
  await expect(partnerPage.getByText('견적을 보냈어요')).toBeVisible();
  await button(partnerPage, '보낸 견적 보기').click();

  // The customer compares both quotes and opens the chat of the one they want.
  await login(page, customer);
  await page.goto(`${FRONTEND}/my-estimate`);
  await page.getByRole('button', { name: /견적 2개 도착/ }).filter({ hasText: district }).click();
  await expect(page.getByText('도착한 견적 2')).toBeVisible();
  for (const text of [chosen.companyName, '450,000원', message, other.companyName, '520,000원']) {
    await expect(page.getByText(text, { exact: true })).toBeVisible();
  }

  const offer = page.getByText(message, { exact: true }).locator('xpath=ancestor::*[.//*[@role="button"]][1]');
  await offer.getByRole('button', { name: '채팅하기' }).click();
  await button(page, '결제 요청 확인하기').click();
  await button(page, '450,000원 결제하기').click();
  await expect(page.getByText(/이사 예약은 확정됐지만 아직 결제하지 않았어요/)).toBeVisible();
  await button(page, '확인').click();
  const booked = await call(request, customer, 'GET', `/quote-requests/${quoteRequestId}`);
  expect(booked).toMatchObject({
    status: 'RESERVED', quotes: [{ partnerId: chosen.session.userId, status: 'SELECTED', price: 450_000 }],
  });

  // The booking opens the customer's name and address to the chosen partner.
  const openBooking = async () => {
    await partnerPage.getByRole('tab', { name: '일정', exact: true }).click();
    await partnerPage.getByRole('button', { name: /예약 확정/ }).filter({ hasText: district }).click();
  };
  await openBooking();
  const { startLocation } = addresses(district);
  for (const text of [customerName, startLocation.detailAddress]) {
    await expect(partnerPage.getByText(text)).toBeVisible();
  }

  bringMovingDayForward(quoteRequestId, customer);
  await partnerPage.reload(); // starts at home
  await openBooking();
  await button(partnerPage, '이사 완료 요청하기').click();
  await button(partnerPage, '완료 요청하기').click();
  await expect(button(partnerPage, '한 번 더 요청하기')).toBeVisible();

  await page.goto(`${FRONTEND}/my-estimate`);
  await page.getByRole('button', { name: /예약 확정/ }).filter({ hasText: district }).click();
  await button(page, '이사 완료').click();
  await expect(page.getByText('이사를 완료할까요?')).toBeVisible();
  await button(page, '이사 완료').last().click();
  await expect(page.getByRole('button', { name: /이사 완료/ }).filter({ hasText: district })).toBeVisible();
  await expect(page.getByText(chosen.companyName)).toBeVisible();

  await partnerPage.reload();
  await partnerPage.getByRole('tab', { name: '일정', exact: true }).click();
  await partnerPage.getByRole('tab', { name: '완료', exact: true }).click();
  await expect(partnerPage.getByText(new RegExp(district))).toBeVisible();
  await expect(partnerPage.getByText('450,000원')).toBeVisible();
  expect(await call(request, customer, 'GET', `/quote-requests/${quoteRequestId}`)).toMatchObject({
    status: 'COMPLETED', quotes: [{ partnerId: chosen.session.userId, status: 'COMPLETED', price: 450_000 }],
  });
});

test('a customer reports a problem, and the admin settles the move while both see it is being checked', async ({ page, browser, request }) => {
  const [admin, customer, district] = [await createAdmin(request), await signUp(request), newDistrict()];
  const partner = await approvedPartner(request, admin, district);
  const { quoteRequestId } = await requestQuotes(request, customer, district);
  await sendQuote(request, partner, quoteRequestId, 450_000);
  const reserved = await selectQuote(request, customer, quoteRequestId, partner);
  // In-app payment is off in this stack, so neither deadline applies.
  expect([reserved.paymentDueAt ?? null, reserved.autoCompleteAt ?? null]).toEqual([null, null]);
  const early = await api(request, customer, 'POST', `/quote-requests/${quoteRequestId}/issue`, { detail: '이르다' });
  expect([early.status, early.body.code]).toEqual([409, 'QUOTE-011']);

  bringMovingDayForward(quoteRequestId, customer);
  await login(page, customer);
  await page.goto(`${FRONTEND}/my-estimate`);
  await page.getByRole('button', { name: /예약 확정/ }).filter({ hasText: district }).click();
  await button(page, '문제가 있어요').click();
  await expect(button(page, '문제 알리기')).toBeDisabled();
  const detail = `냉장고 문이 찌그러졌어요 ${uniqueWord()}`;
  await page.getByRole('textbox', { name: '문제 내용' }).fill(detail);
  await button(page, '문제 알리기').click();
  await expect(page.getByText(/관리자가 확인하고 있어요/)).toBeVisible();
  await expect(button(page, '문제가 있어요')).toBeHidden();

  const partnerPage = await (await browser.newContext({ viewport: PHONE })).newPage();
  await loginPartner(partnerPage, partner.session);
  await partnerPage.getByRole('tab', { name: '일정', exact: true }).click();
  await partnerPage.getByRole('button', { name: /예약 확정/ }).filter({ hasText: district }).click();
  await expect(partnerPage.getByText('고객이 이사에 문제가 있다고 알렸어요')).toBeVisible();

  const issues = async () => (await call(request, admin, 'GET', '/admin/quote-requests/issues?size=100')).content;
  expect(await issues()).toContainEqual(expect.objectContaining({ quoteRequestId, customerId: customer.userId, detail }));
  expect((await api(request, customer, 'GET', '/admin/quote-requests/issues')).status).toBe(403);
  await call(request, admin, 'POST', `/admin/quote-requests/${quoteRequestId}/complete`);
  expect((await issues()).map((issue: any) => issue.quoteRequestId)).not.toContain(quoteRequestId);
});

test('a quote from a partner booked that day is shown as unavailable and cannot be paid', async ({ page, request }) => {
  const [admin, customer, rival, district] = [
    await createAdmin(request), await signUp(request), await signUp(request), newDistrict()];
  const booked = await approvedPartner(request, admin, district);
  const free = await approvedPartner(request, admin, district);
  const { quoteRequestId, movingDate } = await requestQuotes(request, customer, district);
  const { quoteRequestId: rivalId } = await requestQuotes(request, rival, district, movingDate);
  await sendQuote(request, booked, quoteRequestId, 450_000);
  await sendQuote(request, free, quoteRequestId, 520_000);
  await sendQuote(request, booked, rivalId, 480_000);
  await selectQuote(request, rival, rivalId, booked);

  await login(page, customer);
  await page.goto(`${FRONTEND}/my-estimate`);
  await page.getByRole('button', { name: /견적 1개 도착/ }).filter({ hasText: district }).click();
  await expect(page.getByText('예약 불가', { exact: true })).toHaveCount(1);
  await expect(page.getByText(free.companyName, { exact: true })).toBeVisible();
  await button(page, '채팅하기').last().click(); // unavailable quotes come last
  await expect(button(page, '그날은 예약할 수 없어요')).toBeDisabled();
  await expect(button(page, '결제 요청 확인하기')).toHaveCount(0);
});
