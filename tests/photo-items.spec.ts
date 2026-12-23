import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { BACKEND, FRONTEND, ROOM_PHOTO, signUp } from './support/stack';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
test.use({ viewport: { width: 390, height: 844 } });

interface PhotoItem {
  furnitureId: number;
  quantity: number;
  label: string;
  evidence: {
    observations: {
      imageId: number;
      detectedLabel: string;
      matchMethod: string;
      measurementStatus: string;
      bboxXyxy: number[];
      confidence: number;
    }[];
  };
}

interface PhotoEstimate {
  aiStatus: string;
  images: { imageId: number; imageUrl: string; furnitureList: PhotoItem[] }[];
}

function findSofa(items: PhotoItem[]) {
  const sofa = items.find(item => item.label === 'SOFA');
  if (!sofa) throw new Error('테스트 사진에서 소파를 찾지 못했습니다.');
  return sofa;
}

test('같은 방을 두 번 올려도 짐과 적재 수량은 한 번만 반영한다', async ({ page, request }) => {
  const session = await signUp(request);
  const headers = { Authorization: `Bearer ${session.accessToken}` };
  const query = new URLSearchParams({ accessToken: session.accessToken, refreshToken: session.refreshToken });
  await page.goto(`${FRONTEND}/oauth2/callback?${query}`);
  await expect(page).toHaveURL(`${FRONTEND}/`);
  await page.goto(`${FRONTEND}/upload`);
  const chooser = page.waitForEvent('filechooser');
  await button(page, '앨범에서 사진 추가').click();
  await (await chooser).setFiles(['room.jpg', 'copy.jpg'].map(name => ({
    name, mimeType: 'image/jpeg', buffer: readFileSync(ROOM_PHOTO),
  })));
  const created = page.waitForResponse(response => response.request().method() === 'POST'
    && response.url() === BACKEND + '/api/v1/estimates');
  await button(page, '다음').click();
  const estimateId = (await (await created).json()).data.estimateId;
  await expect(page).toHaveURL(`${FRONTEND}/result`, { timeout: 90_000 });

  const detail = async (): Promise<PhotoEstimate> => {
    const response = await request.get(`${BACKEND}/api/v1/estimates/${estimateId}`, { headers });
    expect(response.status()).toBe(200);
    return (await response.json()).data;
  };
  const estimate = await detail();
  expect(estimate.aiStatus).toBe('COMPLETED');
  expect(estimate.images).toHaveLength(2);
  expect(estimate.images[0].imageUrl).not.toEqual(estimate.images[1].imageUrl);
  const items = estimate.images.flatMap(img => img.furnitureList);
  expect(items.map(item => item.label).sort()).toEqual(['DINING_TABLE', 'SOFA']);
  for (const item of items) {
    expect(item.quantity).toBe(1);
    const views = item.evidence.observations;
    expect(views.map(view => view.imageId).sort()).toEqual(estimate.images.map(img => img.imageId).sort());
    expect(views.map(view => view.matchMethod).sort()).toEqual(['DUPLICATE', 'ORIGINAL']);
    expect(views.map(view => view.detectedLabel)).toEqual([item.label, item.label]);
    expect(views[0].measurementStatus).toBe('MEASURED');
    expect(views[0].bboxXyxy).toHaveLength(4);
    expect(views[0].confidence).toBe(1);
  }

  const sofa = findSofa(items);
  await expect(page.getByText('200×90×85cm · 사진 2장', { exact: true })).toBeVisible();
  const markers = button(page, '1번 소파');
  await expect(markers).toHaveCount(2);
  await expect(markers.first()).toBeInViewport({ ratio: 1 });
  await button(page, '사진 2').click();
  await expect(markers.nth(1)).toBeInViewport({ ratio: 1 });
  await expect(markers.first()).not.toBeInViewport();
  const sofaRow = button(page, '소파 위치 보기');
  await markers.nth(1).click();
  await expect(sofaRow).toHaveAttribute('aria-pressed', 'true');
  await sofaRow.click();
  await expect(markers.nth(1)).toHaveAttribute('aria-pressed', 'false');
  const patch = page.waitForResponse(r => r.url().endsWith('/furniture') && r.request().method() === 'PATCH');
  await button(page, '소파 수량 늘리기').click();
  const changed = await patch;
  expect(changed.status()).toBe(200);
  expect(changed.request().postDataJSON()).toEqual({ furnitureId: sofa.furnitureId, quantity: 2 });
  await button(page, '사진 1').click();
  await expect(markers.first()).toBeInViewport({ ratio: 1 });
  await expect(button(page, '소파 수량 늘리기').locator('..').getByText('2', { exact: true })).toBeVisible();
  await page.getByRole('tab', { name: '전체 목록' }).click();
  await expect(button(page, '소파 수량 늘리기')).toHaveCount(1);
  await button(page, '다음').click();
  await expect(page.getByText('2종 · 3개', { exact: true })).toBeVisible();
  const preview = button(page, '내 이삿짐 3D 적재 시뮬레이션 열기');
  // 첫 도형은 트럭 자체라서 뺀다.
  await expect(preview.locator('svg g:has(> polygon) ~ g:has(> polygon)')).toHaveCount(3);
  const updated = (await detail()).images.flatMap(img => img.furnitureList);
  expect(updated).toHaveLength(2);
  expect(findSofa(updated)).toMatchObject({
    furnitureId: sofa.furnitureId, quantity: 2, evidence: sofa.evidence,
  });
});

test('치수를 측정하지 못한 소파는 기본 치수로 계산하고 화면에 알린다', async ({ page, request }) => {
  const session = await signUp(request);
  const query = new URLSearchParams({ accessToken: session.accessToken, refreshToken: session.refreshToken });
  await page.goto(`${FRONTEND}/oauth2/callback?${query}`);
  await expect(page).toHaveURL(`${FRONTEND}/`);
  await page.route(/\/api\/v1\/estimates\/\d+$/, async route => {
    if (route.request().method() !== 'GET') return route.continue();
    const response = await route.fetch();
    const json: { data: PhotoEstimate } = await response.json();
    const sofa = findSofa(json.data.images[0].furnitureList);
    const missing = { width: null, depth: null, height: null };
    Object.assign(sofa, missing);
    Object.assign(sofa.evidence.observations[0], missing, { measurementStatus: 'UNMEASURED' });
    await route.fulfill({ response, json });
  });
  await page.goto(`${FRONTEND}/upload`);
  const chooser = page.waitForEvent('filechooser');
  await button(page, '앨범에서 사진 추가').click();
  await (await chooser).setFiles(ROOM_PHOTO);
  await button(page, '다음').click();
  await expect(page).toHaveURL(`${FRONTEND}/result`, { timeout: 90_000 });
  await expect(button(page, '1번 소파')).toBeVisible();
  await expect(page.getByText('기본 치수 · 220×90×85cm', { exact: true })).toBeVisible();
  await button(page, '다음').click();
  await expect(page.getByText(/크기를 확인하지 못해 기본 치수로 계산했어요\.\s*소파 1개/)).toBeVisible();
  await expect(button(page, '저장하고 계속')).toBeEnabled();
  const preview = button(page, '내 이삿짐 3D 적재 시뮬레이션 열기');
  await expect(preview.locator('svg g:has(> polygon) ~ g:has(> polygon)')).toHaveCount(2);
});
