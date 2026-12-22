import dns from 'node:dns/promises';
import net, { type LookupFunction } from 'node:net';
import { Agent } from 'undici';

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

const reservedIpv4 = new net.BlockList();
for (const [prefix, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24],
  ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16],
  ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24],
  ['224.0.0.0', 3],
] as const) {
  reservedIpv4.addSubnet(prefix, bits);
}
const globalIpv6 = new net.BlockList();
globalIpv6.addSubnet('2000::', 3, 'ipv6');
const reservedIpv6 = new net.BlockList();
for (const [prefix, bits] of [
  ['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20],
] as const) {
  reservedIpv6.addSubnet(prefix, bits, 'ipv6');
}

export function isPrivateOrReservedIp(ip: string): boolean {
  if (net.isIPv4(ip)) return reservedIpv4.check(ip);
  if (net.isIPv6(ip)) return !globalIpv6.check(ip, 'ipv6') || reservedIpv6.check(ip, 'ipv6');
  return true;
}

async function lookupPublicDns(hostname: string): Promise<Array<{ address: string; family: number }>> {
  const records = await dns.lookup(hostname, { all: true });
  if (records.length === 0 || records.some(({ address }) => isPrivateOrReservedIp(address))) {
    throw new Error('External hostname has no usable public DNS records.');
  }
  return records;
}

// Apply the policy to the addresses the connection actually uses.
const lookup: LookupFunction = (hostname, options, callback) => {
  void lookupPublicDns(hostname).then((records) => {
    const usable = options.family ? records.filter(({ family }) => family === options.family) : records;
    if (usable.length === 0) return callback(new Error('No public address in the requested family.'), '', 0);
    if (options.all) return callback(null, usable);
    const { address, family } = usable[0];
    callback(null, address, family);
  }, (error: NodeJS.ErrnoException) => callback(error, '', 0));
};
const externalDispatcher = new Agent({ connect: { lookup }, connections: 4 });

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

  if (!options.skipDnsLookup) await lookupPublicDns(parsed.hostname);

  return parsed;
}

interface ExternalFetchOptions {
  allowHttp?: boolean;
  maxRedirects?: number;
  allowUrl?: (url: URL) => boolean;
}

export async function fetchSafeExternal(
  rawUrl: string,
  init: RequestInit = {},
  options: ExternalFetchOptions = {}
): Promise<Response> {
  const maxRedirects = options.maxRedirects ?? 3;
  // DNS is checked by the dispatcher, including on new sockets to a previously seen host.
  const parse = async (raw: string) => {
    const url = await assertSafeExternalUrl(raw, { allowHttp: options.allowHttp, skipDnsLookup: true });
    if (options.allowUrl && !options.allowUrl(url)) throw new Error('External URL is outside the allowed destination.');
    return url;
  };
  let currentUrl = await parse(rawUrl);
  const request: RequestInit & { dispatcher: Agent } = { ...init, dispatcher: externalDispatcher, redirect: 'manual' };

  for (let hop = 0; ; hop++) {
    const res = await fetch(currentUrl, request);
    const location = res.headers.get('location');
    if (![301, 302, 303, 307, 308].includes(res.status) || !location) return res;

    await res.body?.cancel();
    if (hop >= maxRedirects) throw new Error('Too many redirects from external URL.');
    const nextUrl = await parse(new URL(location, currentUrl).href);
    if (nextUrl.origin !== currentUrl.origin) {
      const headers = new Headers(request.headers);
      if (request.body != null || headers.has('authorization') || headers.has('cookie') || headers.has('proxy-authorization')) {
        throw new Error('Credentialed external requests cannot follow cross-origin redirects.');
      }
    }
    currentUrl = nextUrl;
  }
}

export async function readBoundedBody(response: Response, maxBytes: number): Promise<Buffer> {
  const reader = response.body?.getReader();
  if (!reader) return Buffer.alloc(0);
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    if (Number(response.headers.get('content-length')) > maxBytes) {
      throw new Error('External response exceeds size limit.');
    }
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return Buffer.concat(chunks, size);
      size += value.byteLength;
      if (size > maxBytes) throw new Error('External response exceeds size limit.');
      chunks.push(value);
    }
  } finally {
    await reader.cancel();
    reader.releaseLock();
  }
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
