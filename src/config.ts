import type { StartEnv } from '../contracts/kernel.d.mts';
import { ConfigError } from './errors.ts';

// Не принимать молча устаревшие ограничения доступа; их значения не читаются.
export function assertNoLegacyEnv(env: StartEnv | undefined): void {
  if (Object.keys(env ?? {}).some(key => key.toUpperCase().startsWith('PN3_MCP_'))) {
    throw new ConfigError('PN3_MCP_*', 'legacy_env_unsupported');
  }
}
