// One sorted dataset for the generated pages (catalog and implementation matrix): a row per registry entry, name order.
// Labels come from the pinned selector revision, readiness from the admission compiler (rule `all`), the session class and effect from the declaration.
// Pure over injected inputs; the only file-system access is the optional `exists` callback.
import { compilePolicy } from '../../src/kernel/config.mjs';

export const LANGUAGES = Object.freeze(['en', 'ru']);
export const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * `modulePath(name)` gives the path of the declaration module of an operation; the default names the `.mjs` file without looking at the file system (the catalog does not print it).
 * A caller that prints the path passes a resolver that looks at the file system and names the file that exists (`.mjs` or `.ts`, exactly one; a missing or doubled module is an error),
 * see scripts/gen-implementation-matrix.mjs, so a nonexistent path is never printed.
 * @returns {Promise<Array<object>>} rows sorted by operation name.
 */
export async function collectRows({ registry, revision, exists = async () => false, modulePath = (name) => `src/operations/${name}.mjs` }) {
  const policy = compilePolicy({ catalog: revision.catalog, 'allow-rule': ['all'], 'deny-rule': [] }, registry, revision);
  const admission = new Map(policy.rows.map((row) => [row.name, row]));
  const rows = [];
  for (const entry of [...registry].sort((a, b) => compare(a.name, b.name))) {
    const { name } = entry;
    const meta = revision.rowFor(name), state = admission.get(name);
    if (meta === undefined || state === undefined) throw new Error(`No revision or admission data for ${name}.`);
    const row = { name, domain: meta.domain, risk: meta.risk, data: [...meta.data], kind: state.state, reason: state.reason, reference: await exists(name), module: null, session: null, effect: null, changesData: 'none', refs: [], deps: [] };
    if (entry.operation !== undefined) {
      const { operation } = entry;
      const executable = state.state === 'ready';
      Object.assign(row, { module: modulePath(name), session: operation.sessionClass, effect: operation.effect, changesData: operation.changesData === true ? 'yes' : operation.changesData === false ? 'no' : 'unknown', deps: operation.internalDeps ?? [], refs: executable ? operation.refs.map(({ arg }) => arg) : [] });
    }
    if (state.state === 'blocked') Object.assign(row, { deps: [], refs: [] });
    rows.push(row);
  }
  return rows;
}

/** Reads `--lang <en|ru|all>`, a mode and `--file=<path>` (check of a copy). Returns { languages, mode, file }. */
export function parseCli(argv, { modes }) {
  const options = { languages: [...LANGUAGES], mode: null, file: null };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (modes.includes(arg)) options.mode = arg;
    else if (arg === '--lang') {
      const value = argv[i += 1];
      if (value === 'all') options.languages = [...LANGUAGES];
      else if (LANGUAGES.includes(value)) options.languages = [value];
      else throw new Error('--lang expects en, ru or all.');
    } else if (arg.startsWith('--file=') && arg.length > 7) options.file = arg.slice(7);
    else throw new Error(`Expected one of ${modes.join(', ')}, optionally --lang en|ru|all (and --file=<path> with --check).`);
  }
  if (options.mode === null) throw new Error(`Expected one of ${modes.join(', ')}, optionally --lang en|ru|all (and --file=<path> with --check).`);
  if (options.file !== null && (options.mode !== '--check' || options.languages.length !== 1)) throw new Error('--file=<path> works only with --check and one language.');
  if (options.mode === '--print' && options.languages.length !== 1) throw new Error('--print needs one language: --lang en or --lang ru.');
  return options;
}
