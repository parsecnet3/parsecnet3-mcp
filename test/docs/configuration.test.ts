// Documentation contour: the configuration page names every settings key and every budget of the code table with its default and range.
// The code table (src/kernel/limits.ts) is the single source; the documents are checked against it, never the other way round.
import assert from 'node:assert/strict';
import test from 'node:test';
import { BUDGET_SPECS } from '../../src/kernel/limits.ts';
import { LANGS, readText } from './_lib.ts';

const KEYS = ['catalog', 'allow-rule', 'deny-rule', 'local', 'internal-session', 'endpoint', 'domain', 'soap', 'allow-insecure-http', 'allow-remote-http', 'tls-ca-file', 'username', 'password',
  'service-messages', 'credential-reflection', 'expect-selection', 'event-url-allow', 'previous-selection', 'budgets'];
/** Numbers as the documents write them: thousands separators and no-break spaces removed. */
const squeeze = (text: string) => text.replace(/[,\s\u00a0\u202f_]/g, '');
const asText = (value: unknown) => (Array.isArray(value) ? `[${value.join(',')}]` : String(value));

for (const lang of LANGS) {
  test(`docs/${lang}/configuration.md: every settings key, every flag of the three arguments`, async () => {
    const text = await readText(`docs/${lang}/configuration.md`);
    for (const key of KEYS) assert.ok(text.includes(`\`${key}\``), `key ${key}`);
    for (const flag of ['--config=', '--preview', '--help']) assert.ok(text.includes(flag), flag);
  });

  test(`docs/${lang}/configuration.md: every budget of limits.ts has a row with its default and its range`, async () => {
    const text = await readText(`docs/${lang}/configuration.md`);
    const rows = text.split('\n').filter((line) => line.startsWith('|'));
    for (const spec of BUDGET_SPECS) {
      const row = rows.find((line) => line.split('|')[1]?.includes(`\`${spec.flag}\``));
      assert.ok(row, `row of ${spec.flag}`);
      const cells = row.split('|').map(squeeze);   // as: the cells are read by position; a missing cell still fails the test
      if (spec.default !== undefined) assert.ok((cells[2] as string).includes(squeeze(asText(spec.default))), `${spec.flag}: default ${asText(spec.default)}`);
      assert.ok((cells[3] as string).includes(squeeze(String(spec.min))), `${spec.flag}: minimum ${spec.min}`);
      if (spec.default !== undefined) assert.ok((cells[3] as string).includes(squeeze(String(spec.max))), `${spec.flag}: maximum ${spec.max}`);
    }
  });
}
