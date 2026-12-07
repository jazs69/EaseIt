/**
 * Typed domain failures (CLAUDE.md section 5).
 *
 * Every expected failure in the system is one of these, carrying a stable
 * machine `code` that clients may branch on. Infrastructure errors — Prisma
 * codes, driver messages, stack traces — are translated into these at the
 * repository boundary and never reach a client.
 */

import { HttpStatus } from '@nestjs/common';
import { ErrorCode } from '@repo/types';

export abstract class DomainError extends Error {
  abstract readonly code: ErrorCode;
  abstract readonly httpStatus: HttpStatus;

  /** Safe, structured context for the client. Never PII, never SQL. */
  readonly details?: Record<string, unknown>;

  protected constructor(message: string, details?: Record<string, unknown>) {
    super(message);
    this.name = new.target.name;
    if (details !== undefined) {
      this.details = details;
    }
  }
}

/**
 * A write could not commit because another transaction held what it needed.
 *
 * Uses the `CONFLICT` code, which already existed in the `ErrorCode` taxonomy
 * with no class behind it. The alternative was to reuse `RoomUnavailableError`
 * for a cancellation, which would tell a clerk a room is unavailable when
 * nothing is unavailable and nothing is being sold — so a thin class on an
 * existing code is the smaller lie-free option.
 *
 * Carries no SQLSTATE, Prisma code or driver text: the client is told to try
 * again, not how the database failed (CLAUDE.md section 5).
 */
export class TransactionConflictError extends DomainError {
  readonly code = ErrorCode.CONFLICT;
  readonly httpStatus = HttpStatus.CONFLICT;

  constructor(operation: string) {
    super(
      'That change could not be completed because the booking was being ' +
        'changed at the same time. Try again.',
      { operation },
    );
  }
}

/**
 * The room, or the room type on those dates, cannot be sold. Thrown when the
 * oversell CHECK constraint or the room-overlap exclusion constraint rejects a
 * write and the retries are exhausted (CLAUDE.md section 3.1).
 */
export class RoomUnavailableError extends DomainError {
  readonly code = ErrorCode.ROOM_UNAVAILABLE;
  readonly httpStatus = HttpStatus.CONFLICT;

  constructor(details?: Record<string, unknown>) {
    super('The selected room is no longer available for those dates.', details);
  }
}

/**
 * A night of the stay has no `inventory_day` row at all.
 *
 * ===========================================================================
 * Separate from `RoomUnavailableError`, and the distinction is the whole
 * point. Both are 409, but they mean opposite things to the person reading
 * them:
 *
 *   ROOM_UNAVAILABLE          the rooms are sold   -> offer other dates
 *   INVENTORY_NOT_CONFIGURED  the calendar ends    -> extend the calendar
 *
 * `create-reservation` has always detected the second case — it counts the
 * rows it locked against the nights it needs — but reported it as the first,
 * so a clerk trying to book next season was told the hotel was full. Nothing
 * about availability had been consulted.
 * ===========================================================================
 */
export class InventoryNotConfiguredError extends DomainError {
  readonly code = ErrorCode.INVENTORY_NOT_CONFIGURED;
  readonly httpStatus = HttpStatus.CONFLICT;

  constructor(details?: Record<string, unknown>) {
    super(
      'Inventory has not been set up for every night of this stay. ' +
        'Extend the availability calendar to cover these dates, then try again.',
      details,
    );
  }
}

export class InvalidStateTransitionError extends DomainError {
  readonly code = ErrorCode.INVALID_STATE_TRANSITION;
  readonly httpStatus = HttpStatus.CONFLICT;

  constructor(entity: string, from: string, to: string) {
    super(`A ${entity} cannot move from ${from} to ${to}.`, { entity, from, to });
  }
}

export class FolioAlreadyClosedError extends DomainError {
  readonly code = ErrorCode.FOLIO_ALREADY_CLOSED;
  readonly httpStatus = HttpStatus.CONFLICT;

  constructor(folioId: string) {
    super('This folio is closed; post a reversing entry instead.', { folioId });
  }
}

/**
 * A folio that is not settled, when something required it to be.
 *
 * ===========================================================================
 * Checkout is the caller, and the refusal is deliberately not a 400.
 *
 * An outstanding balance is not a malformed request -- the clerk asked a
 * perfectly well-formed question and the answer is "not yet". It is a conflict
 * with the current state of the folio, which is what 409 means, and it is the
 * same class of answer as `InvalidStateTransitionError`: try again once the
 * world has changed.
 *
 * `FolioAlreadyClosedError` is the opposite problem and must not be reused
 * here: that one fires when the folio is shut, this one when it is open and
 * carries a balance.
 *
 * A credit balance (the guest overpaid) is refused too, on purpose. Checking
 * out over a credit would strand the guest's money in a closed folio, and
 * returning it is a refund -- a separate operation with its own permission
 * (FO-12), not something checkout should perform silently.
 * ===========================================================================
 */
