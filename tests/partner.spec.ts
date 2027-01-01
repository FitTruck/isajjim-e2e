import { expect, test, type APIRequestContext } from '@playwright/test';
import { joinRoom } from './support/chat';
import { bringMovingDayForward } from './support/db';
import {
  addresses, api, applyAsPartner, approve, approvedPartner, call, createAdmin, newDistrict, requestQuotes,
  selectQuote, sendQuote, uniqueWord, type Partner,
} from './support/partner';
import { signUp, type Session } from './support/stack';

// The moving company's side of a move, by the rules in the backend's docs/partner-app.md.
// Tests run side by side: partners of other tests may receive these requests and the partners here may
// receive theirs, so nothing here counts partners or the requests a partner has received.

const approvalStatus = async (request: APIRequestContext, { session }: Partner) =>
  (await call(request, session, 'GET', '/partner-applications/me')).approvalStatus;
const customerView = (request: APIRequestContext, customer: Session, id: number) =>
  call(request, customer, 'GET', `/quote-requests/${id}`);
const partnerView = (request: APIRequestContext, { session }: Partner, id: number) =>
  call(request, session, 'GET', `/partner/quote-requests/${id}`);

/** The secrets that appear anywhere in the response, so that a leak through a new field counts too. */
const found = (response: unknown, secrets: string[]) =>
  secrets.filter(secret => JSON.stringify(response).includes(secret));

test('a move goes from the partner application to completion at the agreed price', async ({ request }) => {
  const [admin, customer, district] = [await createAdmin(request), await signUp(request), newDistrict()];
  const customerName = `고객 ${uniqueWord()}`;
  await call(request, customer, 'PATCH', '/users/name', { name: customerName });
  const chosen = await applyAsPartner(request, district);
  expect(await approvalStatus(request, chosen)).toBe('PENDING');
  await approve(request, admin, chosen);
  expect(await approvalStatus(request, chosen)).toBe('APPROVED');
  const other = await approvedPartner(request, admin, district);

  const { quoteRequestId, movingDate } = await requestQuotes(request, customer, district);
  const expectNotification = async (session: Session, target: 'CUSTOMER' | 'PARTNER', type: string) => {
    const { notifications } = await call(request, session, 'GET', `/notifications?target=${target}`);
    expect(notifications).toContainEqual(expect.objectContaining({ quoteRequestId, type, read: false }));
  };
  await expectNotification(chosen.session, 'PARTNER', 'REQUEST_RECEIVED');
  await sendQuote(request, chosen, quoteRequestId, 450_000);
  await sendQuote(request, other, quoteRequestId, 520_000);
  const { status, quotes } = await customerView(request, customer, quoteRequestId);
  expect(status).toBe('OPEN');
  expect(quotes.map((q: any) => [q.companyName, q.price, q.status]).sort()).toEqual(
    [[chosen.companyName, 450_000, 'SENT'], [other.companyName, 520_000, 'SENT']].sort());

  await selectQuote(request, customer, quoteRequestId, chosen);
  expect((await customerView(request, customer, quoteRequestId)).status).toBe('RESERVED');
  for (const [partner, outcome, scheduled] of [[chosen, 'SELECTED', true], [other, 'CLOSED', false]] as const) {
    expect((await partnerView(request, partner, quoteRequestId)).request.status).toBe(outcome);
    const schedule = await call(request, partner.session, 'GET',
      `/partner/schedule?from=${movingDate}&to=${movingDate}`);
    expect(schedule.map((entry: any) => entry.quoteRequestId)).toEqual(scheduled ? [quoteRequestId] : []);
  }

  const requestCompletion = `/partner/quote-requests/${quoteRequestId}/completion-request`;
  const complete = `/quote-requests/${quoteRequestId}/complete`;
  for (const [session, path] of [[chosen.session, requestCompletion], [customer, complete]] as const) {
    const early = await api(request, session, 'POST', path);
    expect([early.status, early.body.code], path).toEqual([409, 'QUOTE-011']);
  }
  bringMovingDayForward(quoteRequestId, customer);
  await call(request, chosen.session, 'POST', requestCompletion);
  await expectNotification(customer, 'CUSTOMER', 'COMPLETION_REQUESTED');
  await call(request, customer, 'POST', complete);
  await expectNotification(chosen.session, 'PARTNER', 'MOVING_COMPLETED');
  const retry = await api(request, chosen.session, 'POST', requestCompletion);
  expect([retry.status, retry.body.code]).toEqual([409, 'QUOTE-008']);

  const completed = await customerView(request, customer, quoteRequestId);
  expect(completed.status).toBe('COMPLETED');
  expect(completed.quotes).toEqual([expect.objectContaining({
    partnerId: chosen.session.userId, status: 'COMPLETED', price: 450_000,
  })]);
  expect(found(completed, [chosen.contactPhone, other.contactPhone])).toEqual([]);
  const partnerRecord = await partnerView(request, chosen, quoteRequestId);
  expect(partnerRecord.request).toMatchObject({ status: 'COMPLETED', price: 450_000 });
  const privateAddresses = Object.values(addresses(district))
    .flatMap(({ address, detailAddress }) => [address.split(' ').at(-1)!, detailAddress]);
  expect(found(partnerRecord, [customerName, ...privateAddresses])).toEqual([]);
});

