import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { expect, test as base } from '@playwright/test';

export interface AppServerHandle {
  baseUrl: string;
  dbPath: string;
}

export interface CustomServerOptions {
  authRequired?: boolean;
  inviteCode?: string;
}

interface RunningAppServer extends AppServerHandle {
  stop: () => Promise<void>;
}

const REPO_ROOT = path.resolve(import.meta.dirname, '..');
const SERVER_ENTRY = path.join(REPO_ROOT, 'src/server/index.ts');
const REAL_DB_PATH = path.resolve(REPO_ROOT, 'data/mise.db');

async function allocateEphemeralPort(): Promise<number> {
  return new Promise<number>((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (!address || typeof address === 'string') {
        server.close(() => reject(new Error('Could not resolve ephemeral port')));
        return;
      }
      const { port } = address;
      server.close((closeErr) => {
        if (closeErr) {
          reject(closeErr);
          return;
        }
        resolve(port);
      });
    });
  });
}

function isLocalBrowserUrl(rawUrl: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }
  if (parsed.protocol === 'data:' || parsed.protocol === 'blob:' || parsed.protocol === 'about:') {
    return true;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return false;
  }
  return (
    parsed.hostname === '127.0.0.1' ||
    parsed.hostname === 'localhost' ||
    parsed.hostname === '[::1]'
  );
}

async function waitForHealth(
  baseUrl: string,
  child: ChildProcess,
  getLogs: () => string,
  timeoutMs = 15_000
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (child.exitCode !== null || child.signalCode !== null) {
      throw new Error(
        `mise server exited prematurely (code=${String(child.exitCode)}, signal=${String(child.signalCode)})\n${getLogs()}`
      );
    }
    try {
      const res = await fetch(`${baseUrl}/api/health`, {
        signal: AbortSignal.timeout(1_000),
      });
      if (res.ok) {
        return;
      }
    } catch {
      await delay(100);
      continue;
    }
    await delay(100);
  }
  throw new Error(`Timed out waiting for mise server at ${baseUrl}\n${getLogs()}`);
}

async function stopServer(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) {
    return;
  }
  const exited = new Promise<void>((resolve) => {
    child.once('exit', () => resolve());
  });
  child.kill('SIGTERM');
  const controller = new AbortController();
  try {
    await Promise.race([
      exited,
      delay(3_000, undefined, { signal: controller.signal }).then(() => {
        if (child.exitCode === null && child.signalCode === null) {
          child.kill('SIGKILL');
        }
      }),
    ]);
  } catch {
    return;
  } finally {
    controller.abort();
  }
  await exited;
}

async function startIsolatedAppServer(
  options?: CustomServerOptions
): Promise<RunningAppServer> {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mise-e2e-'));
  const dbPath = path.join(tmpDir, 'mise.db');
  if (path.resolve(dbPath) === REAL_DB_PATH) {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    throw new Error('Refusing to run E2E test against data/mise.db');
  }

  const port = await allocateEphemeralPort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const logs: string[] = [];

  const env: NodeJS.ProcessEnv = {
    ...process.env,
    NODE_ENV: 'production',
    HOST: '127.0.0.1',
    PORT: String(port),
    MISE_DB_PATH: dbPath,
  };
  delete env.RAILWAY_ENVIRONMENT;
  if (options?.authRequired !== undefined) {
    env.MISE_AUTH_REQUIRED = options.authRequired ? 'true' : 'false';
  } else {
    delete env.MISE_AUTH_REQUIRED;
  }
  if (options?.inviteCode !== undefined) {
    env.MISE_INVITE_CODE = options.inviteCode;
  } else {
    delete env.MISE_INVITE_CODE;
  }

  const child = spawn(process.execPath, ['--import', 'tsx', SERVER_ENTRY], {
    cwd: REPO_ROOT,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  child.stdout?.on('data', (chunk: Buffer) => logs.push(chunk.toString('utf8')));
  child.stderr?.on('data', (chunk: Buffer) => logs.push(chunk.toString('utf8')));

  try {
    await waitForHealth(baseUrl, child, () => logs.join(''));
  } catch (err) {
    await stopServer(child);
    fs.rmSync(tmpDir, { recursive: true, force: true });
    throw err;
  }

  return {
    baseUrl,
    dbPath,
    stop: async () => {
      await stopServer(child);
      fs.rmSync(tmpDir, { recursive: true, force: true });
    },
  };
}

export const test = base.extend<{
  appServer: AppServerHandle;
  startCustomServer: (options?: CustomServerOptions) => Promise<AppServerHandle>;
}>({
  appServer: async ({ browserName: _browserName }, provide) => {
    const running = await startIsolatedAppServer();
    try {
      await provide({ baseUrl: running.baseUrl, dbPath: running.dbPath });
    } finally {
      await running.stop();
    }
  },

  startCustomServer: async ({ browserName: _browserName }, provide) => {
    const started: RunningAppServer[] = [];
    try {
      await provide(async (options?: CustomServerOptions) => {
        const running = await startIsolatedAppServer(options);
        started.push(running);
        return { baseUrl: running.baseUrl, dbPath: running.dbPath };
      });
    } finally {
      for (const running of started) {
        await running.stop();
      }
    }
  },

  page: async ({ page }, provide) => {
    const pageErrors: string[] = [];
    const blockedExternalUrls: string[] = [];

    page.on('pageerror', (err) => {
      pageErrors.push(err.message);
    });

    await page.route('**/*', (route) => {
      const url = route.request().url();
      if (isLocalBrowserUrl(url)) {
        return route.continue();
      }
      blockedExternalUrls.push(url);
      return route.abort('blockedbyclient');
    });

    await provide(page);

    expect(pageErrors, 'Unexpected browser page errors').toEqual([]);
    expect(blockedExternalUrls, 'Unexpected external network requests').toEqual([]);
  },
});

export { expect };