export class OutstandingBalanceError extends DomainError {
  readonly code = ErrorCode.OUTSTANDING_BALANCE;
  readonly httpStatus = HttpStatus.CONFLICT;

  /** `action` names what was refused: a check-out, or closing the folio (FO-13). */
  constructor(balanceMinor: number, currency: string, action: 'check-out' | 'close' = 'check-out') {
    const what = action === 'close' ? 'the folio cannot be closed' : 'it cannot be checked out';
    super(
      balanceMinor > 0
        ? `This stay still has an amount due, so ${what}. Settle the folio first.`
        : `This stay is in credit, so ${what}. Refund the balance first rather than ` +
            'closing the folio over it.',
      { balanceMinor, currency },
    );
  }
}

/**
 * The same idempotency key, a different payment.
 *
 * ===========================================================================
 * Refused rather than disambiguated, and deliberately not retryable.
 *
 * The alternatives are both worse. Posting it as a new payment defeats the
 * key's whole purpose -- a client whose retry mutated the amount would get two
 * lines, which is the duplicate this exists to prevent. Silently returning the
 * original would tell a clerk that ₹7,000 was taken when the books hold
 * ₹5,000, and a folio that disagrees with the drawer is worse than a refusal.
 *
 * So the server names what differs and changes nothing. `details` carries the
 * field names only, never the two amounts side by side: that is enough for a
 * developer to find the bug and nothing a shoulder-surfer can read off a front
 * desk screen.
 * ===========================================================================
 */
export class IdempotencyKeyReusedError extends DomainError {
  readonly code = ErrorCode.IDEMPOTENCY_KEY_REUSED;
  readonly httpStatus = HttpStatus.CONFLICT;

  constructor(differing: readonly string[]) {
    super(
      'This payment reference has already been used for a different payment. ' +
        'Reload the folio and post the new payment on its own reference.',
      { differing: [...differing] },
    );
  }
}

export class BusinessDateClosedError extends DomainError {
  readonly code = ErrorCode.BUSINESS_DATE_CLOSED;
  readonly httpStatus = HttpStatus.CONFLICT;

  constructor(businessDate: string) {
    super(
      `The business date ${businessDate} is closed. Post an adjustment on the ` +
        `current business date rather than mutating history.`,
      { businessDate },
    );
  }
}

export class EntityNotFoundError extends DomainError {
  readonly code = ErrorCode.NOT_FOUND;
  readonly httpStatus = HttpStatus.NOT_FOUND;

  constructor(entity: string) {
    super(`${entity} not found.`, { entity });
  }
}

/**
 * A request tried to reach data belonging to another property.
 *
 * Deliberately reported as 404, not 403: a 403 confirms the record exists,
 * which is itself a cross-tenant information leak (CLAUDE.md section 3.2).
 */
export class TenantScopeViolationError extends DomainError {
  readonly code = ErrorCode.NOT_FOUND;
  readonly httpStatus = HttpStatus.NOT_FOUND;

  constructor(entity: string) {
    super(`${entity} not found.`, { entity });
  }
}

export class ValidationFailedError extends DomainError {
  readonly code = ErrorCode.VALIDATION_FAILED;
  readonly httpStatus = HttpStatus.BAD_REQUEST;

  constructor(issues: Record<string, string>) {
    super('The request body failed validation.', { issues });
  }
}

export class RoleNameTakenError extends DomainError {
  readonly code = ErrorCode.ROLE_NAME_TAKEN;
  readonly httpStatus = HttpStatus.CONFLICT;

  constructor(name: string) {
    super(`A role named "${name}" already exists at this property.`, { name });
  }
}

/**
 * A per-property unique identifier is already in use: a room-type code or
 * name, or a room number.
 *
 * 409 rather than 400: the request is well formed and would have been
 * accepted a moment earlier. Raised by translating Prisma's `P2002` at the
 * repository boundary, so no driver code reaches the client (section 5).
 *
 * The field name is reported so a form can mark the offending input, and the
 * value is echoed because it is operator-facing configuration, never guest
 * data.
 */