test('partner features are closed to everyone but the approved partners who received the request', async ({ request }) => {
  const [admin, customer, district] = [await createAdmin(request), await signUp(request), newDistrict()];
  const [recipient, applicant] = [
    await approvedPartner(request, admin, district), await applyAsPartner(request, district)];
  // Matches in everything but the region served: the move starts in Seoul.
  const outsider = await approvedPartner(request, admin, district, ['BUSAN']);
  const { quoteRequestId } = await requestQuotes(request, customer, district);
  await sendQuote(request, recipient, quoteRequestId, 450_000);

  const reason = { reason: '일정 변경' };
  const received = `/partner/quote-requests/${quoteRequestId}`;
  const onRequest = [
    ['GET', received], ['PUT', `${received}/quote`, { price: 1_000 }], ['DELETE', `${received}/quote`],
    ['POST', `${received}/decline`], ['PUT', `${received}/price-change`, { price: 1_000, ...reason }],
    ['POST', `${received}/completion-request`], ['POST', `${received}/cancel`, reason],
  ] as const;
  const onAccount = [
    ['GET', '/partner/quote-requests'], ['GET', '/partner/schedule?from=2027-01-01&to=2027-01-31'],
    ['PUT', '/partner/service-info/moving-scales', { movingScales: ['SMALL'] }],
    ['GET', '/partner/settlements'], ['GET', '/partner/settlement-account'],
  ] as const;
  for (const [session, expected] of [[applicant.session, 403], [customer, 403], [null, 401]] as const) {
    for (const [method, path, data] of [...onAccount, ...onRequest]) {
      expect((await api(request, session, method, path, data)).status, `${method} ${path}`).toBe(expected);
    }
  }

  for (const session of [applicant.session, customer, recipient.session]) {
    const attempt = await api(request, session, 'PATCH', `/admin/partner-applications/${applicant.profileId}`,
      { approvalStatus: 'APPROVED' });
    expect(attempt.status).toBe(403);
  }
  expect(await approvalStatus(request, applicant)).toBe('PENDING');

  await call(request, outsider.session, 'GET', '/partner/quote-requests'); // the 404s are not for lack of approval
  const [{ quoteId }] = (await customerView(request, customer, quoteRequestId)).quotes;
  const asked = `/quote-requests/${quoteRequestId}`;
  const byCustomer = [
    ['GET', asked], ['POST', `${asked}/select`, { quoteId, price: 450_000 }],
    ['POST', `${asked}/cancel`, reason], ['POST', `${asked}/complete`],
  ] as const;
  for (const [session, calls] of [[outsider.session, onRequest], [await signUp(request), byCustomer]] as const) {
    for (const [method, path, data] of calls) {
      const { status, body } = await api(request, session, method, path, data);
      expect([status, body.code], `${method} ${path}`).toEqual([404, 'QUOTE-001']);
    }
  }
  expect(await customerView(request, customer, quoteRequestId)).toMatchObject({
    status: 'OPEN', quotes: [{ quoteId, status: 'SENT', price: 450_000 }],
  });
});

