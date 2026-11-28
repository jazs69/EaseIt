/**
 * Staff sign-in, second step: the emailed verification code (AU-02).
 *
 * ===========================================================================
 * Acceptance:
 *   - a correct password sends exactly one code and sets no cookie;
 *   - the right code gives a working session cookie, once; a replay is refused;
 *   - a wrong code reports the attempts left; five wrong codes burn the
 *     challenge, and the right code after that is refused;
 *   - a new sign-in retires the previous code;
 *   - an expired code is refused without spending an attempt, and a resend
 *     (after its cooldown) rescues the challenge with a new code;
 *   - PARALLEL GUESSES: however many arrive at once, at most five codes are
 *     ever compared against one challenge. The challenge row is held in a
 *     test transaction until every request is parked behind it (seen in
 *     pg_stat_activity), so all of them have passed the "attempts left?" read
 *     together. Step 5 pins the interleaving the old code got wrong (the
 *     budget spent while a right code waits, which it then accepted); steps
 *     6 and 7 send real bursts and assert only what holds in every order,
 *     because Postgres does not promise which parked request goes first.
 *
 * Codes are read from the API's capture mailer (MAIL_CAPTURE_DIR, a test-only
 * transport refused in production): only a hash is stored, so the email is
 * the one place a code exists. Nothing is sent.
 *
 * The API must run with MAIL_CAPTURE_DIR set to the same directory, and
 * fresh: sign-in and verification are rate limited per caller, in memory,
 * and this suite uses 25 of the 30 verifications one address gets in ten
 * minutes.
 * ===========================================================================
 */

import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';

import { createHarness, requireEnvironment, runSuite } from '../support/room-fixture.mjs';

const SUITE = 'two-factor sign-in';
const { API } = requireEnvironment(SUITE);

const MAIL_DIR = process.env.MAIL_CAPTURE_DIR;
if (!MAIL_DIR) {
  console.error('MAIL_CAPTURE_DIR is required: the API under test must capture mail to the same directory.');
  process.exit(1);
}

// bcryptjs is the API's dependency, not the root's; load the same copy.
const { hash } = createRequire(new URL('../../apps/api/package.json', import.meta.url))('bcryptjs');

const databaseModule = await import('../../packages/database/dist/index.js');
const { createPrismaClient } = databaseModule.default ?? databaseModule;
const prisma = createPrismaClient();

const h = createHarness({ suiteName: SUITE, prefix: 'ZZ2FA', slugPrefix: 'zz-2fa-', emailDomain: '2fa.invalid', prisma });

const PASSWORD = 'Correct-Horse-42';
const MAX_ATTEMPTS = 5;
const show = (res) => `HTTP ${String(res.status)} ${res.payload?.code ?? ''} ${JSON.stringify(res.payload?.details ?? '')}`;

/** Every captured message to `to`, oldest first. */
function mailTo(to) {
  let files = [];
  try {
    files = readdirSync(MAIL_DIR).filter((f) => f.endsWith('.json')).sort();
  } catch {
    return [];
  }
  return files.map((f) => JSON.parse(readFileSync(join(MAIL_DIR, f), 'utf8'))).filter((m) => m.to === to);
}
const codeIn = (message) => /^(\d{5}) /.exec(message?.subject ?? '')?.[1] ?? null;
const latestCode = (to) => codeIn(mailTo(to).at(-1));
/** A five-digit code that is not `code`. */
const wrongCode = (code, n = 1) => String((Number(code) + n) % 100000).padStart(5, '0');