export class DuplicateIdentifierError extends DomainError {
  readonly code = ErrorCode.CONFLICT;
  readonly httpStatus = HttpStatus.CONFLICT;

  constructor(entity: string, field: string, value: string) {
    super(`That ${entity} ${field} is already in use at this property.`, {
      entity,
      field,
      value,
    });
  }
}

/**
 * The requested rate plan exists but cannot price this stay: it is inactive or
 * archived, or it is in a different currency from the room type. 409 because
 * the request is well formed; the plan is simply not in a sellable state.
 * A plan that does not exist, or is not assigned to the room type, is
 * not-found instead (section 3.2).
 */
export class RateNotBookableError extends DomainError {
  readonly code = ErrorCode.RATE_NOT_BOOKABLE;
  readonly httpStatus = HttpStatus.CONFLICT;

  constructor(reason: string, details: Record<string, unknown> = {}) {
    super(`That rate plan cannot be booked: ${reason}`, details);
  }
}

/**
 * A room or room type cannot be retired because something live still depends
 * on it: a current or future stay, an active block, or (for a room type) a
 * room that has not been retired yet.
 *
 * 409: the request is well formed and becomes acceptable once the dependants
 * are moved, released or retired. `details` names what blocks it, by
 * confirmation code or count -- never guest data (section 5).
 */
export class EntityInUseError extends DomainError {
  readonly code = ErrorCode.CONFLICT;
  readonly httpStatus = HttpStatus.CONFLICT;

  constructor(entity: string, reason: string, details: Record<string, unknown> = {}) {
    super(`That ${entity} cannot be retired: ${reason}`, { entity, ...details });
  }
}

/**
 * System role templates are shared by all ten hotels. One property editing a
 * template would silently change access at the other nine, so they are
 * read-only and a property customises by creating its own role instead.
 */
export class RoleImmutableError extends DomainError {
  readonly code = ErrorCode.ROLE_IMMUTABLE;
  readonly httpStatus = HttpStatus.CONFLICT;

  constructor(name: string) {
    super(
      `"${name}" is a system role template and cannot be edited. ` +
        'Create a custom role for this property instead.',
      { name },
    );
  }
}

export class ForbiddenError extends DomainError {
  readonly code = ErrorCode.FORBIDDEN;
  readonly httpStatus = HttpStatus.FORBIDDEN;

  constructor(requiredPermission?: string) {
    super(
      'You do not have permission to perform this action.',
      requiredPermission !== undefined ? { requiredPermission } : undefined,
    );
  }
}

export class UnauthenticatedError extends DomainError {
  readonly code = ErrorCode.UNAUTHENTICATED;
  readonly httpStatus = HttpStatus.UNAUTHORIZED;

  constructor() {
    super('Authentication is required.');
  }
}

/* -------------------------------------------------------------------------- */
/*  Sign-in                                                                   */
/* -------------------------------------------------------------------------- */

/**
 * Wrong password, or no account at that address.
 *
 * One error class for both on purpose. A distinct "no such user" response
 * turns the login form into an account-enumeration oracle: an attacker learns
 * which of ten thousand guessed addresses are real staff without ever
 * guessing a password. `AuthService` additionally spends the same bcrypt work
 * on a miss as on a hit, so the response *time* does not leak it either.
 */
export class InvalidCredentialsError extends DomainError {
  readonly code = ErrorCode.INVALID_CREDENTIALS;
  readonly httpStatus = HttpStatus.UNAUTHORIZED;

  constructor() {
    super('That email and password combination was not recognised.');
  }
}

export class AccountDisabledError extends DomainError {
  readonly code = ErrorCode.ACCOUNT_DISABLED;
  readonly httpStatus = HttpStatus.FORBIDDEN;

  constructor() {
    super('This account has been deactivated. Contact your property administrator.');
  }
}

/**
 * Unknown, already-used, revoked or expired-past-rescue challenge id.
 *
 * Reported as 404 rather than 401 for the same reason a cross-tenant read is
 * (CLAUDE.md section 3.2): a 401 would confirm that *some* challenge exists
 * under that id.
 */
export class OtpChallengeNotFoundError extends DomainError {
  readonly code = ErrorCode.OTP_CHALLENGE_NOT_FOUND;
  readonly httpStatus = HttpStatus.NOT_FOUND;

  constructor() {
    super('That verification request is no longer valid. Please sign in again.');
  }
}

/** Wrong code, with the remaining budget so the UI can warn before lockout. */
export class OtpInvalidError extends DomainError {
  readonly code = ErrorCode.OTP_INVALID;
  readonly httpStatus = HttpStatus.UNAUTHORIZED;

