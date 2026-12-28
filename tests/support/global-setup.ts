import { AI, BACKEND, FRONTEND, PARTNER } from './stack';

// Waits until every service can do real work, not merely accept connections.
// The AI server reports "healthy" even when its pipeline failed to load, so its
// readiness is taken from /gpu-status instead.
const checks: Array<[string, () => Promise<boolean>]> = [
  ['backend', async () => (await fetch(`${BACKEND}/api/health`)).ok],
  ['ai pipeline', async () => ((await (await fetch(`${AI}/gpu-status`)).json()).pipelines_initialized ?? 0) > 0],
  ['frontend', async () => (await fetch(FRONTEND)).ok],
  ['partner', async () => (await fetch(PARTNER)).ok],
  ['fake Kakao JWKS', async () => (await fetch('http://localhost:8090/jwks.json')).ok],
];

export default async function globalSetup() {
  const deadline = Date.now() + Number(process.env.E2E_STARTUP_TIMEOUT_MS ?? 240_000);
  for (const [name, ready] of checks) {
    let reason = '';
    while (!(await ready().catch(error => { reason = String(error.cause ?? error); return false; }))) {
      if (Date.now() > deadline) throw new Error(`${name} did not become ready. ${reason}`);
      await new Promise(resolve => setTimeout(resolve, 2000));
    }
  }
}