/** POST with the raw response kept, for its Set-Cookie header. */
async function post(path, body) {
  const response = await fetch(`${API}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  let payload = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }
  return { status: response.status, payload, setCookie: response.headers.get('set-cookie') };
}
const login = (email) => post('/auth/login', { email, password: PASSWORD });
const verify = (challengeId, code) => post('/auth/verify-otp', { challengeId, code });
const resend = (challengeId) => post('/auth/resend-otp', { challengeId });
const challengeRow = (id) =>
  prisma.twoFactorChallenge.findUnique({
    where: { id },
    select: { attempts: true, resendCount: true, consumedAt: true, revokedAt: true },
  });

/** Backends parked on a lock in this database. */
async function lockWaiters() {
  const rows = await prisma.$queryRaw`
    SELECT count(*)::int AS waiting
    FROM pg_stat_activity
    WHERE datname = current_database()
      AND state = 'active'
      AND wait_event_type = 'Lock'`;
  return Number(rows[0].waiting);
}
async function waitForWaiters(n) {
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    if ((await lockWaiters()) >= n) return true;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  return false;
}

/**
 * Hold the challenge row in a test transaction, send `codes` at once, wait
 * until every one of them is parked behind the row (so all have already read
 * the challenge, attempts and all), apply `mutate` inside the holding
 * transaction, then release. Postgres does not promise which waiter goes
 * first, so callers assert only what must hold in every order.
 */
async function sendBehindHeldRow(challengeId, codes, mutate = async () => {}) {
  let release = () => {};
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  let holding = false;
  const holder = prisma.$transaction(
    async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM two_factor_challenge WHERE "id" = ${challengeId}::uuid FOR UPDATE`;
      holding = true;
      await gate;
      await mutate(tx);
    },
    { timeout: 40_000, maxWait: 10_000 },
  );
  try {
    while (!holding) await new Promise((resolve) => setTimeout(resolve, 10));
    const calls = codes.map((code) => verify(challengeId, code));
    const parked = await waitForWaiters(codes.length);
    release();
    await holder;
    return { parked, responses: await Promise.all(calls) };
  } finally {
    release();
    await holder.catch(() => {});
  }
}

/** Requests that got to compare a code: a wrong one answers INVALID, or EXCEEDED on the last attempt. */
const compared = (responses) =>
  responses.filter((x) => x.payload?.code === 'OTP_INVALID' || x.payload?.code === 'OTP_ATTEMPTS_EXCEEDED').length;