  constructor(attemptsRemaining: number) {
    super(
      attemptsRemaining === 1
        ? 'That code is not correct. One more attempt before you have to sign in again.'
        : `That code is not correct. ${String(attemptsRemaining)} attempts remaining.`,
      { attemptsRemaining },
    );
  }
}

export class OtpExpiredError extends DomainError {
  readonly code = ErrorCode.OTP_EXPIRED;
  readonly httpStatus = HttpStatus.UNAUTHORIZED;

  constructor() {
    super('That code has expired. Request a new one.');
  }
}

export class OtpAttemptsExceededError extends DomainError {
  readonly code = ErrorCode.OTP_ATTEMPTS_EXCEEDED;
  readonly httpStatus = HttpStatus.TOO_MANY_REQUESTS;

  constructor() {
    super('Too many incorrect codes. For your security, please sign in again.');
  }
}

export class OtpResendTooSoonError extends DomainError {
  readonly code = ErrorCode.OTP_RESEND_TOO_SOON;
  readonly httpStatus = HttpStatus.TOO_MANY_REQUESTS;

  constructor(retryAfterSeconds: number) {
    super(`Wait ${String(retryAfterSeconds)}s before requesting another code.`, {
      retryAfterSeconds,
    });
  }
}

export class OtpResendLimitError extends DomainError {
  readonly code = ErrorCode.OTP_RESEND_LIMIT;
  readonly httpStatus = HttpStatus.TOO_MANY_REQUESTS;

  constructor() {
    super('No more codes can be sent for this sign-in. Please start again.');
  }
}

/**
 * The mail transport refused the message.
 *
 * Deliberately a failure rather than a silent success: answering "code sent"
 * when nothing was sent leaves the operator staring at an empty inbox with no
 * way to tell that retrying is pointless. `AuthService` revokes the challenge
 * before raising this, so nothing unusable is left behind.
 */
export class OtpDeliveryFailedError extends DomainError {
  readonly code = ErrorCode.OTP_DELIVERY_FAILED;
  readonly httpStatus = HttpStatus.SERVICE_UNAVAILABLE;

  constructor() {
    super('We could not send your verification code. Please try again in a moment.');
  }
}

export class RateLimitedError extends DomainError {
  readonly code = ErrorCode.RATE_LIMITED;
  readonly httpStatus = HttpStatus.TOO_MANY_REQUESTS;

  constructor(retryAfterSeconds: number) {
    super('Too many attempts. Please wait before trying again.', { retryAfterSeconds });
  }
}

/**
 * A night-audit step found a state it must not carry forward (section 3.3):
 * an in-house stay with no room, counters that disagree with the stays, a
 * business date that moved under the run. The run halts on that step and
 * resumes from it once an operator has fixed the cause. 409, because the
 * request was well formed and the property's state is what refuses it.
 */
export class NightAuditBlockedError extends DomainError {
  readonly code = ErrorCode.NIGHT_AUDIT_BLOCKED;
  readonly httpStatus = HttpStatus.CONFLICT;

  constructor(reason: string, details?: Record<string, unknown>) {
    super(reason, details);
  }
}

/**
 * A reset or invitation link that cannot be used (AU-08, AU-14): unknown,
 * already used, superseded by a newer link, expired, or for an account that
 * is no longer active. One answer for all of them, so a probe learns nothing
 * about which; the person is told to ask for a new link.
 */
export class AuthTokenInvalidError extends DomainError {
  readonly code = ErrorCode.AUTH_TOKEN_INVALID;
  readonly httpStatus = HttpStatus.BAD_REQUEST;

  constructor() {
    super('This link is invalid or has expired. Ask for a new one.');
  }
}

/** AU-15: a deactivation the caller may not make, with the reason in plain words. */
export class DeactivationRefusedError extends DomainError {
  readonly code = ErrorCode.DEACTIVATION_REFUSED;
  readonly httpStatus = HttpStatus.CONFLICT;

  constructor(reason: string) {
    super(reason);
  }
}

/**
 * SE-05: an erasure that cannot go ahead as asked. Either a chosen booking
 * is still live (upcoming, in house, unsettled, or with an OTA message not
 * yet processed), or a chosen id no longer belongs to the person: nothing is
 * erased, and the details say which and why.
 */
export class GuestDataErasureBlockedError extends DomainError {
  readonly code = ErrorCode.CONFLICT;
  readonly httpStatus = HttpStatus.CONFLICT;

  constructor(reason: string, details: Record<string, unknown>) {
    super(reason, details);
  }
}
