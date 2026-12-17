import dns from 'node:dns/promises';
import net from 'node:net';

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'metadata.google.internal',
  'metadata',
  'instance-data',
  'grabify.link',
  'iplogger.org',
  '2no.co',
  'yip.su',
]);

const DANGEROUS_URL_EXTENSIONS = [
  '.exe',
  '.msi',
  '.bat',
  '.cmd',
  '.ps1',
  '.sh',
  '.vbs',
  '.scr',
  '.dll',
  '.apk',
  '.dmg',
  '.iso',
  '.jar',
  '.hta',
];

function isPrivateOrReservedIpv4(ip: string): boolean {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a >= 224) return true;
  return false;
}

function isPrivateOrReservedIpv6(ip: string): boolean {
  const clean = ip.toLowerCase().split('%')[0];
  if (clean === '::' || clean === '::1') return true;
  if (clean.startsWith('fe80:') || clean.startsWith('fc') || clean.startsWith('fd')) return true;
  if (clean.startsWith('::ffff:')) {
    const v4Part = clean.slice('::ffff:'.length);
    if (net.isIPv4(v4Part)) {
      return isPrivateOrReservedIpv4(v4Part);
    }
  }
  return false;
}

export function isPrivateOrReservedIp(ip: string): boolean {
  if (net.isIPv4(ip)) return isPrivateOrReservedIpv4(ip);
  if (net.isIPv6(ip)) return isPrivateOrReservedIpv6(ip);
  return true;
}

export interface AssertExternalUrlOptions {
  allowHttp?: boolean;
  skipDnsLookup?: boolean;
}

export async function assertSafeExternalUrl(
  rawUrl: string,
  options: AssertExternalUrlOptions = {}
): Promise<URL> {
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 2048) {
    throw new Error('URL is empty or exceeds maximum length.');
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('Invalid URL format.');
  }

  const allowedProtocols = options.allowHttp === false ? ['https:'] : ['http:', 'https:'];
  if (!allowedProtocols.includes(parsed.protocol)) {
    throw new Error(`Disallowed URL scheme "${parsed.protocol}". Only public HTTP(S) URLs are allowed.`);
  }

  if (parsed.username || parsed.password) {
    throw new Error('URLs with embedded credentials are rejected.');
  }

  const hostname = parsed.hostname.toLowerCase().replace(/\.$/, '');
  if (!hostname) {
    throw new Error('URL must include a valid public hostname.');
  }

  if (
    BLOCKED_HOSTNAMES.has(hostname) ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal') ||
    hostname.endsWith('.arpa') ||
    hostname.endsWith('.onion')
  ) {
    throw new Error(`Blocked internal, darknet, or tracking hostname "${hostname}".`);
  }

  if (hostname.includes('xn--')) {
    throw new Error(`Suspicious punycode/IDN hostname "${hostname}" was blocked for safety.`);
  }

  const lowerPath = parsed.pathname.toLowerCase();
  if (DANGEROUS_URL_EXTENSIONS.some((ext) => lowerPath.endsWith(ext))) {
    throw new Error('Direct links to executable or installer binaries are blocked.');
  }

  if (parsed.port && parsed.port !== '80' && parsed.port !== '443') {
    throw new Error(`Non-standard TCP port "${parsed.port}" is blocked for external URL requests.`);
  }

  const bareHost = hostname.startsWith('[') && hostname.endsWith(']') ? hostname.slice(1, -1) : hostname;
  if (net.isIP(bareHost)) {
    if (isPrivateOrReservedIp(bareHost)) {
      throw new Error(`Blocked private or reserved IP address "${bareHost}".`);
    }
    return parsed;
  }

  if (!hostname.includes('.')) {
    throw new Error(`Single-label hostname "${hostname}" is not permitted for external fetches.`);
  }

  if (!options.skipDnsLookup) {
    let records: Array<{ address: string }>;
    try {
      records = await dns.lookup(hostname, { all: true });
    } catch {
      throw new Error(`Could not resolve public DNS for "${hostname}".`);
    }
    if (!records || records.length === 0) {
      throw new Error(`No DNS records found for "${hostname}".`);
    }
    for (const record of records) {
      if (isPrivateOrReservedIp(record.address)) {
        throw new Error(`Hostname "${hostname}" resolved to restricted IP "${record.address}".`);
      }
    }
  }

  return parsed;
}

export async function fetchSafeExternal(
  rawUrl: string,
  init: RequestInit = {},
  options: AssertExternalUrlOptions & { maxRedirects?: number } = {}
): Promise<Response> {
  const maxRedirects = options.maxRedirects ?? 3;
  let currentUrl = (await assertSafeExternalUrl(rawUrl, options)).toString();

  for (let hop = 0; hop <= maxRedirects; hop++) {
    const res = await fetch(currentUrl, {
      ...init,
      redirect: 'manual',
    });

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      if (!location) {
        return res;
      }
      if (hop === maxRedirects) {
        throw new Error('Too many redirects from external URL.');
      }
      const nextUrl = new URL(location, currentUrl).toString();
      currentUrl = (await assertSafeExternalUrl(nextUrl, options)).toString();
      continue;
    }

    return res;
  }

  throw new Error('External redirect limit reached.');
}

export function sanitizeRelativeRepoPath(rawPath: string): string {
  const trimmed = rawPath.trim();
  if (!trimmed || trimmed.includes('\0') || trimmed.includes('\\')) {
    throw new Error(`Invalid file path "${rawPath}".`);
  }
  if (/^[a-zA-Z]:/.test(trimmed) || trimmed.startsWith('/')) {
    throw new Error(`Absolute paths are not allowed: "${rawPath}".`);
  }
  const segments = trimmed.split('/').filter((s) => s.length > 0);
  if (segments.length === 0) {
    throw new Error('Empty file path.');
  }
  for (const seg of segments) {
    if (seg === '.' || seg === '..') {
      throw new Error(`Path traversal segment "${seg}" is not allowed in "${rawPath}".`);
    }
  }
  return segments.join('/');
}