async function body() {
  console.log('\n════ two-factor sign-in (AU-02) ════\n');
  const liveDb = await h.guardDatabase();
  const serverDb = await h.assertLiveDatabaseIsTest();
  h.note(`guard ${SUITE}: ${liveDb}; server reports current_database() = ${serverDb}; mail -> ${MAIL_DIR}`);
  await h.sweepLeftovers();

  const A = await h.buildFixture({
    roles: {
      happy: 'FRONT_DESK',
      resender: 'FRONT_DESK',
      late: 'FRONT_DESK',
      guesser: 'FRONT_DESK',
      raced: 'FRONT_DESK',
      lucky: 'FRONT_DESK',
      burst: 'FRONT_DESK',
    },
    rooms: [],
  });
  await h.assertApiSharesDatabase(A, A.users.happy.cookie, liveDb);
  // Harness users have no usable password and no second factor; give these both.
  const passwordHash = await hash(PASSWORD, 10);
  await prisma.user.updateMany({
    where: { id: { in: Object.values(A.users).map((u) => u.id) } },
    data: { passwordHash, isTwoFactorEnabled: true },
  });

  /* ------------------------------------------------------------------ 1 */
  console.log('1. Password, then the code: one email, no cookie until the code is in.');
  const happy = A.users.happy;
  const first = await login(happy.email);
  const firstCode = latestCode(happy.email);
  const second = await login(happy.email);
  const challenge = second.payload?.challenge;
  const code = latestCode(happy.email);
  h.check(
    'a correct password: 200 two_factor_required, five digits, five attempts',
    second.status === 200 && second.payload?.status === 'two_factor_required' && challenge?.codeLength === 5 && challenge?.attemptsRemaining === MAX_ATTEMPTS,
    show(second),
  );
  h.check('no session cookie after the password alone', first.setCookie === null && second.setCookie === null);
  h.check('one email per sign-in, the code in its subject and body', mailTo(happy.email).length === 2 && code !== null && mailTo(happy.email).at(-1).text.includes(code));
  h.check('the address is masked in the answer', typeof challenge?.maskedEmail === 'string' && !challenge.maskedEmail.includes(happy.email.split('@')[0]));
  const superseded = await verify(first.payload?.challenge?.challengeId, firstCode);
  h.check('a new sign-in retires the earlier code: 404 OTP_CHALLENGE_NOT_FOUND', superseded.payload?.code === 'OTP_CHALLENGE_NOT_FOUND', show(superseded));

  const wrong = await verify(challenge.challengeId, wrongCode(code));
  h.check('a wrong code: 401 OTP_INVALID, 4 attempts left', wrong.status === 401 && wrong.payload?.code === 'OTP_INVALID' && wrong.payload?.details?.attemptsRemaining === 4, show(wrong));
  h.check('and no cookie', wrong.setCookie === null);

  const right = await verify(challenge.challengeId, code);
  const cookie = right.setCookie?.split(';')[0] ?? null;
  h.check('the right code: 200 with the session', right.status === 200 && right.payload?.session?.email === happy.email, show(right));
  h.check('the session cookie is HttpOnly', cookie !== null && /HttpOnly/i.test(right.setCookie ?? ''));
  const session = await h.call('GET', '/auth/session', cookie);
  h.check('the cookie opens /auth/session as this user', session.status === 200 && session.payload?.email === happy.email, `HTTP ${String(session.status)}`);
  const replay = await verify(challenge.challengeId, code);
  h.check('the same code again: 404 OTP_CHALLENGE_NOT_FOUND, no cookie', replay.payload?.code === 'OTP_CHALLENGE_NOT_FOUND' && replay.setCookie === null, show(replay));

  /* ------------------------------------------------------------------ 2 */
  console.log('2. Resend: refused inside the cooldown, then a new code that works.');
  const resender = A.users.resender;
  const r = (await login(resender.email)).payload?.challenge;
  const oldCode = latestCode(resender.email);
  const tooSoon = await resend(r.challengeId);
  h.check('an immediate resend: 429 OTP_RESEND_TOO_SOON with a wait', tooSoon.status === 429 && tooSoon.payload?.code === 'OTP_RESEND_TOO_SOON' && tooSoon.payload?.details?.retryAfterSeconds > 0, show(tooSoon));
  h.check('and no second email', mailTo(resender.email).length === 1);
  // Suite-owned row: move the last send back past the 45 s cooldown.
  await prisma.twoFactorChallenge.update({ where: { id: r.challengeId }, data: { lastSentAt: new Date(Date.now() - 60_000) } });
  const resent = await resend(r.challengeId);
  const newCode = latestCode(resender.email);
  h.check('after the cooldown: 200, two resends left, a second email', resent.status === 200 && resent.payload?.resendsRemaining === 2 && mailTo(resender.email).length === 2, show(resent));
  if (newCode !== oldCode) {
    const stale = await verify(r.challengeId, oldCode);
    h.check('the replaced code is refused', stale.payload?.code === 'OTP_INVALID', show(stale));
  } else {
    h.note('the new code happened to equal the old one (1 in 100,000); stale-code check skipped');
  }
  const viaResend = await verify(r.challengeId, newCode);
  h.check('the new code signs in', viaResend.status === 200 && viaResend.setCookie !== null, show(viaResend));

  /* ------------------------------------------------------------------ 3 */
  console.log('3. An expired code is refused without spending an attempt.');
  const late = A.users.late;
  const l = (await login(late.email)).payload?.challenge;
  const lateCode = latestCode(late.email);
  await prisma.twoFactorChallenge.update({ where: { id: l.challengeId }, data: { expiresAt: new Date(Date.now() - 1_000) } });
  const expired = await verify(l.challengeId, lateCode);
  h.check('the right code after expiry: 401 OTP_EXPIRED, no cookie', expired.payload?.code === 'OTP_EXPIRED' && expired.setCookie === null, show(expired));
  const lateRow = await challengeRow(l.challengeId);
  h.check('no attempt spent, challenge still open for a resend', lateRow?.attempts === 0 && lateRow?.revokedAt === null && lateRow?.consumedAt === null, JSON.stringify(lateRow));

  /* ------------------------------------------------------------------ 4 */
  console.log('4. Five wrong codes burn the challenge.');
  const guesser = A.users.guesser;
  const g = (await login(guesser.email)).payload?.challenge;
  const gCode = latestCode(guesser.email);
  const left = [];
  let last = null;
  for (let i = 1; i <= MAX_ATTEMPTS; i += 1) {
    last = await verify(g.challengeId, wrongCode(gCode, i));
    if (last.payload?.code === 'OTP_INVALID') left.push(last.payload.details?.attemptsRemaining);
  }
  h.check('wrong codes 1-4: attempts left 4, 3, 2, 1', JSON.stringify(left) === JSON.stringify([4, 3, 2, 1]), JSON.stringify(left));
  h.check('wrong code 5: 429 OTP_ATTEMPTS_EXCEEDED', last?.status === 429 && last?.payload?.code === 'OTP_ATTEMPTS_EXCEEDED', show(last));
  const afterBurn = await verify(g.challengeId, gCode);
  h.check('the right code afterwards: refused, no cookie', afterBurn.status !== 200 && afterBurn.setCookie === null, show(afterBurn));
  const gRow = await challengeRow(g.challengeId);
  h.check('the challenge is revoked with five attempts recorded', gRow?.revokedAt !== null && gRow?.attempts === MAX_ATTEMPTS && gRow?.consumedAt === null, JSON.stringify(gRow));

  /* ------------------------------------------------------------------ 5 */
  // The exact interleaving the old code got wrong, pinned: the right code has
  // already read the challenge (five attempts left) and is waiting; meanwhile
  // the budget is spent. It must not then be accepted.
  console.log('5. The budget runs out while a right code is waiting: it is refused.');
  const raced = A.users.raced;
  const c5 = (await login(raced.email)).payload?.challenge;
  const s5 = await sendBehindHeldRow(c5.challengeId, [latestCode(raced.email)], async (tx) => {
    await tx.$executeRaw`UPDATE two_factor_challenge SET "attempts" = ${MAX_ATTEMPTS} WHERE "id" = ${c5.challengeId}::uuid`;
  });
  const [late5] = s5.responses;
  h.check('the right code was parked behind the held row (seen in pg_stat_activity)', s5.parked);
  h.check('it is refused: 429 OTP_ATTEMPTS_EXCEEDED, no cookie', late5.status === 429 && late5.payload?.code === 'OTP_ATTEMPTS_EXCEEDED' && late5.setCookie === null, show(late5));
  const c5Row = await challengeRow(c5.challengeId);
  h.check('the challenge: revoked, never consumed, still five attempts', c5Row?.attempts === MAX_ATTEMPTS && c5Row?.revokedAt !== null && c5Row?.consumedAt === null, JSON.stringify(c5Row));

  /* ------------------------------------------------------------------ 6 */
  console.log('6. Four wrong codes and the right one at once: the right one still works.');
  const lucky = A.users.lucky;
  const c6 = (await login(lucky.email)).payload?.challenge;
  const code6 = latestCode(lucky.email);
  const s6 = await sendBehindHeldRow(c6.challengeId, [1, 2, 3, 4].map((n) => wrongCode(code6, n)).concat(code6));
  const wrong6 = s6.responses.slice(0, 4);
  const right6 = s6.responses[4];
  h.check('all five were parked behind the held row', s6.parked);
  h.check('the right code: 200 with a cookie', right6.status === 200 && right6.setCookie !== null, show(right6));
  h.check('the four wrong ones were each compared and refused', compared(wrong6) === 4 && wrong6.every((x) => x.setCookie === null), wrong6.map(show).join(' | '));
  const c6Row = await challengeRow(c6.challengeId);
  h.check('the challenge: consumed once, five attempts counted', c6Row?.consumedAt !== null && c6Row?.attempts === MAX_ATTEMPTS, JSON.stringify(c6Row));

  /* ------------------------------------------------------------------ 7 */
  // Five wrong codes and the right one, all past the read together. Which of
  // them win the five attempts is Postgres's choice; that no more than five
  // codes are ever compared is not.
  console.log('7. Five wrong codes and the right one at once: never more than five compared.');
  const burst = A.users.burst;
  const c7 = (await login(burst.email)).payload?.challenge;
  const code7 = latestCode(burst.email);
  const s7 = await sendBehindHeldRow(c7.challengeId, [1, 2, 3, 4, 5].map((n) => wrongCode(code7, n)).concat(code7));
  const wrong7 = s7.responses.slice(0, 5);
  const right7 = s7.responses[5];
  const accepted7 = right7.status === 200 ? 1 : 0;
  const c7Row = await challengeRow(c7.challengeId);
  h.check('all six were parked behind the held row', s7.parked);
  h.check(
    'codes compared (wrong ones refused + the right one accepted) is exactly five',
    compared(wrong7) + accepted7 === MAX_ATTEMPTS && c7Row?.attempts === MAX_ATTEMPTS,
    `${s7.responses.map(show).join(' | ')}; row ${JSON.stringify(c7Row)}`,
  );
  h.check(
    'consumed exactly when the right code was accepted, and at most one cookie',
    (accepted7 === 1) === (c7Row?.consumedAt !== null) && s7.responses.filter((x) => x.setCookie !== null).length === accepted7,
    `accepted=${String(accepted7)} ${JSON.stringify(c7Row)}`,
  );
  h.check('no 5xx under the burst', s7.responses.every((x) => x.status < 500), s7.responses.map((x) => x.status).join(','));
  h.note(`burst outcome: the right code was ${accepted7 === 1 ? 'among the five compared' : 'sixth, and refused'}`);
}

await runSuite({ harness: h, prisma, label: 'two-factor sign-in integration', body });
