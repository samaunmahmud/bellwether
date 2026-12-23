import { isIPv6 } from 'node:net';

/** The first 64 bits of an IPv6 address: one home or server usually has all the addresses under them. */
function ipv6Network(address: string): string {
  const [head = '', tail] = address.split('%')[0]!.split('::');
  const groups = head ? head.split(':') : [];
  if (tail !== undefined) {
    const end = tail ? tail.split(':') : [];
    while (groups.length + end.length < 8) groups.push('0');
    groups.push(...end);
  }
  return `${groups
    .slice(0, 4)
    .map((g) => parseInt(g, 16).toString(16))
    .join(':')}::/64`;
}

/**
 * Where a request came from, for rate limits (A107).
 *
 * Each proxy adds the address it was called from to the end of X-Forwarded-For, and a visitor can
 * put anything at the start. So only the entry added by the outermost proxy we run is believed:
 * `trustedProxies` from the end. With none, the header is ignored.
 */
export function clientAddress(
  forwardedFor: string | null,
  socketAddress: string | undefined,
  trustedProxies: number,
): string {
  const forwarded = (forwardedFor ?? '')
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);
  const claimed = trustedProxies > 0 ? forwarded.at(-trustedProxies) : undefined;
  const address = (claimed ?? socketAddress ?? 'unknown').replace(/^::ffff:(?=\d+\.)/i, '');
  return isIPv6(address) ? ipv6Network(address) : address;
}
