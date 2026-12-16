import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp, shouldTrustProxy } from '../src/server/app.js';
import { MiseDb } from '../src/server/db.js';
import {
  DEFAULT_SERVER_PORT,
  registerGracefulShutdown,
  resolveServerHost,
  resolveServerPort,
  type ShutdownDatabase,
  type ShutdownServer,
} from '../src/server/index.js';

const REPO_ROOT = path.resolve(import.meta.dirname, '..');

async function reserveEphemeralPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.unref();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const addr = probe.address() as AddressInfo;
      const freePort = addr.port;
      probe.close((err) => (err ? reject(err) : resolve(freePort)));
    });
  });
}

describe('Railway runtime helpers', () => {
  describe('resolveServerHost', () => {
    it('defaults to 127.0.0.1 in local development', () => {
      expect(resolveServerHost({})).toBe('127.0.0.1');
      expect(resolveServerHost({ NODE_ENV: 'development' })).toBe('127.0.0.1');
      expect(resolveServerHost({ NODE_ENV: 'test' })).toBe('127.0.0.1');
      expect(resolveServerHost({ RAILWAY_ENVIRONMENT: '   ' })).toBe('127.0.0.1');
    });

    it('defaults to 0.0.0.0 when NODE_ENV is production or RAILWAY_ENVIRONMENT is set', () => {
      expect(resolveServerHost({ NODE_ENV: 'production' })).toBe('0.0.0.0');
      expect(resolveServerHost({ RAILWAY_ENVIRONMENT: 'production' })).toBe('0.0.0.0');
      expect(resolveServerHost({ NODE_ENV: 'development', RAILWAY_ENVIRONMENT: 'staging' })).toBe('0.0.0.0');
    });

    it('always honors explicit HOST over environment defaults', () => {
      expect(resolveServerHost({ HOST: '127.0.0.1', NODE_ENV: 'production' })).toBe('127.0.0.1');
      expect(resolveServerHost({ HOST: '127.0.0.1', RAILWAY_ENVIRONMENT: 'production' })).toBe('127.0.0.1');
      expect(resolveServerHost({ HOST: ' ::1 ' })).toBe('::1');
      expect(resolveServerHost({ HOST: '   ', NODE_ENV: 'production' })).toBe('0.0.0.0');
    });
  });

  describe('resolveServerPort', () => {
    it('returns default port when PORT is unset or blank and parses valid integers', () => {
      expect(resolveServerPort({})).toBe(DEFAULT_SERVER_PORT);
      expect(resolveServerPort({ PORT: '   ' })).toBe(DEFAULT_SERVER_PORT);
      expect(resolveServerPort({ PORT: '8080' })).toBe(8080);
      expect(resolveServerPort({ PORT: '0' })).toBe(0);
    });

    it('throws on invalid PORT values', () => {
      expect(() => resolveServerPort({ PORT: 'abc' })).toThrow(/Invalid PORT/);
      expect(() => resolveServerPort({ PORT: '-1' })).toThrow(/Invalid PORT/);
      expect(() => resolveServerPort({ PORT: '70000' })).toThrow(/Invalid PORT/);
      expect(() => resolveServerPort({ PORT: '3847.5' })).toThrow(/Invalid PORT/);
    });
  });

  describe('shouldTrustProxy and Express trust proxy configuration', () => {
    const originalNodeEnv = process.env.NODE_ENV;
    const originalRailwayEnv = process.env.RAILWAY_ENVIRONMENT;

    afterEach(() => {
      if (originalNodeEnv === undefined) {
        delete process.env.NODE_ENV;
      } else {
        process.env.NODE_ENV = originalNodeEnv;
      }
      if (originalRailwayEnv === undefined) {
        delete process.env.RAILWAY_ENVIRONMENT;
      } else {
        process.env.RAILWAY_ENVIRONMENT = originalRailwayEnv;
      }
    });

    it('detects reverse-proxy environments accurately', () => {
      expect(shouldTrustProxy({})).toBe(false);
      expect(shouldTrustProxy({ NODE_ENV: 'development' })).toBe(false);
      expect(shouldTrustProxy({ NODE_ENV: 'production' })).toBe(true);
      expect(shouldTrustProxy({ RAILWAY_ENVIRONMENT: 'production' })).toBe(true);
      expect(shouldTrustProxy({ RAILWAY_ENVIRONMENT: '  ' })).toBe(false);
    });

    it('enables trust proxy = 1 when NODE_ENV=production or RAILWAY_ENVIRONMENT is set', () => {
      const db = new MiseDb(':memory:');
      try {
        delete process.env.NODE_ENV;
        delete process.env.RAILWAY_ENVIRONMENT;
        expect(createApp(db).get('trust proxy')).toBe(false);

        process.env.NODE_ENV = 'production';
        expect(createApp(db).get('trust proxy')).toBe(1);

        expect(createApp(db, { trustProxy: false }).get('trust proxy')).toBe(false);

        delete process.env.NODE_ENV;
        process.env.RAILWAY_ENVIRONMENT = 'production';
        expect(createApp(db).get('trust proxy')).toBe(1);
      } finally {
        db.close();
      }
    });

    it('respects X-Forwarded-Proto and X-Forwarded-For when trust proxy is enabled', async () => {
      const db = new MiseDb(':memory:');
      const app = createApp(db, { trustProxy: 1 });
      app.get('/api/test-proxy-probe', (req, res) => {
        res.json({ secure: req.secure, protocol: req.protocol, ip: req.ip });
      });

      const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
        const s = app.listen(0, '127.0.0.1', () => resolve(s));
      });

      try {
        const addr = server.address() as AddressInfo;
        const res = await fetch(`http://127.0.0.1:${addr.port}/api/test-proxy-probe`, {
          headers: {
            'X-Forwarded-Proto': 'https',
            'X-Forwarded-For': '203.0.113.42',
          },
        });
        expect(res.status).toBe(200);
        const body = (await res.json()) as { secure: boolean; protocol: string; ip: string };
        expect(body.secure).toBe(true);
        expect(body.protocol).toBe('https');
        expect(body.ip).toBe('203.0.113.42');
      } finally {
        await new Promise<void>((resolve) => server.close(() => resolve()));
        db.close();
      }
    });
  });

  describe('GET /api/health and MiseDb lifecycle', () => {
    it('returns 200 with db ok when open and 503 with db error once closed', async () => {
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mise-health-'));
      const dbPath = path.join(tmpDir, 'mise.db');
      const db = new MiseDb(dbPath);
      const app = createApp(db);

      const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
        const s = app.listen(0, '127.0.0.1', () => resolve(s));
      });

      try {
        const addr = server.address() as AddressInfo;
        const baseUrl = `http://127.0.0.1:${addr.port}`;

        const okRes = await fetch(`${baseUrl}/api/health`);
        expect(okRes.status).toBe(200);
        expect(okRes.headers.get('cache-control')).toBe('no-store');
        const okBody = (await okRes.json()) as {
          ok: boolean;
          app: string;
          db: string;
          timestamp: string;
        };
        expect(okBody.ok).toBe(true);
        expect(okBody.app).toBe('mise');
        expect(okBody.db).toBe('ok');
        expect(Number.isNaN(Date.parse(okBody.timestamp))).toBe(false);

        db.checkpointAndClose();
        expect(db.ping()).toBe(false);

        const failRes = await fetch(`${baseUrl}/api/health`);
        expect(failRes.status).toBe(503);
        expect(failRes.headers.get('cache-control')).toBe('no-store');
        const failBody = (await failRes.json()) as {
          ok: boolean;
          app: string;
          db: string;
          timestamp: string;
        };
        expect(failBody.ok).toBe(false);
        expect(failBody.app).toBe('mise');
        expect(failBody.db).toBe('error');
        expect(Number.isNaN(Date.parse(failBody.timestamp))).toBe(false);
      } finally {
        await new Promise<void>((resolve) => server.close(() => resolve()));
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
    });

    it('returns 503 if db.ping throws unexpectedly', async () => {
      const db = new MiseDb(':memory:');
      const pingSpy = vi.spyOn(db, 'ping').mockImplementation(() => {
        throw new Error('simulated sqlite failure');
      });
      const app = createApp(db);
      const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
        const s = app.listen(0, '127.0.0.1', () => resolve(s));
      });

      try {
        const addr = server.address() as AddressInfo;
        const res = await fetch(`http://127.0.0.1:${addr.port}/api/health`);
        expect(res.status).toBe(503);
        const body = (await res.json()) as { ok: boolean; app: string; db: string };
        expect(body.ok).toBe(false);
        expect(body.app).toBe('mise');
        expect(body.db).toBe('error');
      } finally {
        pingSpy.mockRestore();
        await new Promise<void>((resolve) => server.close(() => resolve()));
        db.close();
      }
    });

    it('checkpoints WAL writes cleanly on checkpointAndClose', () => {
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mise-wal-'));
      const dbPath = path.join(tmpDir, 'mise.db');
      try {
        const db = new MiseDb(dbPath);
        expect(db.ping()).toBe(true);
        const current = db.getSettings();
        db.saveSettings({ ...current, weeklyBudgetEur: 123.45 });
        db.checkpointAndClose();
        expect(db.ping()).toBe(false);

        const reopened = new MiseDb(dbPath);
        try {
          expect(reopened.ping()).toBe(true);
          expect(reopened.getSettings().weeklyBudgetEur).toBe(123.45);
        } finally {
          reopened.checkpointAndClose();
        }
      } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
    });
  });

  describe('registerGracefulShutdown', () => {
    it('drains server, checkpoints DB, exits 0 on SIGTERM, and deduplicates repeated signals', async () => {
      const emitter = new EventEmitter();
      const closeIdleConnections = vi.fn();
      const closeAllConnections = vi.fn();
      const close = vi.fn((cb: (err?: Error) => void) => {
        cb();
      });
      const checkpointAndClose = vi.fn();
      const onExit = vi.fn();
      const logger = { log: vi.fn(), error: vi.fn() };

      const fakeServer: ShutdownServer = {
        close,
        closeIdleConnections,
        closeAllConnections,
      };
      const fakeDb: ShutdownDatabase = { checkpointAndClose };

      const controller = registerGracefulShutdown(fakeServer, fakeDb, {
        drainTimeoutMs: 500,
        onExit,
        logger,
        signalTarget: emitter,
      });

      const first = controller.shutdown('SIGTERM');
      const second = controller.shutdown('SIGINT');
      expect(second).toBe(first);

      const code = await first;
      expect(code).toBe(0);
      expect(close).toHaveBeenCalledTimes(1);
      expect(closeIdleConnections).toHaveBeenCalledTimes(1);
      expect(closeAllConnections).not.toHaveBeenCalled();
      expect(checkpointAndClose).toHaveBeenCalledTimes(1);
      expect(onExit).toHaveBeenCalledWith(0);

      controller.unregister();
    });

    it('forces remaining connections closed and exits 1 when drain timeout expires', async () => {
      const emitter = new EventEmitter();
      const closeIdleConnections = vi.fn();
      const closeAllConnections = vi.fn();
      const close = vi.fn((_cb: (err?: Error) => void) => {});
      const checkpointAndClose = vi.fn();
      const onExit = vi.fn();
      const logger = { log: vi.fn(), error: vi.fn() };

      const controller = registerGracefulShutdown(
        { close, closeIdleConnections, closeAllConnections },
        { checkpointAndClose },
        {
          drainTimeoutMs: 30,
          onExit,
          logger,
          signalTarget: emitter,
        }
      );

      const code = await controller.shutdown('SIGTERM');
      expect(code).toBe(1);
      expect(closeAllConnections).toHaveBeenCalledTimes(1);
      expect(checkpointAndClose).toHaveBeenCalledTimes(1);
      expect(onExit).toHaveBeenCalledWith(1);
      expect(logger.error).toHaveBeenCalled();

      controller.unregister();
    });

    it('exits 1 when DB checkpointAndClose throws', async () => {
      const emitter = new EventEmitter();
      const onExit = vi.fn();
      const logger = { log: vi.fn(), error: vi.fn() };

      const controller = registerGracefulShutdown(
        { close: (cb) => cb() },
        {
          checkpointAndClose: () => {
            throw new Error('disk full');
          },
        },
        {
          drainTimeoutMs: 500,
          onExit,
          logger,
          signalTarget: emitter,
        }
      );

      const code = await controller.shutdown('SIGINT');
      expect(code).toBe(1);
      expect(onExit).toHaveBeenCalledWith(1);
      expect(logger.error).toHaveBeenCalled();

      controller.unregister();
    });

    it('listens to SIGTERM/SIGINT on signalTarget and cleans up listeners on unregister', async () => {
      const emitter = new EventEmitter();
      const onExit = vi.fn();
      const logger = { log: vi.fn(), error: vi.fn() };
      const checkpointAndClose = vi.fn();

      const controller = registerGracefulShutdown(
        { close: (cb) => cb() },
        { checkpointAndClose },
        {
          drainTimeoutMs: 500,
          onExit,
          logger,
          signalTarget: emitter,
        }
      );

      expect(emitter.listenerCount('SIGTERM')).toBe(1);
      expect(emitter.listenerCount('SIGINT')).toBe(1);

      emitter.emit('SIGINT');
      await delay(20);
      expect(checkpointAndClose).toHaveBeenCalledTimes(1);
      expect(onExit).toHaveBeenCalledWith(0);

      controller.unregister();
      expect(emitter.listenerCount('SIGTERM')).toBe(0);
      expect(emitter.listenerCount('SIGINT')).toBe(0);
    });

    it('boots production entrypoint via node --import tsx and exits 0 on SIGTERM', async () => {
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mise-proc-'));
      const dbPath = path.join(tmpDir, 'mise.db');
      const port = await reserveEphemeralPort();
      const serverEntry = path.join(REPO_ROOT, 'src/server/index.ts');

      const child = spawn(process.execPath, ['--import', 'tsx', serverEntry], {
        cwd: REPO_ROOT,
        env: {
          PATH: process.env.PATH ?? '',
          HOME: tmpDir,
          NODE_ENV: 'production',
          HOST: '127.0.0.1',
          PORT: String(port),
          MISE_DB_PATH: dbPath,
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      });

      let stderr = '';
      child.stderr.on('data', (chunk: Buffer) => {
        stderr += chunk.toString('utf8');
      });

      try {
        const deadline = Date.now() + 10_000;
        let healthy = false;
        while (Date.now() < deadline) {
          if (child.exitCode !== null) {
            throw new Error(`Server exited early (${child.exitCode}): ${stderr}`);
          }
          try {
            const res = await fetch(`http://127.0.0.1:${port}/api/health`, {
              signal: AbortSignal.timeout(1000),
            });
            if (res.status === 200) {
              const payload = (await res.json()) as { ok: boolean; db: string };
              if (payload.ok && payload.db === 'ok') {
                healthy = true;
                break;
              }
            }
          } catch {
            await delay(100);
          }
        }
        expect(healthy).toBe(true);

        const exitCode = await new Promise<number | null>((resolve) => {
          child.once('exit', (code) => resolve(code));
          child.kill('SIGTERM');
        });
        expect(exitCode).toBe(0);
      } finally {
        if (child.exitCode === null) {
          child.kill('SIGKILL');
        }
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
    }, 15_000);
  });

  describe('Production packaging files', () => {
    it('defines valid railway.json with Dockerfile builder, healthcheck, and restart policy', () => {
      const raw = fs.readFileSync(path.join(REPO_ROOT, 'railway.json'), 'utf8');
      const config = JSON.parse(raw) as {
        build?: { builder?: string; dockerfilePath?: string };
        deploy?: { healthcheckPath?: string; restartPolicyType?: string };
      };
      expect(config.build?.builder).toBe('DOCKERFILE');
      expect(config.build?.dockerfilePath).toBe('Dockerfile');
      expect(config.deploy?.healthcheckPath).toBe('/api/health');
      expect(config.deploy?.restartPolicyType).toBe('ON_FAILURE');
    });

    it('defines a non-root Node 22 slim Dockerfile that builds the client and exposes 3847', () => {
      const dockerfile = fs.readFileSync(path.join(REPO_ROOT, 'Dockerfile'), 'utf8');
      expect(dockerfile).toMatch(/^FROM node:22-slim/m);
      expect(dockerfile).toMatch(/RUN npm ci\b/);
      expect(dockerfile).toMatch(/RUN npm run build\b/);
      expect(dockerfile).toMatch(/^USER node$/m);
      expect(dockerfile).toMatch(/^EXPOSE 3847$/m);
      expect(dockerfile).toContain('MISE_DB_PATH=/data/mise.db');
      expect(dockerfile).toContain('PORT=3847');
    });

    it('excludes local data, secrets, and build artifacts in .dockerignore', () => {
      const ignoreEntries = new Set(
        fs
          .readFileSync(path.join(REPO_ROOT, '.dockerignore'), 'utf8')
          .split(/\r?\n/)
          .map((line) => line.trim())
          .filter(Boolean)
      );
      expect(ignoreEntries.has('node_modules')).toBe(true);
      expect(ignoreEntries.has('data')).toBe(true);
      expect(ignoreEntries.has('.env')).toBe(true);
      expect(ignoreEntries.has('.env.*')).toBe(true);
      expect(ignoreEntries.has('.git')).toBe(true);
    });
  });
});
