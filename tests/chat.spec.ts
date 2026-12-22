import { expect, test, type Page } from '@playwright/test';
import { auth, button, login, PHONE } from './support/app';
import { BACKEND, FRONTEND, signUp } from './support/stack';

test('two users exchange messages live and find them again after reloading', async ({ browser, request }) => {
  const [alice, bob] = [await signUp(request), await signUp(request)];
  const room = await request.post(`${BACKEND}/api/v1/chat/rooms`, {
    headers: auth(alice), data: { targetId: bob.userId },
  });
  expect(room.status(), await room.text()).toBe(200);

  const openRoom = async (page: Page) => {
    await page.goto(`${FRONTEND}/my-chat`);
    await page.getByRole('button', { name: /e2e/ }).first().click(); // the sign-up nickname
    await expect(page.getByLabel('메시지 입력')).toBeVisible();
  };
  // The chat list stays mounted behind the room and previews the last message in its rows.
  const bubble = (page: Page, text: string) =>
    page.getByText(text, { exact: true }).and(page.locator(':not([role="button"] *)'));
  const send = async (page: Page, text: string) => {
    await page.getByLabel('메시지 입력').fill(text);
    await button(page, '메시지 보내기').click();
  };
  const contexts = await Promise.all([alice, bob].map(() => browser.newContext({ viewport: PHONE })));
  try {
    const [a, b] = await Promise.all(contexts.map(context => context.newPage()));
    await login(a, alice);
    await login(b, bob);
    await Promise.all([openRoom(a), openRoom(b)]);

    await send(a, '이사 견적 문의드려요');
    await expect(bubble(b, '이사 견적 문의드려요')).toBeVisible();
    await send(b, '언제 이사하시나요?');
    await expect(bubble(a, '언제 이사하시나요?')).toBeVisible();

    await openRoom(b);
    await expect(bubble(b, '이사 견적 문의드려요')).toBeVisible();
    await expect(bubble(b, '언제 이사하시나요?')).toBeVisible();
  } finally {
    await Promise.all(contexts.map(context => context.close()));
  }
});
