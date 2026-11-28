import { describe, expect, it } from 'vitest';

import { isPrivatePeer, trustImmediatePrivateProxy } from './trust-proxy.js';

describe('isPrivatePeer', () => {
  it.each([
    '127.0.0.1',
    '10.1.2.3',
    '172.16.0.1',
    '172.18.0.5',
    '172.31.255.254',
    '192.168.1.10',
    '::1',
    'fd12:3456::1',
    '::ffff:172.18.0.5',
    '::FFFF:127.0.0.1',
  ])('trusts %s', (address) => {
    expect(isPrivatePeer(address)).toBe(true);
  });

  it.each([
    '203.0.113.7',
    '8.8.8.8',
    '172.15.255.255',
    '172.32.0.1',
    '2001:db8::1',
    '::ffff:203.0.113.7',
    '',
    'unknown',
    '10.0.0.1, 203.0.113.7',
  ])('does not trust %s', (address) => {
    expect(isPrivatePeer(address)).toBe(false);
  });
});

describe('trustImmediatePrivateProxy', () => {
  it('trusts only the socket peer, and only a private one', () => {
    expect(trustImmediatePrivateProxy('172.18.0.5', 0)).toBe(true);
    expect(trustImmediatePrivateProxy('203.0.113.7', 0)).toBe(false);
    // A private address further out came from the X-Forwarded-For chain,
    // which the visitor can write: never trusted.
    expect(trustImmediatePrivateProxy('10.0.0.1', 1)).toBe(false);
    expect(trustImmediatePrivateProxy('172.18.0.5', 2)).toBe(false);
  });
});
