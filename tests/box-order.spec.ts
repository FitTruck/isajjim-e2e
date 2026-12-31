import { expect, test, type Page } from '@playwright/test';
import { AI, BACKEND, FRONTEND, ROOM_PHOTO, signUp } from './support/stack';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
test.use({ viewport: { width: 390, height: 844 } });

async function fillMoveDetails(page: Page) {
  // 외부 주소 검색만 고정한다. 선택한 주소는 실제 앱의 양식과 검증을 거친다.
  await page.route('**/postcode/prod/postcode.v2.js', route => route.fulfill({
    contentType: 'application/javascript',
    body: `window.kakao = { Postcode: function (options) {
      this.embed = (_, {q}) => options.oncomplete({address: q, userSelectedType: 'R'});
    }};`,
  }));
  for (const address of ['서울 테스트로 1', '서울 테스트로 2']) {
    await page.getByPlaceholder('도로명, 건물명 지번으로 검색').fill(address);
    await button(page, '검색').click();
    await page.getByPlaceholder('건물명, 동/호수 등 상세주소').fill('101호');
    await page.getByPlaceholder('층수 입력').fill('1');
    for (const label of ['아파트', '10평 미만', '원룸', '가능', '필요 없어요', '건물 앞 가능', '다음']) {
      await button(page, label).click();
    }
  }
  const day = new Date();
  day.setDate(day.getDate() + 7);
  await page.getByRole('button', { name: new RegExp(`^${day.getMonth() + 1}월 ${day.getDate()}일`) }).first().click();
  await button(page, '오전 10시').click();
  await button(page, '다음').click();
}

