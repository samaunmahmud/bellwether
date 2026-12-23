import { describe, expect, it } from 'vitest';
import { clientAddress } from '../src/auth/clientAddress';

describe('clientAddress (A107)', () => {
  it('uses the connection and ignores the header when there is no proxy of ours', () => {
    expect(clientAddress('1.1.1.1', '203.0.113.9', 0)).toBe('203.0.113.9');
  });

  it('believes only the entry our own proxy added', () => {
    expect(clientAddress('6.6.6.6, 203.0.113.9', '10.0.0.2', 1)).toBe('203.0.113.9');
    expect(clientAddress('6.6.6.6, 203.0.113.9, 10.0.0.1', '10.0.0.2', 2)).toBe('203.0.113.9');
  });

  it('falls back to the connection when the header is missing or too short', () => {
    expect(clientAddress(null, '10.0.0.2', 1)).toBe('10.0.0.2');
    expect(clientAddress('203.0.113.9', '10.0.0.2', 2)).toBe('10.0.0.2');
    expect(clientAddress(null, undefined, 0)).toBe('unknown');
  });

  it('reads IPv4 written as IPv6, and groups IPv6 by its /64 network', () => {
    expect(clientAddress(null, '::ffff:203.0.113.9', 0)).toBe('203.0.113.9');
    expect(clientAddress(null, '2001:db8:0:7:1:2:3:4', 0)).toBe('2001:db8:0:7::/64');
    expect(clientAddress(null, '2001:db8:0:7::9', 0)).toBe('2001:db8:0:7::/64');
    expect(clientAddress(null, '2001:db8::1', 0)).toBe('2001:db8:0:0::/64');
    expect(clientAddress(null, '::1', 0)).toBe('0:0:0:0::/64');
  });
});
