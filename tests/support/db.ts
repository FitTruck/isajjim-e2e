import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { stack, type Session } from './stack';

const root = join(__dirname, '..', '..');

function updateOne(statement: string) {
  // Use this checkout's password and send it over stdin, outside the command line.
  const client = 'read -r MYSQL_PWD && export MYSQL_PWD && exec mysql -uroot --skip-column-names --batch isajjim';
  const changed = execFileSync('docker', ['compose', 'exec', '-T', 'mysql', 'sh', '-c', client], {
    cwd: root, input: `${stack.dbPassword}\n${statement}; SELECT ROW_COUNT();`, encoding: 'utf8', timeout: 30_000,
  }).trim();
  if (changed !== '1') throw new Error(`Expected 1 changed row, got ${changed}. Check COMPOSE_PROJECT_NAME.`);
}

// Numeric IDs can coincide in two stacks. Only update the account created by this test.
function account({ userId, subject }: Session) {
  if (!Number.isSafeInteger(userId) || !/^e2e-[0-9a-f-]{36}$/.test(subject)) throw new Error('Invalid test user');
  return `user_id = ${userId} AND social_provider = 'KAKAO' AND social_id = '${subject}'`;
}

export const makeAdmin = (session: Session) =>
  updateOne(`UPDATE users SET role = 'ADMIN' WHERE ${account(session)}`);

/** MySQL runs in UTC and the backend in Korean time, so this date is never in the backend's future. */
export function bringMovingDayForward(quoteRequestId: number, customer: Session) {
  if (!Number.isSafeInteger(quoteRequestId)) throw new Error('Invalid quote request ID');
  updateOne(`UPDATE quote_request SET moving_date = CURRENT_DATE
    WHERE quote_request_id = ${quoteRequestId} AND status = 'RESERVED'
    AND customer_id = (SELECT user_id FROM users WHERE ${account(customer)})`);
}