for (const { type, clothes, manual, dan, post, estimated, fixTable } of [
  { type: 'DAN_PLASTIC_BOX_5', clothes: true, manual: 0, dan: 1, post: 2 },
  { type: 'BOX_5', clothes: true, manual: 0, dan: 1, post: 2 },
  { type: 'DAN_PLASTIC_BOX_5', clothes: false, manual: 2, dan: 2, post: 2, fixTable: true },
  { type: 'BOX_5', clothes: true, manual: 1, dan: 2, post: 3 },
  { type: 'BOX_5', clothes: true, manual: 0, dan: 1, post: 2, estimated: true },
]) {
  const name = type === 'BOX_5' ? '우체국 5호' : '단프라 5호';
  const quantity = type === 'BOX_5' ? post : dan;
  test(`${estimated ? '의류 포장량으로 계산한 ' : ''}${name} ${quantity}개 접수 후 박스와 트럭을 서버에서 다시 조회한다`, async ({ page, request }) => {
    const session = await signUp(request);
    const query = new URLSearchParams({ accessToken: session.accessToken, refreshToken: session.refreshToken });
    await page.goto(`${FRONTEND}/oauth2/callback?${query}`);
    await expect(page).toHaveURL(`${FRONTEND}/`);
    if (clothes) {
      // 로컬 AI는 소파와 식탁만 반환한다. 조회에 두 묶음의 고정 치수 또는 모델 출력을 추가한다.
      await page.route(/\/api\/v1\/estimates\/\d+$/, async route => {
        if (route.request().method() !== 'GET') return route.continue();
        const response = await route.fetch();
        const json = await response.json();
        const image = json.data.images[0];
        image.furnitureList.push(...['clothes-a', 'clothes-b'].map(furnitureId => estimated ? {
          furnitureId, label: 'CLOTHING', type: null, quantity: 1,
          evidence: { objectId: furnitureId, observations: [{
            imageId: image.imageId, measurementStatus: 'ESTIMATED', matchMethod: 'ORIGINAL',
            clothing: { model: 'dan5-v1-post-v1', dan5: 0.47, post5: 0.52736 },
          }] },
        } : ({
          furnitureId, label: '옷', type: 'clothes', quantity: 1,
          width: 270, depth: 390, height: 272, packing: { group: 'clothes', weightG: 1800 },
        })));
        await route.fulfill({ response, json });
      });
    }
    await page.goto(`${FRONTEND}/upload`);
    const chooser = page.waitForEvent('filechooser');
    await button(page, '앨범에서 사진 추가').click();
    await (await chooser).setFiles(ROOM_PHOTO);
    await button(page, '다음').click();
    await expect(page).toHaveURL(`${FRONTEND}/result`, { timeout: 90_000 });
    // 두 규격을 비교하는 사례에서는 기본 식탁을 빼고 소파 한 개와 옷 두 묶음만 남긴다.
    if (!manual) await button(page, '식탁 수량 줄이기').click();
    if (manual) await button(page, '추가').click();
    if (manual === 2) await button(page, '박스 수량 늘리기').click();
    await button(page, '다음').click();

    const calls: string[] = [];
    page.on('request', req => {
      if (req.url().startsWith(AI + '/') || req.url().startsWith(BACKEND + '/api/v1/estimates')) {
        calls.push(req.method() + ' ' + new URL(req.url()).pathname);
      }
    });
    const original = page.getByText(`단프라 5호 박스 ${dan}개`, { exact: true }).filter({ visible: true });
    // 결과 화면의 이삿짐 목록은 소파 한 개와 옷 두 묶음을 센다.
    // 종류별 합계가 전체 합계와 같을 수 있어 제목 줄에서만 찾는다.
    const belongings = page.getByText('이삿짐 목록', { exact: true }).filter({ visible: true })
      .locator('..').getByText('2종 · 3개', { exact: true });
    // 확인 화면은 필요한 트럭과 박스만 짧게 보여 준다.
    const confirmed = (text: string) => page.getByText(text, { exact: true }).filter({ visible: true });
    const preview = button(page, '내 이삿짐 3D 적재 시뮬레이션 열기').filter({ visible: true });
    // 첫 도형은 트럭 자체이고, 그 뒤의 도형은 각각 배치된 짐 한 개다.
    const solids = preview.locator('svg g:has(> polygon) ~ g:has(> polygon)');
    const furnitureCount = manual ? 2 : 1;
    const expectedTruck = fixTable ? 'TRUCK_2_5_TON' : 'TRUCK_1_TON';
    const truckLabel = fixTable ? '2.5톤 트럭 1대' : '1톤 트럭 1대';
    await expect(original).toBeVisible();
    await expect(page.getByText('1톤 트럭 1대가')).toBeVisible();
    if (manual) {
      await expect(page.getByText(/식탁 1개 · 상판의 .* 모서리로 세우기 \(자동\)/)).toBeVisible();
      await button(page, '운반 방법 변경').click();
      const auto = page.getByRole('radio', { name: '식탁 적재 방향 자동 선택' });
      await expect(auto).toBeChecked();
      await page.getByRole('radio', { name: '식탁 기본 방향으로 고정' }).click();
      await expect(page.getByText('2.5톤 트럭 1대가')).toBeVisible();
      if (!fixTable) await auto.click();
      await button(page, '운반 방법 변경').click();
      await expect(page.getByText(truckLabel + '가')).toBeVisible();
    }
    if (estimated) await expect(page.getByText(/옷은 약 0.94박스.*무게/)).toBeVisible();
    await expect(solids).toHaveCount(dan + furnitureCount);
    if (!manual) await expect(belongings).toBeVisible();
    await button(page, '박스 규격 변경').click();
    await expect(button(page, '박스 규격 변경')).toHaveAttribute('aria-expanded', 'true');
    await expect(page.getByRole('radio', { name: '단프라 5호' })).toBeChecked();
    await page.getByRole('radio', { name: '우체국 5호' }).click();
    await expect(page.getByRole('radio', { name: '우체국 5호' })).toBeChecked();
    await expect(page.getByRole('radio', { name: '단프라 5호' })).not.toBeChecked();
    await expect(page.getByText(`우체국 5호 박스 ${post}개`, { exact: true })).toBeVisible();
    await expect(solids).toHaveCount(post + furnitureCount);
    if (!manual) await expect(belongings).toBeVisible();
    await page.getByRole('radio', { name: '단프라 5호' }).click();
    await expect(original).toBeVisible();
    await button(page, '박스 규격 변경').click();
    await button(page, '저장하고 계속').click();
    await fillMoveDetails(page);
    await expect(page.getByRole('heading', { name: '이사 정보 확인' })).toBeVisible();
    await expect(confirmed(`단프라 5호 ${dan}개`)).toBeVisible();
    await expect(confirmed(truckLabel)).toBeVisible();
    await button(page, '이삿짐 정보 수정').click();
    await expect(page.getByRole('heading', { name: '분석 결과' })).toBeVisible();
    await expect(original).toBeVisible();
    if (type === 'BOX_5') {
      await button(page, '박스 규격 변경').click();
      await page.getByRole('radio', { name }).click();
    }
    const summary = page.getByText(`${name} 박스 ${quantity}개`, { exact: true }).filter({ visible: true });
    await expect(summary).toBeVisible();
    if (estimated) await expect(page.getByText(/옷은 약 1.05박스.*무게/).filter({ visible: true })).toBeVisible();
    await button(page, '저장하고 계속').click();
    await expect(page.getByRole('heading', { name: '이사 정보 확인' })).toBeVisible();
    await expect(confirmed(`${name} ${quantity}개`)).toBeVisible();
    await expect(confirmed(truckLabel)).toBeVisible();
    await expect(solids).toHaveCount(quantity + furnitureCount);
    expect(calls).toEqual([]);

    const submitted = page.waitForResponse(r => r.url().startsWith(BACKEND + '/api/v1/estimates/')
      && r.url().endsWith('/items') && r.request().method() === 'PATCH');
    await button(page, '견적 요청하기').click();
    const response = await submitted;
    expect(response.status()).toBe(200);
    const expected = [
      { category: 'TRUCK', type: expectedTruck, quantity: 1 },
      { category: 'BOX', type, quantity },
    ];
    expect(response.request().postDataJSON()).toEqual({ items: expected });
    const detail = await request.get(response.url().replace(/\/items$/, ''), {
      headers: { Authorization: `Bearer ${session.accessToken}` },
    });
    expect(detail.status()).toBe(200);
    const stored = (await detail.json()).data.items;
    expect(stored).toHaveLength(expected.length);
    expect(stored).toEqual(expect.arrayContaining(
      expected.map(({ category, type, quantity }) => ({ category, itemType: type, quantity })),
    ));
  });
}