test('addresses, the customer name and the partner phone are shown only to the two who agreed', async ({ request }) => {
  const [admin, customer, district] = [await createAdmin(request), await signUp(request), newDistrict()];
  const customerName = `고객 ${uniqueWord()}`; // every account signs up with the same name
  await call(request, customer, 'PATCH', '/users/name', { name: customerName });
  const [chosen, other] = [
    await approvedPartner(request, admin, district), await approvedPartner(request, admin, district)];
  const { startLocation, endLocation } = addresses(district);
  const customerSecrets = [customerName, ...[startLocation, endLocation]
    .flatMap(({ address, detailAddress }) => [address.split(' ').at(-1)!, detailAddress])];
  const partnerPhones = [chosen.contactPhone, other.contactPhone];
  const { quoteRequestId } = await requestQuotes(request, customer, district);
  const list = async (session: Session, path: '/partner/quote-requests' | '/quote-requests') => {
    const page = await call(request, session, 'GET', path);
    expect(page.content, path).toContainEqual(expect.objectContaining({ quoteRequestId }));
    return page;
  };

  const expectAreaOnly = async (partner: Partner) => {
    const detail = await partnerView(request, partner, quoteRequestId);
    expect(detail.estimate.startLocation.address).toBe(`서울 ${district} 출발로`);
    expect(detail.estimate.endLocation.address).toBe('경기 성남시 도착로');
    expect(found([detail, await list(partner.session, '/partner/quote-requests')], customerSecrets)).toEqual([]);
  };
  for (const [partner, price] of [[chosen, 450_000], [other, 520_000]] as const) {
    await expectAreaOnly(partner);
    await sendQuote(request, partner, quoteRequestId, price);
    await expectAreaOnly(partner);
  }
  const offered = await customerView(request, customer, quoteRequestId);
  expect(offered.quotes).toHaveLength(2);
  expect(found([offered, await list(customer, '/quote-requests')], partnerPhones)).toEqual([]);

  await selectQuote(request, customer, quoteRequestId, chosen);
  const reserved = await partnerView(request, chosen, quoteRequestId);
  expect(reserved.customerName).toBe(customerName);
  expect(reserved.estimate).toMatchObject({ startLocation, endLocation });
  const lost = await partnerView(request, other, quoteRequestId);
  expect(lost.request.status).toBe('CLOSED');
  expect(lost.estimate).toBeUndefined();
  expect(found([lost, await list(other.session, '/partner/quote-requests')], customerSecrets)).toEqual([]);
  const booked = await customerView(request, customer, quoteRequestId);
  expect(booked.quotes.find((q: any) => q.partnerId === chosen.session.userId).contactPhone).toBe(chosen.contactPhone);
  expect(found(booked, partnerPhones)).toEqual([chosen.contactPhone]);
});

