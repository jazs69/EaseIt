/**
 * Which X-Forwarded-For entries the API believes: exactly one hop, and only
 * from a proxy on our own private network.
 *
 * ===========================================================================
 * In production the API is reachable only through Caddy, and the booking
 * site's server talks to it over the Docker network (deploy/docker-compose.yml
 * publishes no API port). So the API's direct peer is always one of our own
 * proxies, on a private address, and the client is the address that proxy
 * wrote last in X-Forwarded-For. Everything to the left of that came from the
 * visitor and can say anything.
 *
 * `trustProxy: true` trusted every hop, so `request.ip` was the LEFT-most
 * entry: a visitor could choose their own rate-limit key by sending the
 * header. A hop count (`trustProxy: 1`) is no fix: Fastify 5 deliberately
 * treats a number as "trust nothing" (it cannot validate the peer), which
 * would make every guest and every member of staff one address sharing one
 * limit.
 *
 * Hence a function: trust hop 0 (the socket peer) when its address is
 * loopback or private, and nothing beyond it. Put a CDN in front of Caddy and
 * this needs a second trusted hop restricted to the CDN's published ranges.
 * ===========================================================================
 */

import { BlockList, isIP } from 'node:net';

const PRIVATE_PEERS = new BlockList();
PRIVATE_PEERS.addSubnet('127.0.0.0', 8, 'ipv4');
PRIVATE_PEERS.addSubnet('10.0.0.0', 8, 'ipv4');
PRIVATE_PEERS.addSubnet('172.16.0.0', 12, 'ipv4');
PRIVATE_PEERS.addSubnet('192.168.0.0', 16, 'ipv4');
PRIVATE_PEERS.addAddress('::1', 'ipv6');
PRIVATE_PEERS.addSubnet('fc00::', 7, 'ipv6');

/** `::ffff:172.18.0.5`, as a dual-stack socket reports IPv4, is IPv4. */
function unmapped(address: string): string {
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(address);
  return mapped?.[1] ?? address;
}

export function isPrivatePeer(address: string): boolean {
  const plain = unmapped(address.trim());
  const family = isIP(plain);
  // Not an IP address at all: not one of ours (and BlockList would throw).
  if (family === 0) return false;
  return PRIVATE_PEERS.check(plain, family === 4 ? 'ipv4' : 'ipv6');
}

/**
 * Fastify's `trustProxy` function: called per address from the socket peer
 * outwards (`hop` 0 is the peer). Trusting only hop 0 means `request.ip` is
 * the peer itself, or the single entry that peer appended.
 */
export function trustImmediatePrivateProxy(address: string, hop: number): boolean {
  return hop === 0 && isPrivatePeer(address);
}