test('커튼 접기와 책상 분해는 적재 치수만 바꾸고 실제 수량과 주문을 보존한다', async ({ page, request }) => {
  const session = await signUp(request);
  const query = new URLSearchParams({ accessToken: session.accessToken, refreshToken: session.refreshToken });
  await page.goto(`${FRONTEND}/oauth2/callback?${query}`);
  await expect(page).toHaveURL(`${FRONTEND}/`);
  // 조회에서만 고정 입력으로 바꾼다. 적재 계산, 접수와 DB 재조회는 실제 경로를 거친다.
  await page.route(/\/api\/v1\/estimates\/\d+$/, async route => {
    if (route.request().method() !== 'GET') return route.continue();
    const response = await route.fetch();
    const json = await response.json();
    const image = json.data.images[0];
    image.furnitureList = [
      { furnitureId: 'fabric', label: 'CURTAIN', quantity: 1, width: 800, depth: 120, height: 2147.9 },
      { furnitureId: 'desk_01', label: 'DESK', quantity: 2, width: 1200, depth: 600, height: 730 },
      { furnitureId: 'clothes', label: 'CLOTHING', quantity: 1, evidence: { observations: [{
        imageId: image.imageId, measurementStatus: 'ESTIMATED',
        clothing: { model: 'fixture', dan5: 0.94, post5: 1.05472 },
      }] } },
    ];
    await route.fulfill({ response, json });
  });
  await page.goto(`${FRONTEND}/upload`);
  const chooser = page.waitForEvent('filechooser');
  await button(page, '앨범에서 사진 추가').click();
  await (await chooser).setFiles(ROOM_PHOTO);
  await button(page, '다음').click();
  await expect(page).toHaveURL(`${FRONTEND}/result`, { timeout: 90_000 });
  await button(page, '다음').click();

  const calls: string[] = [];
  page.on('request', req => {
    if (req.url().startsWith(AI + '/') || req.url().startsWith(BACKEND + '/api/v1/estimates')) {
      calls.push(req.method() + ' ' + new URL(req.url()).pathname);
    }
  });
  const preview = button(page, '내 이삿짐 3D 적재 시뮬레이션 열기').filter({ visible: true });
  const solids = preview.locator('svg g:has(> polygon) ~ g:has(> polygon)');
  const radio = (name: string) => page.getByRole('radio', { name, exact: true });
  const desk = radio('책상 이케아 락캅텐/아딜스 120×60 분해');
  const folded = page.getByText('커튼 1개 · 접어서 약 80 × 53.7 × 48cm').filter({ visible: true });
  const parts = page.getByText(/책상 2개 · .*상판 2개 · 다리 8개/).filter({ visible: true });
  const expectConfirmed = async () => {
    for (const text of ['1톤 트럭 1대', '우체국 5호 2개']) {
      await expect(page.getByText(text, { exact: true }).filter({ visible: true })).toBeVisible();
    }
    await expect(solids).toHaveCount(13);
  };
  await expect(folded).toBeVisible();
  await expect(page.getByText(/1톤 트럭 1대가/)).toBeVisible();
  await expect(solids).toHaveCount(4);
  await button(page, '운반 방법 변경').click();
  await expect(radio('커튼 접어서 싣기')).toBeChecked();
  await expect(radio('책상 적재 방향 자동 선택')).toBeChecked();
  await radio('커튼 그대로 싣기').click();
  await expect(page.getByText(/5톤 트럭 1대가/)).toBeVisible();
  await expect(page.getByText(/커튼의 높이 214.8cm/)).toBeVisible();
  await radio('커튼 접어서 싣기').click();
  await desk.click();
  await expect(desk).toBeChecked();
  await expect(page.getByText(/1톤 트럭 1대가/)).toBeVisible();
  await expect(solids).toHaveCount(12);
  await expect(page.getByText('3종 · 4개')).toBeVisible();

  await button(page, '박스 규격 변경').click();
  await radio('우체국 5호').click();
  await expect(solids).toHaveCount(13);
  await expect(desk).toBeChecked();
  await button(page, '운반 방법 변경').click();
  await expect(parts).toBeVisible();
  await button(page, '저장하고 계속').click();
  await fillMoveDetails(page);
  await expect(page.getByRole('heading', { name: '이사 정보 확인' })).toBeVisible();
  await expectConfirmed();

  // 접기와 분해 내용은 확인 화면에 나오지 않으므로, 돌아간 결과 화면에서 그대로인지 본다.
  await button(page, '이삿짐 정보 수정').click();
  await expect(folded).toBeVisible();
  await expect(parts).toBeVisible();
  await button(page, '운반 방법 변경').click();
  await expect(desk).toBeChecked();
  await radio('책상 기본 방향으로 고정').click();
  await expect(solids).toHaveCount(5);
  await desk.click();
  await expect(solids).toHaveCount(13);
  await button(page, '운반 방법 변경').click();
  await expect(parts).toBeVisible();
  await button(page, '저장하고 계속').click();
  await expect(page.getByRole('heading', { name: '이사 정보 확인' })).toBeVisible();
  await expectConfirmed();
  expect(calls).toEqual([]);

  const submitted = page.waitForResponse(r => r.url().endsWith('/items') && r.request().method() === 'PATCH');
  await button(page, '견적 요청하기').click();
  const response = await submitted;
  expect(response.status()).toBe(200);
  const detail = await request.get(response.url().replace(/\/items$/, ''), {
    headers: { Authorization: `Bearer ${session.accessToken}` },
  });
  expect(detail.status()).toBe(200);
  expect((await detail.json()).data.items).toEqual(expect.arrayContaining([
    { category: 'TRUCK', itemType: 'TRUCK_1_TON', quantity: 1 },
    { category: 'BOX', itemType: 'BOX_5', quantity: 2 },
  ]));
});
