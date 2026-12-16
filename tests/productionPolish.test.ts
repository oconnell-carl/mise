import { describe, it, expect, afterEach, vi } from 'vitest';
import type { Server } from 'node:http';
import { MiseDb } from '../src/server/db.js';
import { createApp, type CreateAppOptions } from '../src/server/app.js';

async function withServer<T>(
  options: CreateAppOptions | undefined,
  run: (baseUrl: string, db: MiseDb) => Promise<T>
): Promise<T> {
  const db = new MiseDb(':memory:');
  const app = createApp(db, options);
  let server: Server | undefined;
  try {
    const baseUrl = await new Promise<string>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server?.address();
        if (addr && typeof addr === 'object') {
          resolve(`http://127.0.0.1:${addr.port}`);
        }
      });
    });
    return await run(baseUrl, db);
  } finally {
    if (server) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
    }
    db.close();
  }
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('Production asset and error polish', () => {
  it('serves /favicon.ico as a non-empty icon response', async () => {
    await withServer(undefined, async (baseUrl) => {
      const res = await fetch(`${baseUrl}/favicon.ico`);
      const bytes = new Uint8Array(await res.arrayBuffer());
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toContain('image/x-icon');
      expect(res.headers.get('cache-control')).toContain('max-age=86400');
      expect(bytes.length).toBeGreaterThan(0);
      expect(bytes[0]).toBe(0);
      expect(bytes[1]).toBe(0);
      expect(bytes[2]).toBe(1);
      expect(bytes[3]).toBe(0);
    });
  });

  it('serves /manifest.webmanifest as valid PWA JSON', async () => {
    await withServer(undefined, async (baseUrl) => {
      const res = await fetch(`${baseUrl}/manifest.webmanifest`);
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toContain('application/manifest+json');
      const manifest = (await res.json()) as {
        name?: string;
        short_name?: string;
        display?: string;
        icons?: Array<{ src?: string }>;
      };
      expect(manifest.name).toBe('mise — Meal Planner');
      expect(manifest.short_name).toBe('mise');
      expect(manifest.display).toBe('standalone');
      expect(manifest.icons?.some((icon) => icon.src === '/favicon.svg')).toBe(true);
    });
  });

  it('hides internal error messages when isProduction is true', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    await withServer({ isProduction: true }, async (baseUrl, db) => {
      vi.spyOn(db, 'getSettings').mockImplementation(() => {
        throw new Error('SQLITE_ERROR: no such table: settings');
      });
      const res = await fetch(`${baseUrl}/api/bootstrap`);
      expect(res.status).toBe(500);
      const body = (await res.json()) as { error?: string };
      expect(body.error).toBe('Internal server error.');
      expect(JSON.stringify(body)).not.toContain('SQLITE_ERROR');
      expect(errorSpy).toHaveBeenCalled();
      const logged = String(errorSpy.mock.calls[0]?.[0] ?? '');
      expect(logged).toContain('SQLITE_ERROR: no such table: settings');
    });
  });

  it('returns internal error messages when isProduction is false', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    await withServer({ isProduction: false }, async (baseUrl, db) => {
      vi.spyOn(db, 'getSettings').mockImplementation(() => {
        throw new Error('SQLITE_ERROR: no such table: settings');
      });
      const res = await fetch(`${baseUrl}/api/bootstrap`);
      expect(res.status).toBe(500);
      const body = (await res.json()) as { error?: string };
      expect(body.error).toBe('SQLITE_ERROR: no such table: settings');
      expect(errorSpy).toHaveBeenCalled();
    });
  });
});
