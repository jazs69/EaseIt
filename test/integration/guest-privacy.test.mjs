/**
 * Guest data requests (SE-05): lookup, copy and erasure, through the real API.
 *
 * ===========================================================================
 * One person (an email and a phone) with five bookings at one property:
 *   cancelled   they booked it, with a companion who is someone else
 *   live        they booked it, still upcoming          -> STAY_NOT_ENDED
 *   credit      they booked it, paid, then cancelled    -> FOLIO_UNSETTLED
 *   companion   someone else booked it; they are guest #2, by phone only
 *   unrelated   nothing to do with them
 * plus a guest profile of theirs, and a second property.
 *
 * Asserted: who may ask (data:export to look and copy, guest_data:erase to
 * erase; a clerk is 403, another property 404); the match (booker vs guest,
 * phone normalisation, the companion and the unrelated booking excluded);
 * blockers; the copy holds only the person's own rows, masks the ID number
 * and is audited without the contact asked about; an erasure naming a live
 * booking, or a booking that is not theirs, erases nothing; a good erasure
 * replaces exactly the person's details, leaves the companion, status,
 * dates, money, inventory and invoices alone, deletes the profile, and is
 * audited with counts and the reason only; afterwards they no longer match.
 * ===========================================================================
 */

await import(new URL('../../apps/api/node_modules/reflect-metadata/Reflect.js', import.meta.url));
import { randomUUID } from 'node:crypto';

import {
  createHarness,
  requireEnvironment,
  runSuite,
  shiftDays,
  utcMidnight,
} from '../support/room-fixture.mjs';

const SUITE = 'guest data requests';
requireEnvironment(SUITE);

const databaseModule = await import('../../packages/database/dist/index.js');
const { createPrismaClient } = databaseModule.default ?? databaseModule;
const prisma = createPrismaClient();

const h = createHarness({
  suiteName: SUITE,
  prefix: 'ZZGPR',
  slugPrefix: 'zz-gpr-',
  emailDomain: 'gpr.invalid',
  prisma,
});
const other = createHarness({
  suiteName: `${SUITE} (second property)`,
  prefix: 'ZZGPX',
  slugPrefix: 'zz-gpx-',
  emailDomain: 'gpx.invalid',
  prisma,
});

const show = (res) =>
  `HTTP ${String(res.status)} ${res.payload?.code ?? ''} ${JSON.stringify(res.payload?.details ?? res.payload ?? '')}`.slice(
    0,
    400,
  );

const EMAIL = 'Asha.Subject@Example.com';
const PHONE = '+91 98765 43210';

