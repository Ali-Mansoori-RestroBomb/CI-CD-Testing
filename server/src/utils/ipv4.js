/**
 * Strict dotted-quad IPv4 validation.
 *
 * "Strict" means: exactly four dot-separated decimal octets, each 0-255, no
 * leading zeros (WHATWG URL parsing can read a leading-zero octet like "010"
 * as octal and resolve a different host than the one that was validated),
 * no surrounding or embedded whitespace, and nothing else in the string —
 * not a hostname, not userinfo/credentials, not a port, not a path.
 *
 * This exists because `lanAddresses` values end up interpolated straight
 * into a URL that a browser navigates to (`location.assign`). A value that
 * merely LOOKS like it starts with an IP (e.g. "192.168.1.1@evil.com") is
 * not safe to treat as one — it is a different host with the IP riding
 * along as userinfo.
 */
const OCTET = '(25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]?\\d)';
const IPV4_RE = new RegExp(`^${OCTET}(\\.${OCTET}){3}$`);

export function isStrictIpv4(value) {
  if (typeof value !== 'string') return false;
  return IPV4_RE.test(value);
}