test('partner and customer chat live, with phone numbers hidden until the reservation', async ({ request }) => {
  const [admin, customer, district] = [await createAdmin(request), await signUp(request), newDistrict()];
  const partner = await approvedPartner(request, admin, district);
  const { quoteRequestId } = await requestQuotes(request, customer, district);
  const tooEarly = await api(request, partner.session, 'POST', '/chat/rooms', { targetId: customer.userId });
  expect([tooEarly.status, tooEarly.body.code]).toEqual([403, 'CHAT-003']);

  const { customerId } = await sendQuote(request, partner, quoteRequestId, 450_000);
  const { roomId } = await call(request, partner.session, 'POST', '/chat/rooms', { targetId: customerId });
  const rooms = await call(request, partner.session, 'GET', '/chat/rooms?role=PARTNER');
  expect(rooms.find((room: any) => room.roomId === roomId)).toMatchObject({
    myRole: 'PARTNER', quote: { quoteRequestId, status: 'SENT', price: 450_000 },
  });
  expect((await call(request, customer, 'GET', `/chat/rooms/${roomId}`)).target.name).toBe(partner.companyName);

  const partnerSide = joinRoom(partner.session, roomId);
  const customerSide = joinRoom(customer, roomId);
  const stored = async () => (await call(request, customer, 'GET', `/chat/rooms/${roomId}/messages?size=100`))
    .messages.map((message: any) => message.content);
  // Sends both ways and waits until each message has reached the other side and the database.
  const exchange = async (messages: Array<{ byPartner: boolean; text: string; shown: string }>) => {
    for (const { byPartner, text, shown } of messages) {
      const [from, to, sender] = byPartner
        ? [partnerSide, customerSide, partner.session] : [customerSide, partnerSide, customer];
      from.send(text);
      await expect.poll(() => to.heardFrom(sender), { message: `"${text}" arrives` }).toContain(shown);
      expect(await stored()).toContain(shown);
    }
  };
  try {
    await Promise.all([partnerSide.ready(), customerSide.ready()]);
    await exchange([
      { byPartner: true, text: '견적 문의는 02-1234-5678로 주세요', shown: '견적 문의는 [가려짐]로 주세요' },
      { byPartner: false, text: '제 번호는 010-9876-5432입니다', shown: '제 번호는 [가려짐]입니다' },
    ]);
    const phones = ['02-1234-5678', '010-9876-5432'];
    const delivered = [...customerSide.heardFrom(partner.session), ...partnerSide.heardFrom(customer)];
    expect(found([delivered, await stored()], phones)).toEqual([]);

    await selectQuote(request, customer, quoteRequestId, partner);
    await exchange([
      { byPartner: true, text: '당일 연락처 02-1234-5678', shown: '당일 연락처 02-1234-5678' },
      { byPartner: false, text: '당일 연락처 010-9876-5432', shown: '당일 연락처 010-9876-5432' },
    ]);
  } finally {
    await Promise.all([partnerSide.close(), customerSide.close()]);
  }
});

test('the customer must see the latest quote and agree to any later price change', async ({ request }) => {
  const [admin, customer, district] = [await createAdmin(request), await signUp(request), newDistrict()];
  const partner = await approvedPartner(request, admin, district);
  const { quoteRequestId } = await requestQuotes(request, customer, district);
  const path = `/quote-requests/${quoteRequestId}`;
  await sendQuote(request, partner, quoteRequestId, 420_000);
  const [{ quoteId, price }] = (await customerView(request, customer, quoteRequestId)).quotes;
  expect(price).toBe(420_000);
  await sendQuote(request, partner, quoteRequestId, 450_000);
  const stale = await api(request, customer, 'POST', `${path}/select`, { quoteId, price });
  expect([stale.status, stale.body.code]).toEqual([409, 'QUOTE-009']);
  expect(await customerView(request, customer, quoteRequestId)).toMatchObject({
    status: 'OPEN', quotes: [{ quoteId, status: 'SENT', price: 450_000 }],
  });
  await selectQuote(request, customer, quoteRequestId, partner);

  for (const [proposal, accepted, agreed] of [[520_000, false, 450_000], [500_000, true, 500_000]] as const) {
    const reason = '사다리차 추가';
    await call(request, partner.session, 'PUT', `/partner${path}/price-change`, { price: proposal, reason });
    const [offer] = (await customerView(request, customer, quoteRequestId)).quotes;
    const pending = { price: 450_000, proposedPrice: proposal, proposedReason: reason };
    expect(offer).toMatchObject(pending);
    expect((await partnerView(request, partner, quoteRequestId)).request).toMatchObject(pending);

    await call(request, customer, 'POST', `${path}/price-change/answer`, { accepted, price: offer.proposedPrice });
    const [customerQuote] = (await customerView(request, customer, quoteRequestId)).quotes;
    const partnerQuote = (await partnerView(request, partner, quoteRequestId)).request;
    for (const quote of [customerQuote, partnerQuote]) {
      expect(quote).toMatchObject({ status: 'SELECTED', price: agreed });
      expect(quote.proposedPrice).toBeUndefined();
      expect(quote.proposedReason).toBeUndefined();
    }
  }
});

