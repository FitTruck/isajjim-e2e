import { expect, test } from '@playwright/test';
import { auth, button, login, PHONE, roomPhoto } from './support/app';
import { BACKEND, FRONTEND, ROOM_PHOTO, signUp } from './support/stack';

test.use({ viewport: PHONE });

test('a rejected access token is renewed without signing in again', async ({ page, request }) => {
  const session = await signUp(request);
  await login(page, session);
  const rejected = session.accessToken.replace(/[^.]+$/, 'invalid');
  await page.evaluate(token => localStorage.setItem('accessToken', token), rejected);

  const renewal = page.waitForResponse(response =>
    response.url() === `${BACKEND}/api/v1/users/reissue` && response.request().method() === 'POST');
  // The home screen's estimates request may still be in flight.
  let sawUnauthorized = false;
  const retry = page.waitForResponse(response => {
    if (response.url() !== `${BACKEND}/api/v1/estimates` || response.request().method() !== 'GET') return false;
    const authorization = response.request().headers().authorization;
    if (response.status() === 401 && authorization === `Bearer ${rejected}`) sawUnauthorized = true;
    return sawUnauthorized && response.status() === 200 && authorization !== `Bearer ${session.accessToken}`;
  });
  await page.goto(`${FRONTEND}/my-estimate`);

  const response = await renewal;
  expect(response.status()).toBe(200);
  const { accessToken } = (await response.json()).data;
  const retriedWith = (await retry).request().headers().authorization;
  expect(retriedWith === `Bearer ${accessToken}`, 'the retry uses the renewed token').toBe(true);
  const stored = await page.evaluate(() => localStorage.getItem('accessToken'));
  expect(Boolean(stored) && stored === accessToken && stored !== rejected, 'the renewed access token is stored').toBe(true);
  await expect(page).toHaveURL(`${FRONTEND}/my-estimate`);
});

test('logging out ends the session on the server as well', async ({ page, request }) => {
  const session = await signUp(request);
  await login(page, session);
  await page.goto(`${FRONTEND}/settings`);
  await button(page, '로그아웃').click();
  await expect(page).toHaveURL(`${FRONTEND}/login`);

  const kept = await page.evaluate(() => [localStorage.getItem('accessToken'), localStorage.getItem('refreshToken')]);
  expect(kept).toEqual([null, null]);
  // Someone who copied the tokens must not be able to keep using the account.
  expect((await request.get(`${BACKEND}/api/v1/users/me`, { headers: auth(session) })).status()).toBe(401);
  const renewal = await request.post(`${BACKEND}/api/v1/users/reissue`, { data: { refreshToken: session.refreshToken } });
  expect(renewal.status()).toBe(401);
});

test('partner application is stored with its registration document', async ({ page, request }) => {
  const session = await signUp(request);
  await login(page, session);
  await page.goto(`${FRONTEND}/partner/apply`);
  await page.getByRole('button', { name: /^소형 이사/ }).click();

  const digits = String(Date.now()).slice(-10); // registration numbers must be unique
  const field = (name: string) => page.getByRole('textbox', { name, exact: true });
  await field('업체명').fill('테스트 이사');
  await field('대표자명').fill('김이사');
  await field('사업자등록번호').fill(digits);
  await field('사업장 주소').fill('서울 테스트로 3');
  await field('연락처').fill('02-9876-5432');
  const chooser = page.waitForEvent('filechooser');
  const uploaded = page.waitForResponse(response => response.request().method() === 'PUT');
  await button(page, '사업자등록증 사진 올리기').click();
  await (await chooser).setFiles(ROOM_PHOTO);
  expect((await uploaded).status()).toBe(200);
  await expect(page.getByRole('progressbar')).toHaveCount(0); // the form ignores submits while uploading
  await button(page, '서울').click();
  await button(page, '1톤').click();
  await expect(button(page, '신청하기')).toBeDisabled();
  await button(page, '평일').click();
  await button(page, '신청하기').click();
  await expect(page.getByText('승인되면 알림으로 알려드려요')).toBeVisible();

  const response = await request.get(`${BACKEND}/api/v1/partner-applications/me`, { headers: auth(session) });
  const application = (await response.json()).data;
  expect(application).toMatchObject({
    companyName: '테스트 이사', representativeName: '김이사',
    businessRegistrationNumber: digits.replace(/^(\d{3})(\d{2})(\d{5})$/, '$1-$2-$3'),
    businessAddress: '서울 테스트로 3', contactPhone: '02-9876-5432', approvalStatus: 'PENDING',
    movingScales: ['SMALL'],
    serviceInfo: { regions: ['SEOUL'], oneTonTruckCount: 1 },
  });
  expect(application.serviceInfo.availableDays.sort()).toEqual(['FRIDAY', 'MONDAY', 'THURSDAY', 'TUESDAY', 'WEDNESDAY']);
  const document = await request.get(application.businessRegistrationImageUrl);
  expect((await document.body()).equals(roomPhoto), 'the stored document is the chosen file').toBe(true);
});

test('user changes the name, then withdraws and loses access', async ({ page, request }) => {
  const session = await signUp(request);
  await login(page, session);
  const me = () => request.get(`${BACKEND}/api/v1/users/me`, { headers: auth(session) });
  await page.goto(`${FRONTEND}/settings/profile`);

  await page.getByRole('button', { name: '이름' }).click();
  await page.getByRole('textbox', { name: '이름' }).fill('새이름');
  await button(page, '저장').click();
  await expect(page.getByRole('button', { name: '새이름' })).toBeVisible();
  expect((await (await me()).json()).data.name).toBe('새이름');

  await page.getByRole('button', { name: '회원 탈퇴' }).click();
  await expect(page.getByText('정말 탈퇴하시겠어요?')).toBeVisible();
  await page.getByRole('button', { name: '회원 탈퇴' }).last().click();
  await expect(page.getByText('회원 탈퇴 완료')).toBeVisible();

  expect((await me()).status()).toBe(401);
  const renewal = await request.post(`${BACKEND}/api/v1/users/reissue`, { data: { refreshToken: session.refreshToken } });
  expect(renewal.status(), 'the refresh token ends with the account').toBe(401);
});

test('an incomplete partner application cannot be submitted', async ({ page, request }) => {
  await login(page, await signUp(request));
  await page.goto(`${FRONTEND}/partner/apply`);

  await page.getByRole('button', { name: /^가정 이사/ }).click();
  await expect(page.getByRole('textbox', { name: '업체명' })).toBeVisible();
  await expect(button(page, '신청하기')).toBeDisabled();
  await page.getByRole('textbox', { name: '업체명' }).fill('신청 중인 업체');
  await expect(button(page, '신청하기')).toBeDisabled();
});
