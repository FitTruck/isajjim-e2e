import { randomInt } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { auth, button, loginPartner, PHONE, roomPhoto } from './support/app';
import { approve, call, createAdmin, uniqueWord } from './support/partner';
import { BACKEND, PARTNER, ROOM_PHOTO, signUp } from './support/stack';

test.use({ viewport: PHONE });

test('a new partner applies on the web, enters home after approval and signs out', async ({ page, request }) => {
  const session = await signUp(request);
  const companyName = `이사 ${uniqueWord()}`;
  const digits = String(randomInt(1_000_000_000, 10_000_000_000));
  const contactPhone = '010-1234-5678';
  await loginPartner(page, session);
  await expect(button(page, '다음')).toBeDisabled();
  await page.getByRole('checkbox', { name: /^소형 이사/ }).click();
  await button(page, '다음').click();

  const field = (name: string) => page.getByLabel(name, { exact: true });
  await field('업체명').fill(companyName);
  await field('대표자명').fill('김이사');
  await field('사업자등록번호').fill(digits);
  await field('사업장 주소').fill('부산 해운대구 테스트로 1');
  await field('연락처').fill(contactPhone);
  const chooser = page.waitForEvent('filechooser');
  await button(page, '사업자등록증 사진 올리기').click();
  await (await chooser).setFiles(ROOM_PHOTO);
  await expect(button(page, '사업자등록증 사진 바꾸기')).toBeVisible();

  await page.getByRole('checkbox', { name: '부산' }).click();
  await button(page, '보유 트럭, 트럭을 골라 주세요').click();
  await button(page, '1톤 트럭 늘리기').click();
  await button(page, '선택 완료').click();
  await expect(button(page, '신청하기')).toBeDisabled();
  await page.getByRole('checkbox', { name: '월', exact: true }).click();
  await button(page, '신청하기').click();
  await expect(page.getByText('승인되면 알림으로 알려드려요')).toBeVisible();
  await expect(page.getByText(companyName)).toBeVisible();

  const application = await call(request, session, 'GET', '/partner-applications/me');
  expect(application).toMatchObject({
    userId: session.userId, approvalStatus: 'PENDING', companyName, representativeName: '김이사', contactPhone,
    businessRegistrationNumber: digits.replace(/^(\d{3})(\d{2})(\d{5})$/, '$1-$2-$3'),
    businessAddress: '부산 해운대구 테스트로 1', movingScales: ['SMALL'],
    serviceInfo: { regions: ['BUSAN'], oneTonTruckCount: 1, availableDays: ['MONDAY'] },
  });
  const document = await request.get(application.businessRegistrationImageUrl);
  expect((await document.body()).equals(roomPhoto), 'the saved registration document matches the upload').toBe(true);

  const admin = await createAdmin(request);
  await approve(request, admin, { session, profileId: application.id, companyName, contactPhone });
  await button(page, '심사 상태 새로고침').click();
  await expect(page.getByText('이제 고객의 견적 요청을 받을 수 있어요')).toBeVisible();
  await button(page, '시작하기').click();
  await expect(page.getByRole('tab', { name: '홈', selected: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: companyName })).toBeVisible();

  await page.getByRole('tab', { name: '마이' }).click();
  await button(page, '로그아웃').click();
  await expect(button(page, '카카오로 시작하기')).toBeVisible();
  await page.goto(PARTNER);
  await expect(button(page, '카카오로 시작하기')).toBeVisible();
  expect((await request.get(`${BACKEND}/api/v1/users/me`, { headers: auth(session) })).status()).toBe(401);
});