test('a partner takes one move a day and can offer again once it cancels', async ({ request }) => {
  const [admin, district] = [await createAdmin(request), newDistrict()];
  const partner = await approvedPartner(request, admin, district);
  const [first, second] = [await signUp(request), await signUp(request)];
  const { quoteRequestId: firstId, movingDate } = await requestQuotes(request, first, district);
  const { quoteRequestId: secondId } = await requestQuotes(request, second, district, movingDate);
  const schedule = () => call(request, partner.session, 'GET',
    `/partner/schedule?from=${movingDate}&to=${movingDate}`);
  await sendQuote(request, partner, firstId, 450_000);
  await sendQuote(request, partner, secondId, 480_000);
  const [{ quoteId, price }] = (await customerView(request, second, secondId)).quotes;
  const select = `/quote-requests/${secondId}/select`;
  await selectQuote(request, first, firstId, partner);
  const conflict = await api(request, second, 'POST', select, { quoteId, price });
  expect([conflict.status, conflict.body.code]).toEqual([409, 'QUOTE-014']);
  expect(await customerView(request, second, secondId)).toMatchObject({
    status: 'OPEN', quotes: [{ quoteId, status: 'SENT', price: 480_000 }],
  });
  expect(await schedule()).toMatchObject([{ quoteRequestId: firstId }]);

  // The booked day closes the other request to new prices.
  expect((await partnerView(request, partner, secondId)).request).toMatchObject({ canSendQuote: false, dayBooked: true });
  expect((await customerView(request, second, secondId)).quotes).toMatchObject([{ quoteId, dayBooked: true }]);
  const resend = await api(request, partner.session, 'PUT', `/partner/quote-requests/${secondId}/quote`, { price: 470_000 });
  expect([resend.status, resend.body.code]).toEqual([409, 'QUOTE-017']);

  const reason = '차량 정비';
  await call(request, partner.session, 'POST', `/partner/quote-requests/${firstId}/cancel`, { reason });
  const canceled = { status: 'CANCELED', canceledBy: 'PARTNER', cancelReason: reason };
  const customerRecord = await customerView(request, first, firstId);
  const partnerRecord = await partnerView(request, partner, firstId);
  expect(customerRecord).toMatchObject({ ...canceled, quotes: [{ status: 'CANCELED' }] });
  expect(found(customerRecord, [partner.contactPhone])).toEqual([]);
  expect(partnerRecord.request).toMatchObject(canceled);
  expect(partnerRecord.estimate).toBeUndefined();
  expect(partnerRecord.customerName).toBeUndefined();
  expect(await schedule()).toEqual([]);
  expect((await partnerView(request, partner, secondId)).request).toMatchObject({ canSendQuote: true, dayBooked: false });
  expect((await customerView(request, second, secondId)).quotes).toMatchObject([{ quoteId, dayBooked: false }]);

  await call(request, second, 'POST', select, { quoteId, price });
  expect(await customerView(request, second, secondId)).toMatchObject({
    status: 'RESERVED', quotes: [{ quoteId, status: 'SELECTED', price: 480_000 }],
  });
  expect(await schedule()).toMatchObject([{ quoteRequestId: secondId, price: 480_000 }]);
});

