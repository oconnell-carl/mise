export const E2E_OFFLINE_ENV_VAR = 'MISE_E2E_OFFLINE';

export const OFFLINE_FETCH_BLOCKED_CODE = 'OFFLINE_FETCH_BLOCKED';

export const OFFLINE_FETCH_BLOCKED_MESSAGE =
  'Outbound network fetches are disabled because MISE_E2E_OFFLINE is active.';

export class OfflineFetchBlockedError extends Error {
  readonly code = OFFLINE_FETCH_BLOCKED_CODE;

  constructor(operation?: string) {
    super(
      operation
        ? `${OFFLINE_FETCH_BLOCKED_MESSAGE} Blocked operation: ${operation}.`
        : OFFLINE_FETCH_BLOCKED_MESSAGE
    );
    this.name = 'OfflineFetchBlockedError';
  }
}

export function resolveOfflineMode(
  explicitOption?: boolean,
  env: NodeJS.ProcessEnv = process.env
): boolean {
  if (explicitOption !== undefined) {
    return explicitOption;
  }
  const raw = env[E2E_OFFLINE_ENV_VAR]?.trim().toLowerCase();
  return raw === 'true' || raw === '1';
}

export function assertOutboundFetchAllowed(
  operation: string,
  explicitOfflineMode?: boolean,
  env: NodeJS.ProcessEnv = process.env
): void {
  if (resolveOfflineMode(explicitOfflineMode, env)) {
    throw new OfflineFetchBlockedError(operation);
  }
}
