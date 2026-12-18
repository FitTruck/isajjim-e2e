import { readFileSync } from 'node:fs';
import { expect, test, type APIRequestContext } from '@playwright/test';
import { BACKEND, ROOM_PHOTO, signUp, type Session } from './support/stack';

// The same requests the app makes, without a browser. When the web test fails,
// this one tells whether the break is in the services or in the UI.

const auth = (session: Session) => ({ Authorization: `Bearer ${session.accessToken}` });

async function uploadRoomPhoto(request: APIRequestContext, session: Session): Promise<string> {
  const signed = await request.post(`${BACKEND}/api/v1/presigned-url`, {
    headers: auth(session), data: { folder: 'ROOM', fileNames: ['room.jpg'] },
  });
  expect(signed.status(), await signed.text()).toBe(200);
  const { presignedUrl, fileUrl } = (await signed.json()).data.urls[0];

  const put = await request.put(presignedUrl, {
    headers: { 'Content-Type': 'image/jpeg' }, data: readFileSync(ROOM_PHOTO),
  });
  expect(put.status(), 'storage accepts the presigned upload').toBe(200);
  return fileUrl;
}

async function analysisOutcome(request: APIRequestContext, session: Session, estimateId: number) {
  let estimate: any;
  await expect.poll(async () => {
    const response = await request.get(`${BACKEND}/api/v1/estimates/${estimateId}`, { headers: auth(session) });
    estimate = (await response.json()).data;
    return estimate?.aiStatus;
  }, { message: 'AI analysis finishes', timeout: 60_000, intervals: [500, 1000] })
    .toMatch(/^(COMPLETED|FAILED)$/);
  return estimate;
}

test('photo upload is analysed by the AI server and stored in millimetres', async ({ request }) => {
  const session = await signUp(request);
  const fileUrl = await uploadRoomPhoto(request, session);

  const created = await request.post(`${BACKEND}/api/v1/estimates`, {
    headers: auth(session), data: { imageUrls: [fileUrl] },
  });
  expect(created.status(), await created.text()).toBe(200);
  const estimateId = (await created.json()).data.estimateId;

  const estimate = await analysisOutcome(request, session, estimateId);
  expect(estimate.aiStatus, 'AI callback was accepted (check ai/backend logs on failure)').toBe('COMPLETED');

  const furniture = estimate.images[0].furnitureList;
  expect(furniture.map((f: any) => f.label).sort()).toEqual(['DINING_TABLE', 'SOFA']);
  const sofa = furniture.find((f: any) => f.label === 'SOFA');
  expect([sofa.width, sofa.depth, sofa.height]).toEqual([2000, 900, 850]);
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