test('days off decide who is asked, and a new day off holds back quotes already sent', async ({ request }) => {
  const [admin, customer, district] = [await createAdmin(request), await signUp(request), newDistrict()];
  const [partner, resting] = [
    await approvedPartner(request, admin, district), await approvedPartner(request, admin, district),
  ];
  const service = { regions: ['SEOUL', 'GYEONGGI'], oneTonTruckCount: 1, twoPointFiveTonTruckCount: 0, fiveTonTruckCount: 0 };
  const changeDays = ({ session }: Partner, days: object) =>
    call(request, session, 'PUT', '/partner/service-info', { ...service, ...days });
  const { quoteRequestId: sentId, movingDate } = await requestQuotes(request, customer, district);
  await changeDays(resting, { closedDates: [movingDate] });
  const { quoteRequestId } = await requestQuotes(request, customer, district, movingDate);
  expect((await api(request, partner.session, 'GET', `/partner/quote-requests/${quoteRequestId}`)).status).toBe(200);
  expect((await api(request, resting.session, 'GET', `/partner/quote-requests/${quoteRequestId}`)).status).not.toBe(200);

  await sendQuote(request, partner, sentId, 450_000);
  await changeDays(partner, { closedDates: [movingDate] });
  const { notifications } = await call(request, customer, 'GET', '/notifications?target=CUSTOMER');
  expect(notifications).toContainEqual(expect.objectContaining({ quoteRequestId: sentId, type: 'QUOTE_UNAVAILABLE' }));
  expect((await partnerView(request, partner, quoteRequestId)).request)
    .toMatchObject({ canSendQuote: false, dayClosed: true, dayBooked: false });
  const late = await api(request, partner.session, 'PUT', `/partner/quote-requests/${quoteRequestId}/quote`, { price: 450_000 });
  expect([late.status, late.body.code]).toEqual([409, 'QUOTE-018']);
  const [{ quoteId, price }] = (await customerView(request, customer, sentId)).quotes;
  const refused = await api(request, customer, 'POST', `/quote-requests/${sentId}/select`, { quoteId, price });
  expect([refused.status, refused.body.code]).toEqual([409, 'QUOTE-014']);

  await changeDays(partner, { closedDates: [] });
  await selectQuote(request, customer, sentId, partner);
  const reserved = await api(request, partner.session, 'PUT', '/partner/service-info', { ...service, closedDates: [movingDate] });
  expect([reserved.status, reserved.body.code]).toEqual([409, 'PARTNER-006']);
});

test('withdrawing or declining a quote updates both lists and the partner can offer again', async ({ request }) => {
  const [admin, customer, district] = [await createAdmin(request), await signUp(request), newDistrict()];
  const partner = await approvedPartner(request, admin, district);
  const { quoteRequestId } = await requestQuotes(request, customer, district);
  const path = `/partner/quote-requests/${quoteRequestId}`;
  const list = async (status: string) =>
    (await call(request, partner.session, 'GET', `/partner/quote-requests?status=${status}`))
      .content.filter((received: any) => received.quoteRequestId === quoteRequestId);
  const offers = async () => (await customerView(request, customer, quoteRequestId)).quotes;

  expect(await list('RECEIVED')).toMatchObject([{ status: 'RECEIVED', canSendQuote: true }]);
  await sendQuote(request, partner, quoteRequestId, 450_000);
  expect(await list('RECEIVED')).toEqual([]);
  expect(await list('SENT')).toMatchObject([{ quoteRequestId, price: 450_000 }]);
  expect(await offers()).toMatchObject([{ price: 450_000 }]);

  await call(request, partner.session, 'DELETE', `${path}/quote`);
  expect(await list('SENT')).toEqual([]);
  expect(await list('RECEIVED')).toMatchObject([{ quoteRequestId, canSendQuote: true }]);
  expect(await offers()).toEqual([]);

  await call(request, partner.session, 'POST', `${path}/decline`);
  expect(await list('DECLINED')).toMatchObject([{ quoteRequestId, canSendQuote: true }]);
  expect(await offers()).toEqual([]);
  await sendQuote(request, partner, quoteRequestId, 430_000);
  expect(await list('DECLINED')).toEqual([]);
  expect(await offers()).toMatchObject([{ partnerId: partner.session.userId, price: 430_000 }]);
});
