import { ConfigError } from './errors.mjs';

// Не принимать молча устаревшие ограничения доступа; их значения не читаются.
export function assertNoLegacyEnv(env) {
  if (Object.keys(env ?? {}).some(key => key.toUpperCase().startsWith('PN3_MCP_'))) {
    throw new ConfigError('PN3_MCP_*', 'legacy_env_unsupported');
  }
}
