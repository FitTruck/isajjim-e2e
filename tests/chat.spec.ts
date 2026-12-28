import { expect, test, type APIRequestContext, type Browser, type Page } from '@playwright/test';
import { auth, button, login, PHONE } from './support/app';
import { BACKEND, FRONTEND, signUp } from './support/stack';

const openRoom = async (page: Page) => {
  await page.goto(`${FRONTEND}/my-chat`);
  await page.getByRole('button', { name: /e2e/ }).first().click(); // the sign-up nickname
};
const composer = (page: Page) => page.getByLabel('메시지 입력');
const send = async (page: Page, text: string) => {
  await composer(page).fill(text);
  await button(page, '메시지 보내기').click();
};
// The chat list stays mounted behind the room and previews the last message in its rows.
const bubble = (page: Page, text: string) =>
  page.getByText(text, { exact: true }).and(page.locator(':not([role="button"] *)'));

// Runs a test with two signed-in users who share a chat room.
const withTwoUsers = async (
  { browser, request }: { browser: Browser; request: APIRequestContext }, run: (a: Page, b: Page) => Promise<void>,
) => {
  const [alice, bob] = [await signUp(request), await signUp(request)];
  const room = await request.post(`${BACKEND}/api/v1/chat/rooms`, {
    headers: auth(alice), data: { targetId: bob.userId },
  });
  expect(room.status(), await room.text()).toBe(200);
  const contexts = await Promise.all([alice, bob].map(() => browser.newContext({ viewport: PHONE })));
  try {
    const [a, b] = await Promise.all(contexts.map(context => context.newPage()));
    await login(a, alice);
    await login(b, bob);
    await run(a, b);
  } finally {
    await Promise.all(contexts.map(context => context.close()));
  }
};

test('two users exchange messages live and find them again after reloading', ({ browser, request }) =>
  withTwoUsers({ browser, request }, async (a, b) => {
    await Promise.all([openRoom(a), openRoom(b)]);

    await send(a, '이사 견적 문의드려요');
    await expect(bubble(b, '이사 견적 문의드려요')).toBeVisible();
    await send(b, '언제 이사하시나요?');
    await expect(bubble(a, '언제 이사하시나요?')).toBeVisible();

    await openRoom(b);
    await expect(bubble(b, '이사 견적 문의드려요')).toBeVisible();
    await expect(bubble(b, '언제 이사하시나요?')).toBeVisible();
  }));

test('a message sent while the room is still loading appears without reopening it', ({ browser, request }) =>
  withTwoUsers({ browser, request }, async (a, b) => {
    await openRoom(a);
    // The server has answered without the new message, but the answer reaches the app late.
    let release = () => {};
    const released = new Promise<void>(resolve => { release = resolve; });
    const answered = new Promise<void>(resolve => {
      void b.route(/\/chat\/rooms\/\d+\/messages/, async route => {
        const response = await route.fetch();
        resolve();
        await released;
        await route.fulfill({ response });
      }, { times: 1 });
    });
    await openRoom(b);
    await answered;
    await send(a, '여는 중에 보낸 메시지');
    await expect(bubble(a, '여는 중에 보낸 메시지')).toBeVisible();
    release();

    await expect(bubble(b, '여는 중에 보낸 메시지')).toBeVisible();
  }));

test('messages sent while the connection is lost appear after it returns', ({ browser, request }) =>
  withTwoUsers({ browser, request }, async (a, b) => {
    let online = true;
    let disconnect = () => {};
    await b.routeWebSocket(/\/ws\/chat/, socket => {
      if (!online) return void socket.close();
      const server = socket.connectToServer();
      disconnect = () => { online = false; void server.close(); void socket.close(); };
    });
    await Promise.all([openRoom(a), openRoom(b)]);
    await send(a, '끊기기 전 메시지');
    await expect(bubble(b, '끊기기 전 메시지')).toBeVisible();

    disconnect();
    await send(a, '끊긴 동안 보낸 메시지');
    await expect(bubble(a, '끊긴 동안 보낸 메시지')).toBeVisible();
    await expect(bubble(b, '끊긴 동안 보낸 메시지')).toHaveCount(0);
    online = true;

    await expect(bubble(b, '끊긴 동안 보낸 메시지')).toBeVisible();
    await expect(bubble(b, '끊기기 전 메시지')).toBeVisible();
  }));

test('읽지 않은 채팅은 알림 목록과 종에 포함하지 않고 채팅 탭에서만 센다', ({ browser, request }) =>
  withTwoUsers({ browser, request }, async (a, b) => {
    await openRoom(a);
    await send(a, '이사 날짜 확인 부탁드립니다');
    await expect(bubble(a, '이사 날짜 확인 부탁드립니다')).toBeVisible();

    const count = b.waitForResponse(r => r.url().endsWith('/notifications/unread-count') && r.request().method() === 'GET');
    await b.goto(FRONTEND);
    expect((await (await count).json()).data.unreadCount).toBe(0);
    await expect(b.getByRole('tab', { name: '채팅, 안 읽은 메시지 1개' })).toBeVisible();
    await button(b, '알림 0개').click();
    await expect(b.getByText('아직 알림이 없어요')).toBeVisible();
    await button(b, '뒤로 가기').click();
    await b.getByRole('tab', { name: '채팅, 안 읽은 메시지 1개' }).click();
    const read = b.waitForResponse(r => r.url().endsWith('/read') && r.request().method() === 'PUT');
    await b.getByRole('button', { name: /e2e/ }).first().click();
    expect((await read).ok()).toBe(true);
    await b.goto(FRONTEND + '/my-chat');
    await expect(b.getByRole('button', { name: /e2e/ }).first()).toBeVisible();
    await expect(b.getByRole('tab', { name: '채팅', exact: true })).toBeVisible();
  }));
