import { expect, test, type Route } from '@playwright/test';
import { auth, button, login, PHONE } from './support/app';
import { BACKEND, FRONTEND, signUp } from './support/stack';

test.use({ viewport: PHONE });

test('채팅에서 결제를 재시도해도 예약은 한 번만 하고, 감액에 동의하면 환불 금액을 표시한다', async ({ page, request }) => {
  const customer = await signUp(request);
  const partner = await signUp(request);
  const rooms = BACKEND + '/api/v1/chat/rooms';
  const response = await request.post(rooms, { headers: auth(customer), data: { targetId: partner.userId } });
  expect(response.status()).toBe(200);
  const { roomId } = (await response.json()).data;
  await login(page, customer);

  // 실제 채팅방에 테스트 견적을 붙이고, 결제사 스크립트와 승인 API는 로컬에서 대체한다.
  const amount = 1150000;
  const quote = { quoteId: 51, partnerId: partner.userId, companyName: '테스트 이사', price: amount };
  const move = { quoteRequestId: 14, estimateId: 4, movingDate: '2099-11-24', startArea: '역삼동', endArea: '잠실동' };
  const base = BACKEND + '/api/v1/quote-requests/' + move.quoteRequestId;
  let orders = 0;
  let proposedPrice: number | undefined;
  let refundAmount = 0;
  const bookings: unknown[] = [];
  const confirmations: unknown[] = [];
  const reply = (route: Route, data: unknown) => route.fulfill({ json: { code: 'OK', data } });
  await page.route(rooms + '/' + roomId, async route => {
    const room = await route.fetch();
    const { data } = await room.json();
    await reply(route, { ...data, quote: { ...move, price: amount, status: 'SENT' } });
  });
  await page.route(BACKEND + '/api/v1/estimates/' + move.estimateId, route =>
    reply(route, { estimateId: move.estimateId, items: [], images: [] }));
  const details = () => ({
    ...move, status: bookings.length ? 'RESERVED' : 'OPEN',
    quotes: [{ ...quote, price: amount - refundAmount, proposedPrice, status: bookings.length ? 'SELECTED' : 'SENT' }],
    payment: { paidAmount: confirmations.length ? amount - refundAmount : 0, unpaidAmount: bookings.length && !confirmations.length ? amount : 0, refundAmount, confirming: false },
  });
  await page.route(base, route => reply(route, details()));
  await page.route(base + '/select', route => {
    bookings.push(route.request().postDataJSON());
    return reply(route, details());
  });
  await page.route(base + '/payments', route => reply(route, {
    orderId: 'order_' + ++orders, orderName: '이사', amount, clientKey: 'test_ck_local',
  }));
  await page.route(base + '/payments/confirm', route => {
    confirmations.push(route.request().postDataJSON());
    return reply(route, {});
  });
  await page.route(base + '/price-change/answer', route => {
    expect(route.request().postDataJSON()).toEqual({ price: 1000000, accepted: true });
    refundAmount = amount - 1000000;
    proposedPrice = undefined;
    return reply(route, details());
  });
  await page.route('https://js.tosspayments.com/**', route => route.fulfill({
    contentType: 'application/javascript',
    body: `window.TossPayments = () => ({ payment: () => ({
      requestPayment({ orderId, amount, successUrl, failUrl }) {
        const failed = orderId === 'order_1';
        const url = new URL(failed ? failUrl : successUrl);
        url.searchParams.set('orderId', orderId);
        if (failed) url.searchParams.set('code', 'REJECT_CARD_COMPANY');
        else {
          url.searchParams.set('paymentKey', 'test_payment');
          url.searchParams.set('amount', amount.value);
        }
        location.assign(url);
      }
    }) });`,
  }));

  await page.goto(FRONTEND + '/my-chat');
  await page.getByRole('button', { name: /e2e/ }).click();
  await button(page, '결제 요청 확인하기').click();
  await page.getByRole('radio', { name: '계좌이체' }).click();
  await button(page, '1,150,000원 결제하기').click();
  await expect(page.getByText('결제하지 못했어요')).toBeVisible();
  await expect(page.getByText('계좌이체')).toBeVisible();
  expect(confirmations).toEqual([]);
  await button(page, '다시 결제하기').click();
  await button(page, '1,150,000원 결제하기').click();
  await expect(page.getByText('결제가 완료됐어요')).toBeVisible();
  expect(bookings).toEqual([{ quoteId: quote.quoteId, price: amount }]);
  expect(orders).toBe(2);
  expect(confirmations).toEqual([{ orderId: 'order_2', paymentKey: 'test_payment', amount }]);
  await button(page, '채팅방으로 돌아가기').click();
  await expect(page.getByText('안전 결제 완료')).toBeVisible();
  proposedPrice = 1000000;
  await button(page, '결제 내역 확인하기').click();
  await button(page, '금액 변경 요청 확인').click();
  // 앱의 금액 변경 창이 영수증 모양으로 바뀌는 동안에는 예전 문구와 새 문구를 모두 받는다.
  await expect(page.getByText(/^-150,000원$|기존 금액 1,150,000원 → 변경 금액 1,000,000원/)).toBeVisible();
  await page.getByRole('button', { name: /^(변경에 )?동의하기$/ }).click();
  await expect(page.getByText('150,000원', { exact: true })).toBeVisible();
  await expect(button(page, '금액 변경 요청 확인')).toHaveCount(0);
});
