// Transport of the local source paths from the launcher of the excerpts contour to its tests: one environment variable holding a JSON array of strings.
// A path may contain any character of the platform (the path-list separator `;`/`:` included), so no separator-joined list is used.
export const SOURCES_ENV = 'PARSECNET_EXCERPT_SOURCES';

export function encodeSources(sources: unknown): string {
  assertSources(sources);
  return JSON.stringify(sources);
}

/** @param text the value of the variable */
export function decodeSources(text: string): string[] {
  let sources: unknown;
  try { sources = JSON.parse(text); } catch { throw new Error(`${SOURCES_ENV} is not a JSON array of paths`); }
  assertSources(sources);
  return sources;
}

function assertSources(sources: unknown): asserts sources is string[] {
  if (!Array.isArray(sources) || sources.length === 0) throw new Error('no local source is given (nothing to compare with)');
  if (sources.some((source) => typeof source !== 'string' || source.trim() === '')) throw new Error('a source path is empty (nothing to compare with)');
}
