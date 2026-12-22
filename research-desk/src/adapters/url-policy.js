/** Shared outbound URL policy for user/model supplied URLs (SSRF guard). */
import { lookup } from 'node:dns/promises';
import net from 'node:net';

function ipv4Parts(ip) {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/u.exec(ip);
  if (!m) return null;
  const parts = m.slice(1).map(Number);
  return parts.every((n) => n >= 0 && n <= 255) ? parts : null;
}

function isPrivateIPv4(ip) {
  const p = ipv4Parts(ip);
  if (!p) return false;
  const [a, b] = p;
  return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127)
    || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && b === 168) || (a === 198 && (b === 18 || b === 19)) || a >= 224;
}

function isPrivateIPv6(ip) {
  let s = String(ip).toLowerCase().replace(/^\[|\]$/gu, '').split('%')[0];
  if (s.startsWith('::ffff:')) {
    const tail = s.slice(7);
    if (net.isIPv4(tail)) return isPrivateIPv4(tail);
    if (/^[0-9a-f]{1,4}:[0-9a-f]{1,4}$/u.test(tail)) {
      const [hi, lo] = tail.split(':').map((x) => parseInt(x, 16));
      return isPrivateIPv4(`${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`);
    }
  }
  return s === '::1' || s === '::' || s.startsWith('fc') || s.startsWith('fd') || /^fe[89ab]/u.test(s);
}

function isPrivateHost(host) {
  const h = String(host).toLowerCase().replace(/^\[|\]$/gu, '');
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local')) return true;
  if (net.isIPv4(h)) return isPrivateIPv4(h);
  if (net.isIPv6(h)) return isPrivateIPv6(h);
  return false;
}

/**
 * Validate an HTTP(S) URL and resolve public DNS addresses. Rejects
 * credentials-in-URL, non-http schemes, localhost/private/link-local/metadata
 * literals or names, and any hostname resolving to a private address.
 * Returns the normalized URL string or throws Error with a short code.
 */
export async function assertPublicHttpUrl(raw, { lookupFn = lookup } = {}) {
  let u;
  try { u = new URL(String(raw ?? '').trim()); } catch { throw new Error('invalid-url'); }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('unsupported-url-scheme');
  if (u.username || u.password) throw new Error('credentials-in-url-rejected');
  const host = u.hostname.toLowerCase().replace(/^\[|\]$/gu, '');
  if (host === '') throw new Error('invalid-url');
  if (isPrivateHost(host)) throw new Error('private-address-blocked');
  if (!net.isIP(host)) {
    let addrs;
    try { addrs = await lookupFn(host, { all: true }); } catch { throw new Error('dns-resolution-failed'); }
    if (!Array.isArray(addrs) || addrs.length === 0) throw new Error('dns-resolution-failed');
    if (addrs.some((a) => isPrivateHost(a.address))) throw new Error('private-address-blocked');
  }
  return u.toString();
}

export function isPublicHttpUrlShape(raw) {
  try {
    const u = new URL(String(raw ?? '').trim());
    return (u.protocol === 'http:' || u.protocol === 'https:') && !u.username && !u.password && !isPrivateHost(u.hostname);
  } catch { return false; }
}