async function body() {
  console.log('\n════ guest data requests (SE-05) ════\n');
  const liveDb = await h.guardDatabase();
  const serverDb = await h.assertLiveDatabaseIsTest();
  h.note(`guard ${SUITE}: ${liveDb}; server reports current_database() = ${serverDb}`);
  await h.sweepLeftovers();
  await other.sweepLeftovers();

  const fx = await h.buildFixture({
    roles: { admin: 'PROPERTY_ADMIN', clerk: 'FRONT_DESK' },
    rooms: [{ label: 'A1', category: 'A', status: 'VACANT_CLEAN' }],
  });
  await h.assertApiSharesDatabase(fx, fx.users.admin.cookie, liveDb);
  const fy = await other.buildFixture({
    roles: { admin: 'PROPERTY_ADMIN' },
    rooms: [{ label: 'A1', category: 'A', status: 'VACANT_CLEAN' }],
  });

  const D = fx.today;
  await prisma.inventoryDay.createMany({
    data: Array.from({ length: 30 }, (_, i) => shiftDays(D, i)).map((night) => ({
      propertyId: fx.propertyId,
      roomTypeId: fx.categoryA,
      stayDate: utcMidnight(night),
      physical: 6,
    })),
  });

  const admin = fx.users.admin.cookie;
  const clerk = fx.users.clerk.cookie;
  const base = `/properties/${fx.propertyCode}`;
  const book = async (arrivalOffset, guests) => {
    const res = await h.call('POST', `${base}/reservations`, clerk, {
      roomTypeId: fx.categoryA,
      roomId: null,
      arrivalDate: shiftDays(D, arrivalOffset),
      departureDate: shiftDays(D, arrivalOffset + 2),
      adults: guests.length,
      mealPlan: 'EP',
      source: 'WALK_IN',
      guests,
      isInstantCheckIn: false,
    });
    if (res.status !== 201) throw new Error(`booking failed: ${show(res)}`);
    return res.payload;
  };
  const cancel = async (stay) => {
    const res = await h.call('POST', `${base}/reservations/${stay.id}/cancel`, clerk, {
      reason: 'Plans changed',
    });
    if (res.status !== 200 && res.status !== 201) throw new Error(`cancel failed: ${show(res)}`);
  };
  const subject = {
    firstName: 'Asha',
    lastName: 'Subject',
    email: EMAIL,
    phone: PHONE,
    govtIdType: 'PASSPORT',
    govtIdNumber: 'Z9876543',
    city: 'Pune',
    dateOfBirth: '1990-04-02',
  };
  const companion = {
    firstName: 'Ravi',
    lastName: 'Companion',
    email: 'ravi@example.com',
    phone: '+91 91111 22222',
    city: 'Goa',
  };
  const stranger = {
    firstName: 'Other',
    lastName: 'Booker',
    email: 'other@example.com',
    phone: '+91 93333 44444',
  };

  const cancelled = await book(3, [subject, companion]);
  await h.call('POST', `${base}/reservations/${cancelled.id}/notes`, clerk, {
    body: 'Asha asked for a sea view; allergic to nuts.',
  });
  await cancel(cancelled);
  const live = await book(6, [subject]);
  const credit = await book(9, [subject]);
  const paid = await h.call(
    'POST',
    `${base}/folios/by-booking/${credit.bookingCode}/payment`,
    clerk,
    { method: 'CASH', amountMinor: 50000, remark: null, idempotencyKey: randomUUID() },
  );
  h.check(
    'setup: the credit booking takes a payment',
    paid.status === 200 || paid.status === 201,
    show(paid),
  );
  await cancel(credit);
  // Their phone written differently: the match normalises it.
  const shared = await book(12, [
    stranger,
    { firstName: 'Asha', lastName: 'S', email: null, phone: '098765-43210' },
  ]);
  await cancel(shared);
  const unrelated = await book(15, [companion]);
  await cancel(unrelated);
  const profile = await h.call('POST', `${base}/guests`, admin, {
    firstName: 'Asha',
    lastName: 'Subject',
    email: EMAIL,
    phone: PHONE,
    countryCode: 'IN',
    preferences: 'High floor',
    notes: 'Regular since 2024',
  });
  h.check(
    'setup: a guest profile for them',
    profile.status === 201 || profile.status === 200,
    show(profile),
  );
  const profileId = profile.payload?.id ?? profile.payload?.profile?.id;

  /* ------------------------------------------------------------------ 1 */
  console.log('\n1. Who may ask.');
  const asked = { email: EMAIL, phone: PHONE };
  const clerkLookup = await h.call('POST', `${base}/guest-data/lookup`, clerk, asked);
  h.check('a clerk (no data:export): 403', clerkLookup.status === 403, show(clerkLookup));
  const crossLookup = await h.call(
    'POST',
    `${base}/guest-data/lookup`,
    fy.users.admin.cookie,
    asked,
  );
  h.check(
    "another property's admin naming this hotel: 404, not 403",
    crossLookup.status === 404,
    show(crossLookup),
  );
  const empty = await h.call('POST', `${base}/guest-data/lookup`, admin, {
    email: ' ',
    phone: '12',
  });
  h.check('no usable email or phone: 400', empty.status === 400, show(empty));
  const clerkErase = await h.call('POST', `${base}/guest-data/erase`, clerk, {
    ...asked,
    reservationIds: [cancelled.id],
    reason: 'Guest emailed on 28 Nov',
  });
  h.check('a clerk cannot erase: 403', clerkErase.status === 403, show(clerkErase));

  /* ------------------------------------------------------------------ 2 */
  console.log('\n2. The lookup finds the person, and only the person.');
  const byEmail = await h.call('POST', `${base}/guest-data/lookup`, admin, {
    email: 'asha.subject@example.COM ',
    phone: null,
  });
  const emailCodes = (byEmail.payload?.reservations ?? []).map((r) => r.bookingCode).sort();
  h.check(
    'by email: the three they booked, not the companion booking or the unrelated one',
    byEmail.status === 200 &&
      JSON.stringify(emailCodes) ===
        JSON.stringify([cancelled.bookingCode, live.bookingCode, credit.bookingCode].sort()),
    show(byEmail),
  );
  const lookup = await h.call('POST', `${base}/guest-data/lookup`, admin, asked);
  const found = (id) => lookup.payload.reservations.find((r) => r.reservationId === id);
  h.check(
    'by email and phone: also the booking where they were guest #2',
    found(shared.id)?.isBooker === false &&
      JSON.stringify(found(shared.id)?.guestOrdinals) === '[2]',
    JSON.stringify(found(shared.id)),
  );
  h.check('never the unrelated booking', found(unrelated.id) === undefined);
  h.check(
    'the cancelled one: booker, row 1 only (the companion is row 2), erasable',
    found(cancelled.id)?.isBooker === true &&
      JSON.stringify(found(cancelled.id)?.guestOrdinals) === '[1]' &&
      found(cancelled.id)?.blockers.length === 0,
    JSON.stringify(found(cancelled.id)),
  );
  h.check(
    'the upcoming one is blocked: STAY_NOT_ENDED',
    JSON.stringify(found(live.id)?.blockers) === '["STAY_NOT_ENDED"]',
    JSON.stringify(found(live.id)),
  );
  h.check(
    'the one in credit is blocked: FOLIO_UNSETTLED',
    JSON.stringify(found(credit.id)?.blockers) === '["FOLIO_UNSETTLED"]',
    JSON.stringify(found(credit.id)),
  );
  h.check(
    'their profile is listed',
    lookup.payload.profiles.some((p) => p.profileId === profileId),
    JSON.stringify(lookup.payload.profiles),
  );

  /* ------------------------------------------------------------------ 3 */
  console.log('\n3. The copy for the person.');
  const auditBefore = await prisma.auditLog.count({
    where: { propertyId: fx.propertyId, event: 'GUEST_DATA_EXPORTED' },
  });
  const copy = await h.call('POST', `${base}/guest-data/export`, admin, asked);
  const copied = (code) => copy.payload?.stays?.find((s) => s.bookingCode === code);
  h.check(
    'it holds every matched stay',
    copy.status === 200 && copy.payload.stays.length === 4,
    show(copy),
  );
  h.check(
    'only their own rows: on the cancelled booking, Asha and not Ravi',
    copied(cancelled.bookingCode)?.guests.length === 1 &&
      copied(cancelled.bookingCode).guests[0].firstName === 'Asha' &&
      copied(cancelled.bookingCode).guests[0].city === 'Pune',
    JSON.stringify(copied(cancelled.bookingCode)?.guests),
  );
  h.check(
    'the ID number is masked',
    copied(cancelled.bookingCode)?.guests[0].govtId === 'XXXX-6543',
    String(copied(cancelled.bookingCode)?.guests[0].govtId),
  );
  h.check(
    'the profile and the notes about them are in it',
    copy.payload.profiles.length === 1 &&
      copy.payload.notes.some((n) => /sea view/.test(n)) &&
      copy.payload.notes.includes('Regular since 2024'),
    JSON.stringify(copy.payload.notes),
  );
  h.check(
    'the charges are in it (the credit booking’s payment)',
    copied(credit.bookingCode)?.charges.some((c) => c.kind === 'PAYMENT'),
    JSON.stringify(copied(credit.bookingCode)?.charges),
  );
  const exportAudit = await prisma.auditLog.findMany({
    where: { propertyId: fx.propertyId, event: 'GUEST_DATA_EXPORTED' },
  });
  h.check(
    'it is audited, once, without the email or phone asked about',
    exportAudit.length === auditBefore + 1 &&
      !/asha|98765|example/i.test(JSON.stringify(exportAudit)),
    JSON.stringify(exportAudit.map((a) => a.after)),
  );

  /* ------------------------------------------------------------------ 4 */
  console.log('\n4. An erasure that cannot go ahead erases nothing.');
  const snapshot = async () =>
    JSON.stringify(
      await prisma.reservationGuest.findMany({
        where: { propertyId: fx.propertyId },
        orderBy: { id: 'asc' },
        select: { id: true, firstName: true, email: true, phone: true, govtIdNumber: true },
      }),
    );
  const untouched = await snapshot();
  const withLive = await h.call('POST', `${base}/guest-data/erase`, admin, {
    ...asked,
    reservationIds: [cancelled.id, live.id],
    profileIds: [],
    reason: 'Guest emailed on 28 Nov asking to be forgotten',
  });
  h.check(
    'naming an upcoming booking: 409, and it names it',
    withLive.status === 409 &&
      withLive.payload?.details?.blocked?.[0]?.bookingCode === live.bookingCode,
    show(withLive),
  );
  const notTheirs = await h.call('POST', `${base}/guest-data/erase`, admin, {
    ...asked,
    reservationIds: [cancelled.id, unrelated.id],
    profileIds: [],
    reason: 'Guest emailed on 28 Nov asking to be forgotten',
  });
  h.check(
    'naming a booking that is not theirs: 409, naming the id',
    notTheirs.status === 409 && notTheirs.payload?.details?.notMatching?.includes(unrelated.id),
    show(notTheirs),
  );
  const noReason = await h.call('POST', `${base}/guest-data/erase`, admin, {
    ...asked,
    reservationIds: [cancelled.id],
    reason: 'x',
  });
  h.check('no stated reason: 400', noReason.status === 400, show(noReason));
  h.check('after all three, every guest row is as it was', (await snapshot()) === untouched);

  /* ------------------------------------------------------------------ 5 */
  console.log('\n5. The erasure.');
  const before = await prisma.reservation.findMany({
    where: { id: { in: [cancelled.id, shared.id] } },
    orderBy: { id: 'asc' },
    select: {
      id: true,
      status: true,
      arrivalDate: true,
      departureDate: true,
      totalAmountMinor: true,
    },
  });
  const soldBefore = (
    await prisma.inventoryDay.aggregate({
      where: { propertyId: fx.propertyId },
      _sum: { sold: true },
    })
  )._sum.sold;
  const linesBefore = await prisma.folioLine.count({ where: { propertyId: fx.propertyId } });
  const reason = 'Guest emailed on 28 Nov asking to be forgotten (ticket 4411)';
  const erased = await h.call('POST', `${base}/guest-data/erase`, admin, {
    ...asked,
    reservationIds: [cancelled.id, shared.id],
    profileIds: [profileId],
    reason,
  });
  h.check(
    'it answers with what it did: 1 booking, 2 guest rows, 1 note, 1 profile',
    erased.status === 200 &&
      erased.payload.reservationsErased === 1 &&
      erased.payload.guestRowsErased === 2 &&
      erased.payload.notesErased === 1 &&
      erased.payload.profilesDeleted === 1,
    show(erased),
  );
  const resv = await prisma.reservation.findFirst({
    where: { id: cancelled.id },
    select: {
      guestFirstName: true,
      guestLastName: true,
      guestEmail: true,
      guestPhone: true,
      govtIdNumber: true,
      notes: true,
      personalDataErasedAt: true,
    },
  });
  h.check(
    'the booking’s own guest columns are erased and stamped',
    resv.guestFirstName === 'Erased' &&
      resv.guestLastName === 'guest' &&
      resv.guestEmail === null &&
      resv.guestPhone === null &&
      resv.govtIdNumber === null &&
      resv.personalDataErasedAt !== null,
    JSON.stringify(resv),
  );
  const rows = await prisma.reservationGuest.findMany({
    where: { reservationId: { in: [cancelled.id, shared.id] } },
    orderBy: [{ reservationId: 'asc' }, { ordinal: 'asc' }],
  });
  const row = (reservationId, ordinal) =>
    rows.find((r) => r.reservationId === reservationId && r.ordinal === ordinal);
  const blank = (r) =>
    r.firstName === 'Erased' &&
    r.email === null &&
    r.phone === null &&
    r.city === null &&
    r.dateOfBirth === null &&
    r.govtIdNumber === null &&
    r.govtIdType === null &&
    r.personalDataErasedAt !== null;
  h.check(
    'their rows are erased: row 1 of the cancelled booking, row 2 of the shared one',
    blank(row(cancelled.id, 1)) && blank(row(shared.id, 2)),
    JSON.stringify([row(cancelled.id, 1), row(shared.id, 2)]),
  );
  h.check(
    'the companion on their booking is untouched',
    row(cancelled.id, 2).firstName === 'Ravi' &&
      row(cancelled.id, 2).email === 'ravi@example.com' &&
      row(cancelled.id, 2).personalDataErasedAt === null,
  );
  const sharedBooker = await prisma.reservation.findFirst({
    where: { id: shared.id },
    select: { guestFirstName: true, guestEmail: true, personalDataErasedAt: true },
  });
  h.check(
    'the other booker of the shared booking is untouched',
    sharedBooker.guestFirstName === 'Other' &&
      sharedBooker.guestEmail === 'other@example.com' &&
      sharedBooker.personalDataErasedAt === null &&
      row(shared.id, 1).firstName === 'Other',
  );
  const note = await prisma.reservationNote.findFirst({
    where: { reservationId: cancelled.id },
    select: { body: true },
  });
  h.check('the note about them is erased', !/sea view|nuts/.test(note.body), note.body);
  h.check(
    'the profile is gone',
    (await prisma.guestProfile.count({ where: { id: profileId } })) === 0,
  );
  const after = await prisma.reservation.findMany({
    where: { id: { in: [cancelled.id, shared.id] } },
    orderBy: { id: 'asc' },
    select: {
      id: true,
      status: true,
      arrivalDate: true,
      departureDate: true,
      totalAmountMinor: true,
    },
  });
  h.check(
    'status, dates and money are untouched',
    JSON.stringify(after) === JSON.stringify(before),
  );
  h.check(
    'inventory and the ledger are untouched',
    (
      await prisma.inventoryDay.aggregate({
        where: { propertyId: fx.propertyId },
        _sum: { sold: true },
      })
    )._sum.sold === soldBefore &&
      (await prisma.folioLine.count({ where: { propertyId: fx.propertyId } })) === linesBefore,
  );
  const liveRow = await prisma.reservation.findFirst({
    where: { id: live.id },
    select: { guestEmail: true },
  });
  h.check(
    'the bookings not chosen keep their details (the upcoming one)',
    liveRow.guestEmail === EMAIL,
  );
  const eraseAudit = await prisma.auditLog.findMany({
    where: { propertyId: fx.propertyId, event: 'GUEST_DATA_ERASED' },
  });
  h.check(
    'one audit row, with counts and the reason, and no email, phone or name',
    eraseAudit.length === 1 &&
      eraseAudit[0].reason === reason &&
      eraseAudit[0].after.guestRowsErased === 2 &&
      !/asha|98765|example\.com|subject/i.test(JSON.stringify(eraseAudit[0].after)),
    JSON.stringify(eraseAudit),
  );

  /* ------------------------------------------------------------------ 6 */
  console.log('\n6. Afterwards.');
  const again = await h.call('POST', `${base}/guest-data/lookup`, admin, asked);
  const codes = (again.payload?.reservations ?? []).map((r) => r.bookingCode).sort();
  h.check(
    'they now match only the two bookings not erased',
    JSON.stringify(codes) === JSON.stringify([live.bookingCode, credit.bookingCode].sort()) &&
      again.payload.profiles.length === 0,
    show(again),
  );
  const repeat = await h.call('POST', `${base}/guest-data/erase`, admin, {
    ...asked,
    reservationIds: [cancelled.id],
    profileIds: [],
    reason,
  });
  h.check(
    'erasing an erased booking again: 409 (no longer theirs), nothing written',
    repeat.status === 409 &&
      (await prisma.auditLog.count({
        where: { propertyId: fx.propertyId, event: 'GUEST_DATA_ERASED' },
      })) === 1,
    show(repeat),
  );
  const crossErase = await h.call('POST', `${base}/guest-data/erase`, fy.users.admin.cookie, {
    ...asked,
    reservationIds: [live.id],
    profileIds: [],
    reason,
  });
  h.check(
    "another property's admin erasing here: 404",
    crossErase.status === 404,
    show(crossErase),
  );
}

await runSuite({
  harness: h,
  prisma,
  label: 'guest data requests integration',
  body: async () => {
    try {
      await body();
    } finally {
      await other.teardown();
    }
  },
});
