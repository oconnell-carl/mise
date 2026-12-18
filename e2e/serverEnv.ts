import { E2E_OFFLINE_ENV_VAR } from '../src/server/offlineGuard.js';

export interface E2eServerEnvOptions {
  port: number;
  dbPath: string;
  authRequired?: boolean;
  inviteCode?: string;
  hostEnv?: NodeJS.ProcessEnv;
}

export const E2E_SERVER_BASE_ENV_KEYS = [
  'PATH',
  'NODE_ENV',
  'HOST',
  'PORT',
  'MISE_DB_PATH',
  E2E_OFFLINE_ENV_VAR,
] as const;

export function buildE2eServerEnv(options: E2eServerEnvOptions): NodeJS.ProcessEnv {
  const hostEnv = options.hostEnv ?? process.env;
  const env: NodeJS.ProcessEnv = {
    PATH: hostEnv.PATH ?? '',
    NODE_ENV: 'production',
    HOST: '127.0.0.1',
    PORT: String(options.port),
    MISE_DB_PATH: options.dbPath,
    [E2E_OFFLINE_ENV_VAR]: 'true',
  };

  if (options.authRequired !== undefined) {
    env.MISE_AUTH_REQUIRED = options.authRequired ? 'true' : 'false';
  }
  if (options.inviteCode !== undefined) {
    env.MISE_INVITE_CODE = options.inviteCode;
  }

  return env;
}
