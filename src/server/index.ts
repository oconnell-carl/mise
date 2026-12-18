import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { MiseDb } from './db.js';
import { createApp, shouldTrustProxy } from './app.js';
import { resolveOfflineMode } from './offlineGuard.js';

const PROJECT_ROOT = path.resolve(import.meta.dirname, '../..');
export const DEFAULT_SERVER_PORT = 3847;
export const DEFAULT_SHUTDOWN_DRAIN_MS = 10_000;

export function resolveServerHost(env: NodeJS.ProcessEnv = process.env): string {
  const explicitHost = env.HOST?.trim();
  if (explicitHost) return explicitHost;
  if (env.NODE_ENV === 'production' || Boolean(env.RAILWAY_ENVIRONMENT?.trim())) {
    return '0.0.0.0';
  }
  return '127.0.0.1';
}

export function resolveServerPort(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env.PORT?.trim();
  if (!raw) return DEFAULT_SERVER_PORT;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 0 || parsed > 65535) {
    throw new Error(`Invalid PORT value: "${raw}". Expected an integer between 0 and 65535.`);
  }
  return parsed;
}

export interface ShutdownServer {
  close(callback: (err?: Error) => void): void;
  closeIdleConnections?: () => void;
  closeAllConnections?: () => void;
}

export interface ShutdownDatabase {
  checkpointAndClose(): void;
}

export interface ShutdownSignalTarget {
  on(signal: 'SIGTERM' | 'SIGINT', listener: () => void): unknown;
  off(signal: 'SIGTERM' | 'SIGINT', listener: () => void): unknown;
}

export interface GracefulShutdownOptions {
  drainTimeoutMs?: number;
  onExit?: (code: number) => void;
  logger?: Pick<Console, 'log' | 'error'>;
  signalTarget?: ShutdownSignalTarget;
}

export interface GracefulShutdownController {
  shutdown: (signal: NodeJS.Signals) => Promise<number>;
  unregister: () => void;
}

export function registerGracefulShutdown(
  server: ShutdownServer,
  db: ShutdownDatabase,
  options?: GracefulShutdownOptions
): GracefulShutdownController {
  const drainTimeoutMs = options?.drainTimeoutMs ?? DEFAULT_SHUTDOWN_DRAIN_MS;
  const onExit = options?.onExit ?? ((code: number) => process.exit(code));
  const logger = options?.logger ?? console;
  const signalTarget = options?.signalTarget ?? process;

  let activeShutdown: Promise<number> | null = null;

  const shutdown = (signal: NodeJS.Signals): Promise<number> => {
    if (activeShutdown) {
      return activeShutdown;
    }

    activeShutdown = (async () => {
      logger.log(`[mise] Received ${signal}; draining HTTP connections and checkpointing SQLite.`);
      let exitCode = 0;

      const closeAbort = new AbortController();
      let drained = false;
      let closeError: Error | undefined;

      const closePromise = new Promise<void>((resolve) => {
        server.close((err) => {
          drained = true;
          closeError = err ?? undefined;
          closeAbort.abort();
          resolve();
        });
        server.closeIdleConnections?.();
      });

      const timeoutPromise = delay(drainTimeoutMs, undefined, { signal: closeAbort.signal })
        .then(() => undefined)
        .catch(() => undefined);

      await Promise.race([closePromise, timeoutPromise]);

      if (!drained) {
        logger.error(
          `[mise] HTTP drain timed out after ${drainTimeoutMs}ms; forcing remaining connections closed.`
        );
        server.closeAllConnections?.();
        exitCode = 1;
      } else if (closeError) {
        logger.error('[mise] Error while closing HTTP server:', closeError);
        exitCode = 1;
      }

      try {
        db.checkpointAndClose();
      } catch (err) {
        logger.error('[mise] Error while checkpointing/closing SQLite:', err);
        exitCode = 1;
      }

      onExit(exitCode);
      return exitCode;
    })();

    return activeShutdown;
  };

  const onSigterm = () => {
    void shutdown('SIGTERM');
  };
  const onSigint = () => {
    void shutdown('SIGINT');
  };

  signalTarget.on('SIGTERM', onSigterm);
  signalTarget.on('SIGINT', onSigint);

  return {
    shutdown,
    unregister: () => {
      signalTarget.off('SIGTERM', onSigterm);
      signalTarget.off('SIGINT', onSigint);
    },
  };
}

export function startServer(env: NodeJS.ProcessEnv = process.env) {
  const port = resolveServerPort(env);
  const host = resolveServerHost(env);
  const dbPath = env.MISE_DB_PATH?.trim() || path.resolve(PROJECT_ROOT, 'data/mise.db');

  process.on('unhandledRejection', (reason) => {
    console.error('[mise] Unhandled promise rejection:', reason);
  });

  process.on('uncaughtException', (err) => {
    console.error('[mise] Uncaught exception:', err);
  });

  const db = new MiseDb(dbPath);
  const app = createApp(db, {
    trustProxy: shouldTrustProxy(env) ? 1 : false,
    offlineMode: resolveOfflineMode(undefined, env),
  });

  const server = app.listen(port, host, () => {
    console.log(`mise listening on http://${host}:${port} (db: ${dbPath})`);
  });

  const shutdownController = registerGracefulShutdown(server, db);

  return { db, app, server, shutdownController };
}

function isDirectEntrypoint(): boolean {
  const entry = process.argv[1];
  if (!entry || !fs.existsSync(entry)) return false;
  return fs.realpathSync(entry) === fs.realpathSync(fileURLToPath(import.meta.url));
}

if (isDirectEntrypoint()) {
  startServer();
}
