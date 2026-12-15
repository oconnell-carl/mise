const YOUTUBE_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'music.youtube.com',
  'youtu.be',
  'www.youtu.be',
  'youtube-nocookie.com',
  'www.youtube-nocookie.com',
]);

const YOUTUBE_VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;
export const MAX_VIDEO_TIMESTAMP_SEC = 86400;

export function isYouTubeHostname(rawHostname: string): boolean {
  const normalized = rawHostname.trim().toLowerCase().replace(/\.+$/, '');
  return YOUTUBE_HOSTS.has(normalized);
}

export function isValidYouTubeVideoId(raw?: string | null): raw is string {
  return typeof raw === 'string' && YOUTUBE_VIDEO_ID_RE.test(raw);
}

export function parseYouTubeVideoId(rawUrl?: string | null): string | null {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return null;
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return null;
  }

  const host = parsed.hostname.trim().toLowerCase().replace(/\.+$/, '');
  if (!YOUTUBE_HOSTS.has(host)) {
    return null;
  }

  const segments = parsed.pathname.split('/').filter(Boolean);

  if (host === 'youtu.be' || host === 'www.youtu.be') {
    const candidate = segments[0] ?? '';
    return isValidYouTubeVideoId(candidate) ? candidate : null;
  }

  if (parsed.pathname === '/watch' || parsed.pathname === '/watch/') {
    const v = parsed.searchParams.get('v') ?? '';
    return isValidYouTubeVideoId(v) ? v : null;
  }

  if (
    segments.length >= 2 &&
    (segments[0] === 'shorts' || segments[0] === 'embed' || segments[0] === 'live')
  ) {
    const candidate = segments[1] ?? '';
    return isValidYouTubeVideoId(candidate) ? candidate : null;
  }

  return null;
}

export function isYouTubeUrl(rawUrl?: string | null): boolean {
  return parseYouTubeVideoId(rawUrl) !== null;
}

export function canonicalYouTubeWatchUrl(videoId: string): string {
  if (!isValidYouTubeVideoId(videoId)) {
    throw new Error('Invalid YouTube video ID.');
  }
  return `https://www.youtube.com/watch?v=${videoId}`;
}

export function sanitizeVideoTimestampSec(raw: unknown): number | undefined {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return undefined;
  const floored = Math.floor(raw);
  if (floored < 0 || floored > MAX_VIDEO_TIMESTAMP_SEC) return undefined;
  return floored;
}

export function buildYouTubeTimestampUrl(
  sourceUrl: string | undefined,
  timestampSec: number | undefined
): string | null {
  const videoId = parseYouTubeVideoId(sourceUrl);
  const safeSec = sanitizeVideoTimestampSec(timestampSec);
  if (!videoId || safeSec === undefined) return null;
  return `https://www.youtube.com/watch?v=${videoId}&t=${safeSec}s`;
}

export function formatTimestamp(seconds: number): string {
  const safe = sanitizeVideoTimestampSec(seconds) ?? 0;
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  const paddedSecs = String(secs).padStart(2, '0');
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, '0')}:${paddedSecs}`;
  }
  return `${minutes}:${paddedSecs}`;
}

export function parseTimestampToSeconds(raw: string): number | null {
  const trimmed = raw.trim();
  const match = trimmed.match(/^(?:(\d{1,2}):)?(\d{1,2}):(\d{2})$/);
  if (!match) return null;
  const hours = match[1] !== undefined ? Number(match[1]) : 0;
  const minutes = Number(match[2]);
  const seconds = Number(match[3]);
  if (seconds >= 60) return null;
  if (match[1] !== undefined && minutes >= 60) return null;
  const total = hours * 3600 + minutes * 60 + seconds;
  return total <= MAX_VIDEO_TIMESTAMP_SEC ? total : null;
}
