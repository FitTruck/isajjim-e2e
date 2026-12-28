import { randomInt } from 'node:crypto';
import { expect, type APIRequestContext } from '@playwright/test';
import { analysisOutcome, auth, createEstimate, roomPhoto, uploadPhotos } from './app';
import { makeAdmin } from './db';
import { BACKEND, signUp, type Session } from './stack';

export interface Partner {
  session: Session;
  profileId: number;
  companyName: string;
  contactPhone: string;
}

const digits = (length: number) => Array.from({ length }, () => randomInt(10)).join('');
/** Letters only, as the backend hides long runs of digits in names as contact details. */
export const uniqueWord = () => Array.from({ length: 10 }, () => String.fromCharCode(97 + randomInt(26))).join('');

/**
 * Partners based in the district the customer leaves are recommended before other partners.
 * A district of its own keeps partners left by earlier tests from taking the 10 places.
 */
export const newDistrict = () => `${uniqueWord()}구`;

export async function api(
  request: APIRequestContext, session: Session | null, method: string, path: string, data?: object,
): Promise<{ status: number; body: any }> {
  const response = await request.fetch(`${BACKEND}/api/v1${path}`, {
    method, headers: session ? auth(session) : {}, data,
  });
  return { status: response.status(), body: await response.json() };
}

/** For calls that must succeed. Returns the data of the response. */
export async function call(
  request: APIRequestContext, session: Session, method: string, path: string, data?: object,
): Promise<any> {
  const { status, body } = await api(request, session, method, path, data);
  expect(status, `${method} ${path}: ${JSON.stringify(body)}`).toBe(200);
  return body.data;
}

export async function createAdmin(request: APIRequestContext): Promise<Session> {
  const session = await signUp(request);
  makeAdmin(session);
  return session;
}

/** Applies as a small-move company with one 1-ton truck that works every day. */
export async function applyAsPartner(
  request: APIRequestContext, district: string, regions = ['SEOUL', 'GYEONGGI'],
): Promise<Partner> {
  const session = await signUp(request);
  const companyName = `이사 ${uniqueWord()}`;
  const contactPhone = `02-${digits(4)}-${digits(4)}`;
  const [businessRegistrationImageUrl] =
    await uploadPhotos(request, session, [roomPhoto], 'BUSINESS_REGISTRATION');
  const { id } = await call(request, session, 'POST', '/partner-applications', {
    companyName, representativeName: '김이사', contactPhone, businessRegistrationImageUrl,
    businessRegistrationNumber: `${digits(3)}-${digits(2)}-${digits(5)}`,
    businessAddress: `서울 ${district} 업체로 1`,
    introduction: `문의 ${contactPhone}`,
    movingScales: ['SMALL'],
    serviceInfo: {
      regions, oneTonTruckCount: 1, twoPointFiveTonTruckCount: 0, fiveTonTruckCount: 0,
      availableDays: ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY', 'SUNDAY'],
    },
  });
  return { session, profileId: id, companyName, contactPhone };
}

export const approve = (request: APIRequestContext, admin: Session, { profileId }: Partner) =>
  call(request, admin, 'PATCH', `/admin/partner-applications/${profileId}`, { approvalStatus: 'APPROVED' });

export async function approvedPartner(
  request: APIRequestContext, admin: Session, district: string, regions?: string[],
): Promise<Partner> {
  const partner = await applyAsPartner(request, district, regions);
  await approve(request, admin, partner);
  return partner;
}

const HOME = {
  buildingType: 'APARTMENT', roomSize: 'UNDER_10', roomType: 'STUDIO', floor: 'FL_3',
  elevator: true, ladderTruck: 'NOT_REQUIRED', parking: true, duplex: false, groundStair: false,
};

export const addresses = (district: string) => ({
  startLocation: { address: `서울 ${district} 출발로 7391-52`, detailAddress: '가람아파트 1204호', ...HOME },
  endLocation: { address: '경기 성남시 도착로 2846-17', detailAddress: '나래빌라 903호', ...HOME },
});

/** Request a 1-ton move. Two customers can ask for the same day, even across midnight. */
export async function requestQuotes(
  request: APIRequestContext, customer: Session, district: string,
  date = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10),
): Promise<{ quoteRequestId: number; estimateId: number; movingDate: string }> {
  const estimateId = await createEstimate(request, customer, [roomPhoto]);
  expect((await analysisOutcome(request, customer, estimateId)).aiStatus).toBe('COMPLETED');
  await call(request, customer, 'PATCH', `/estimates/${estimateId}`, { date, ...addresses(district) });
  await call(request, customer, 'PATCH', `/estimates/${estimateId}/items`, {
    items: [{ category: 'TRUCK', type: 'TRUCK_1_TON', quantity: 1 }],
  });
  return call(request, customer, 'POST', `/estimates/${estimateId}/quote-requests`);
}

export const sendQuote = (request: APIRequestContext, { session }: Partner, quoteRequestId: number, price: number) =>
  call(request, session, 'PUT', `/partner/quote-requests/${quoteRequestId}/quote`, { price, message: '포장 포함' });

/** Selects the partner's quote at the price the customer was shown. */
export async function selectQuote(
  request: APIRequestContext, customer: Session, quoteRequestId: number, { session }: Partner,
): Promise<any> {
  const { quotes } = await call(request, customer, 'GET', `/quote-requests/${quoteRequestId}`);
  const { quoteId, price } = quotes.find((quote: any) => quote.partnerId === session.userId);
  return call(request, customer, 'POST', `/quote-requests/${quoteRequestId}/select`, { quoteId, price });
}
