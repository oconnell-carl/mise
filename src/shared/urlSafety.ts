export const LOCAL_RECIPE_IMAGE_RE =
  /^\/api\/recipe-images\/[a-z0-9-]+\.(jpg|jpeg|png|webp)(\?v=[0-9]+)?$/;

const IPV4_DOTTED_RE =
  /^(0|[1-9]\d{0,2})\.(0|[1-9]\d{0,2})\.(0|[1-9]\d{0,2})\.(0|[1-9]\d{0,2})$/;
const IPV4_NUMBER_LABEL_RE = /^(?:\d+|0x[0-9a-f]*)$/;
const IPV6_HEX_WORD_RE = /^[0-9a-f]{1,4}$/;

export function isLocalRecipeImagePath(raw: string): boolean {
  return LOCAL_RECIPE_IMAGE_RE.test(raw);
}

export function unwrapHostname(rawHostname: string): string {
  return rawHostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
}

export function normalizeHostname(rawHostname: string): string {
  return unwrapHostname(rawHostname).replace(/\.+$/, '');
}

function parseIpv4Octets(host: string): [number, number, number, number] | null {
  const match = IPV4_DOTTED_RE.exec(host);
  if (!match) return null;
  const a = Number(match[1]);
  const b = Number(match[2]);
  const c = Number(match[3]);
  const d = Number(match[4]);
  if (a > 255 || b > 255 || c > 255 || d > 255) return null;
  return [a, b, c, d];
}

function isBlockedIpv4Octets(a: number, b: number): boolean {
  if (a === 0 || a === 10 || a === 127 || a >= 224) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  return false;
}

function parseIpv6Segment(segment: string, allowIpv4Tail: boolean): number[] | null {
  if (!segment) return [];
  const tokens = segment.split(':');
  const words: number[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]!;
    if (allowIpv4Tail && i === tokens.length - 1 && token.includes('.')) {
      const octets = parseIpv4Octets(token);
      if (!octets) return null;
      words.push((octets[0] << 8) | octets[1], (octets[2] << 8) | octets[3]);
      continue;
    }
    if (!IPV6_HEX_WORD_RE.test(token)) return null;
    words.push(Number.parseInt(token, 16));
  }
  return words;
}

function parseIpv6Words(rawHost: string): number[] | null {
  const host = rawHost.toLowerCase();
  if (!host.includes(':') || host.includes('%')) return null;
  const parts = host.split('::');
  if (parts.length > 2) return null;
  if (parts.length === 1) {
    const words = parseIpv6Segment(parts[0]!, true);
    return words && words.length === 8 ? words : null;
  }
  const left = parseIpv6Segment(parts[0]!, false);
  const right = parseIpv6Segment(parts[1]!, true);
  if (!left || !right) return null;
  const missing = 8 - (left.length + right.length);
  if (missing < 1) return null;
  return [...left, ...Array<number>(missing).fill(0), ...right];
}

function isBlockedIpv4Word(word: number): boolean {
  return isBlockedIpv4Octets((word >> 8) & 0xff, word & 0xff);
}

function hasZeroWords(words: number[], endExclusive: number): boolean {
  for (let i = 0; i < endExclusive; i++) {
    if (words[i] !== 0) return false;
  }
  return true;
}

function isIpv4TailEmbeddedIpv6(words: number[]): boolean {
  if (hasZeroWords(words, 6)) return true;
  if (hasZeroWords(words, 5) && words[5] === 0xffff) return true;
  if (hasZeroWords(words, 4) && words[4] === 0xffff && words[5] === 0) return true;
  return (
    words[0] === 0x0064 &&
    words[1] === 0xff9b &&
    words[2] === 0 &&
    words[3] === 0 &&
    words[4] === 0 &&
    words[5] === 0
  );
}

function isBlockedTeredoWords(words: number[]): boolean {
  if (words[0] !== 0x2001 || words[1] !== 0) return false;
  const serverIpv4High = words[2]!;
  const clientIpv4High = words[6]! ^ 0xffff;
  return isBlockedIpv4Word(serverIpv4High) || isBlockedIpv4Word(clientIpv4High);
}

function isBlockedIpv6Words(words: number[]): boolean {
  const w0 = words[0]!;
  const w1 = words[1]!;
  const w2 = words[2]!;
  const w6 = words[6]!;
  const w7 = words[7]!;

  if (hasZeroWords(words, 6) && w6 === 0 && (w7 === 0 || w7 === 1)) {
    return true;
  }

  if (isIpv4TailEmbeddedIpv6(words)) {
    return isBlockedIpv4Word(w6);
  }

  if (w0 === 0x0064 && w1 === 0xff9b && w2 === 0x0001) return true;
  if (w0 === 0x2002 && isBlockedIpv4Word(w1)) return true;
  if (isBlockedTeredoWords(words)) return true;

  if ((w0 & 0xfe00) === 0xfc00) return true;
  if ((w0 & 0xffc0) === 0xfe80) return true;
  if ((w0 & 0xffc0) === 0xfec0) return true;
  if ((w0 & 0xff00) === 0xff00) return true;
  return false;
}

export function detectIpFamily(rawHost: string): 4 | 6 | 0 {
  const trimmed = rawHost.trim();
  if (!trimmed) return 0;
  if (parseIpv4Octets(trimmed) !== null) return 4;
  if (parseIpv6Words(trimmed) !== null) return 6;
  return 0;
}

export function isBlockedIp(ip: string): boolean {
  const trimmed = ip.trim();
  if (!trimmed) return true;
  const ipv4 = parseIpv4Octets(trimmed);
  if (ipv4) {
    return isBlockedIpv4Octets(ipv4[0], ipv4[1]);
  }
  const ipv6 = parseIpv6Words(trimmed);
  if (ipv6) {
    return isBlockedIpv6Words(ipv6);
  }
  return true;
}

export function isBlockedHostname(rawHostname: string): boolean {
  const host = normalizeHostname(rawHostname);
  return (
    !host ||
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.localdomain') ||
    host.endsWith('.lan') ||
    host.endsWith('.home.arpa') ||
    host.endsWith('.internal') ||
    host.endsWith('.ts.net')
  );
}

function endsInIpv4NumberLabel(host: string): boolean {
  const lastDot = host.lastIndexOf('.');
  const lastLabel = lastDot === -1 ? host : host.slice(lastDot + 1);
  return IPV4_NUMBER_LABEL_RE.test(lastLabel);
}

export function isBlockedExternalHost(rawHostname: string): boolean {
  const unwrapped = unwrapHostname(rawHostname);
  const host = unwrapped.replace(/\.+$/, '');
  if (!host) return true;

  if (unwrapped.includes(':')) {
    return isBlockedIp(unwrapped);
  }

  if (!host.includes('.') || isBlockedHostname(host)) {
    return true;
  }

  const ipv4Octets = parseIpv4Octets(host);
  if (ipv4Octets) {
    return isBlockedIpv4Octets(ipv4Octets[0], ipv4Octets[1]);
  }

  if (endsInIpv4NumberLabel(host)) {
    return true;
  }

  return false;
}

export interface SanitizePublicHttpUrlOptions {
  allowLocalAsset?: boolean;
}

export function sanitizePublicHttpUrl(
  raw?: string | null,
  options?: SanitizePublicHttpUrlOptions
): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (options?.allowLocalAsset && LOCAL_RECIPE_IMAGE_RE.test(trimmed)) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    if (isBlockedExternalHost(parsed.hostname)) {
      return null;
    }
    parsed.username = '';
    parsed.password = '';
    return parsed.toString();
  } catch {
    return null;
  }
}
