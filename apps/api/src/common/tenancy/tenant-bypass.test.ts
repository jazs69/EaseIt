/**
 * MT-08: crossing properties takes a reviewed reason, is counted, and binds
 * the bypass scope only for the work it wraps.
 */

import { describe, expect, it, vi } from 'vitest';

// The package builds its client on import; nothing here connects.
vi.hoisted(() => {
  process.env['DATABASE_URL'] ??= 'postgresql://unused:unused@127.0.0.1:1/unused';
});

import {
  currentTenantScope,
  runInPropertyScope,
  TENANT_BYPASS_REASONS,
  tenantBypassCounts,
  withoutTenantScope,
  type TenantBypassReason,
} from '@repo/database';

const REASON: TenantBypassReason = 'outbox dispatch';

describe('withoutTenantScope', () => {
  it('binds a bypass scope for the work, and only for the work', () => {
    expect(currentTenantScope()).toBeNull();
    const inside = withoutTenantScope(REASON, () => currentTenantScope());
    expect(inside).toEqual({ kind: 'bypass', reason: REASON });
    expect(currentTenantScope()).toBeNull();
  });

  it('lets a property scope inside it narrow again', () => {
    const scope = withoutTenantScope(REASON, () =>
      runInPropertyScope('p-1', () => currentTenantScope()),
    );
    expect(scope).toEqual({ kind: 'property', propertyId: 'p-1' });
  });

  it('refuses a reason that is not on the reviewed list', () => {
    // A JavaScript caller, or a cast, gets past the type; the list still holds.
    const unlisted = 'just this once' as unknown as TenantBypassReason;
    expect(() => withoutTenantScope(unlisted, () => 1)).toThrow(/not a permitted reason/);
    expect(tenantBypassCounts().has(unlisted)).toBe(false);
  });

  it('counts every entry under its reason', () => {
    const before = tenantBypassCounts().get(REASON) ?? 0;
    withoutTenantScope(REASON, () => undefined);
    withoutTenantScope(REASON, () => undefined);
    expect(tenantBypassCounts().get(REASON)).toBe(before + 2);
  });

  it('keeps the reasons unique, so each is one metric label', () => {
    expect(new Set(TENANT_BYPASS_REASONS).size).toBe(TENANT_BYPASS_REASONS.length);
  });
});
