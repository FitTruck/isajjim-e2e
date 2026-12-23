// Generates throwaway secrets, keys and env files for the E2E stack in .e2e/.
// Nothing here is a real credential: every value exists only for this stack.
// Existing files are kept so a running stack and its cached JWKS stay valid;
// pass --force to start over.

import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, '.e2e');

if (process.argv.includes('--force')) rmSync(out, { recursive: true, force: true });
if (existsSync(join(out, 'stack.json'))) {
  console.log('.e2e/ exists; keeping it (use --force to regenerate).');
  process.exit(0);
}
mkdirSync(join(out, 'public'), { recursive: true });

const secret = (bytes = 32) => randomBytes(bytes).toString('base64url');
const env = values => Object.entries(values).map(([k, v]) => `${k}=${v}`).join('\n') + '\n';
const write = (name, content, mode = 0o600) => writeFileSync(join(out, name), content, { mode });

// Kakao OIDC: the backend verifies app-login ID tokens against this JWKS.
const kid = 'isajjim-e2e';
const kakao = generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...kakao.publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' };
writeFileSync(join(out, 'public', 'jwks.json'), JSON.stringify({ keys: [jwk] }));
write('kakao-private.pem', kakao.privateKey.export({ type: 'pkcs8', format: 'pem' }));

// Firebase Admin parses a service account at startup; it is never used to call Google here.
const firebase = generateKeyPairSync('rsa', { modulusLength: 2048 });
write('firebaseKey.json', JSON.stringify({
  type: 'service_account',
  project_id: 'isajjim-e2e',
  private_key_id: 'e2e',
  private_key: firebase.privateKey.export({ type: 'pkcs8', format: 'pem' }),
  client_email: 'e2e@isajjim-e2e.iam.gserviceaccount.com',
  client_id: '1',
  token_uri: 'https://oauth2.googleapis.com/token',
}), 0o644); // read by the backend's unprivileged container user

const stack = {
  authToken: secret(36),
  kakaoClientId: 'isajjim-e2e-kakao',
  kakaoIssuer: 'https://kauth.kakao.com',
  kid,
  bucket: 'isajjim-e2e',
  storageUser: 'e2e-storage',
  storagePassword: secret(24),
  dbPassword: secret(24),
};

write('mysql.env', env({ MYSQL_DATABASE: 'isajjim', MYSQL_ROOT_PASSWORD: stack.dbPassword }));
write('s3.json', JSON.stringify({
  identities: [
    { name: 'backend', credentials: [{ accessKey: stack.storageUser, secretKey: stack.storagePassword }], actions: ['Admin'] },
    { name: 'anonymous', actions: [`Read:${stack.bucket}`] },
  ],
}), 0o644); // read by the storage container

write('backend.env', env({
  SPRING_PROFILES_ACTIVE: 'local',
  LOCAL_DB_URL: 'jdbc:mysql://mysql:3306/isajjim?allowPublicKeyRetrieval=true&useSSL=false',
  LOCAL_DB_USERNAME: 'root',
  LOCAL_DB_PASSWORD: stack.dbPassword,
  LOCAL_REDIS_HOST: 'redis',
  LOCAL_REDIS_PORT: 6379,
  AI_MODE: 'gemini', // backends without this setting use the AI server below
  AI_USE_SERVER: 'true',
  AI_BASE_URL: 'http://localhost:8000',
  AUTH_TOKEN: stack.authToken,
  JWT_SECRET: secret(48),
  JWT_ACCESS_TOKEN_EXPIRATION_TIME: 900000,
  JWT_REFRESH_TOKEN_EXPIRATION_TIME: 604800000,
  JWT_REFRESH_TOKEN_REISSUE_LIMIT_DAYS: 2,
  APP_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
  AWS_ACCESS_KEY: stack.storageUser,
  AWS_SECRET_KEY: stack.storagePassword,
  AWS_REGION: 'ap-northeast-2',
  AWS_S3_BUCKET: stack.bucket,
  INFRA_AWS_S3_ENDPOINT: 'http://localhost:9000',
  INFRA_FIREBASE_KEYPATH: 'file:/e2e/firebaseKey.json',
  GOOGLE_GEMINI_BASE_URL: 'http://localhost:80', // the fake in fixtures/gemini.js
  GEMINI_MODEL: 'gemini-e2e',
  GOOGLE_API_KEY: 'e2e-unused',
  TOSS_CLIENT_KEY: 'e2e-unused',
  TOSS_SECRET_KEY: 'e2e-unused',
  TOSS_SUCCESS_URL: 'http://localhost:8081/partner/credits/charge/success',
  TOSS_FAIL_URL: 'http://localhost:8081/partner/credits/charge/fail',
  KAKAO_CLIENT_ID: stack.kakaoClientId,
  KAKAO_CLIENT_SECRET: 'e2e-unused',
  KAKAO_ADMIN_KEY: '', // without a key, account withdrawal does not call the real Kakao API
  GOOGLE_CLIENT_ID: 'e2e-unused',
  GOOGLE_CLIENT_SECRET: 'e2e-unused',
  NAVER_CLIENT_ID: 'e2e-unused',
  NAVER_CLIENT_SECRET: 'e2e-unused',
  OAUTH2_CLIENT_PROVIDER_KAKAO_JWKSURI: 'http://localhost:80/jwks.json',
  OAUTH2_CLIENT_PROVIDER_KAKAO_ISSUER: stack.kakaoIssuer,
}));

write('ai.env', env({
  PIPELINE_MODE: 'fake',
  DEVICES: 'cpu',
  REQUIRE_BOXER_CHECKPOINT: 'false',
  AUTH_TOKEN: stack.authToken,
  CALLBACK_URL_TEMPLATE: 'http://localhost:8080/api/v1/estimates/{estimateId}/callback',
}));

write('stack.json', JSON.stringify(stack, null, 2));
console.log('Wrote .e2e/ (throwaway secrets for the E2E stack).');
