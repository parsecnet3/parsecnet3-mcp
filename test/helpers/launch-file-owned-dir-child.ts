// Дочерний процесс test/kernel-launch-file-owned-dir.test.ts: кладёт в каталог TEMP остаток прежнего прогона с именем `pn3-mcp-settings-<свой PID>` и маркером, затем (динамическим импортом,
// чтобы остаток появился ДО загрузки оснастки) пишет настройки через оснастку и выходит. В stdout — путь остатка и путь файла настроек, по строке.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const temp = process.env['TEMP'];
if (temp === undefined) throw new Error('не задан каталог TEMP');
const leftover = join(temp, 'pn3-mcp-settings-' + process.pid);
mkdirSync(leftover); writeFileSync(join(leftover, 'marker.txt'), 'чужое');
const { settingsFile } = await import('./launch-file.ts');
const file = settingsFile({ endpoint: 'https://127.0.0.1:8443/S.asmx' });
process.stdout.write(leftover + '\n' + file);
