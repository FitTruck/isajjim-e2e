import { expect, test } from '@playwright/test';
import { analysisOutcome, auth, createEstimate, getEstimate, roomPhoto, unreadablePhoto } from './support/app';
import { BACKEND, signUp } from './support/stack';

// The same requests the app makes, without a browser. When the web test fails,
// this one tells whether the break is in the services or in the UI.

test('photo upload is analysed by the AI server and stored in millimetres', async ({ request }) => {
  const session = await signUp(request);
  const estimateId = await createEstimate(request, session, [roomPhoto]);

  const estimate = await analysisOutcome(request, session, estimateId);
  expect(estimate.aiStatus, 'AI callback was accepted (check ai/backend logs on failure)').toBe('COMPLETED');

  const furniture = estimate.images[0].furnitureList;
  expect(furniture.map((f: any) => f.label).sort()).toEqual(['DINING_TABLE', 'SOFA']);
  const sofa = furniture.find((f: any) => f.label === 'SOFA');
  expect([sofa.width, sofa.depth, sofa.height]).toEqual([2000, 900, 850]);
});

test('analysis fails only when no photo could be read', async ({ request }) => {
  const session = await signUp(request);

  const none = await createEstimate(request, session, [unreadablePhoto]);
  expect((await analysisOutcome(request, session, none)).aiStatus).toBe('FAILED');

  const one = await createEstimate(request, session, [unreadablePhoto, roomPhoto]);
  const estimate = await analysisOutcome(request, session, one);
  expect(estimate.aiStatus).toBe('COMPLETED');
  const counts = estimate.images
    .sort((a: any, b: any) => a.imageId - b.imageId)
    .map((image: any) => image.furnitureList.length);
  expect(counts, 'furniture stays with the photo it was found in').toEqual([0, 2]);
});

test('callback without the shared token is rejected', async ({ request }) => {
  const attempts: Record<string, string>[] = [{}, { 'X-Internal-Token': 'wrong-token-wrong-token-wrong-token' }];
  for (const headers of attempts) {
    const response = await request.post(`${BACKEND}/api/v1/estimates/1/callback`, {
      headers, data: { error: 'forged' },
    });
    expect(response.status()).toBe(401);
  }
});

test('an estimate is visible and editable only to its owner', async ({ request }) => {
  const [owner, other] = [await signUp(request), await signUp(request)];
  const estimateId = await createEstimate(request, owner, [roomPhoto]);
  const before = await analysisOutcome(request, owner, estimateId);

  const url = `${BACKEND}/api/v1/estimates/${estimateId}`;
  const items = { items: [{ category: 'TRUCK', type: 'TRUCK_5_TON', quantity: 9 }] };
  const quantity = { furnitureId: before.images[0].furnitureList[0].furnitureId, quantity: 9 };
  for (const [headers, status] of [[auth(other), 403], [{}, 401]] as const) {
    expect((await request.get(url, { headers })).status()).toBe(status);
    expect((await request.patch(`${url}/items`, { headers, data: items })).status()).toBe(status);
    expect((await request.patch(`${url}/furniture`, { headers, data: quantity })).status()).toBe(status);
  }

  const after = await getEstimate(request, owner, estimateId);
  expect(after.items).toEqual(before.items);
  expect(after.images[0].furnitureList).toEqual(before.images[0].furnitureList);
});
