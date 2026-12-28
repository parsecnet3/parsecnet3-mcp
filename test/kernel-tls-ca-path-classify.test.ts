// Классификация пути `tls-ca-file` ДО обращения к файловой системе (src/kernel/config-file-path.ts).
// Допустимы только: (а) обычный относительный путь (без буквы диска и ведущего разделителя) и (б) полностью квалифицированный локальный абсолютный путь `X:\…` / `X:/…`.
// Всё иное — `C:foo`, `C:`, `\foo`, `\\?\`, `\\.\`, UNC, потоки NTFS, управляющие символы — фиксированный отказ `config_invalid_value` по `tls-ca-file`, без пути и без эха.
// Проверяется: таблица форм без ФС (обе платформы разделителей); читатель ФС (lstat/open) при отказе не вызывается; отказ не содержит путь; допустимые формы доходят до ФС (config_unreadable).
import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import { join } from 'node:path';
import { parseLaunch } from '../src/kernel/config.ts';
import { syncBuiltinESMExports } from 'node:module';
import test, { mock } from 'node:test';
import { readCaFile, readConfigFile } from '../src/kernel/config-file.ts';
import { classifyCaPath } from '../src/kernel/config-file-path.ts';
import { describeRefusal } from '../src/kernel/config-help.ts';
import { LaunchRefusal } from '../src/kernel/errors.ts';
import { makeTempDir, removeTempDir, writeInside } from './helpers/temp-tree.ts';

const WIN = process.platform === 'win32';

const REFUSED: [string, unknown][] = [
  ['буква диска без разделителя', 'C:foo'], ['буква диска без разделителя, подкаталог', 'C:foo\\bar.pem'], ['буква диска без разделителя, косая', 'C:foo/bar.pem'],
  ['только буква диска', 'C:'], ['только буква диска, строчная', 'c:'], ['ведущая обратная косая без диска', '\\foo\\ca.pem'], ['ведущая прямая косая без диска', '/foo/ca.pem'],
  ['один разделитель', '\\'], ['префикс \\\\?\\', '\\\\?\\C:\\ca.pem'], ['префикс \\\\.\\', '\\\\.\\C:\\ca.pem'], ['префикс \\\\?\\ с UNC', '\\\\?\\UNC\\host\\share\\ca.pem'],
  ['префикс //?/', '//?/C:/ca.pem'], ['UNC', '\\\\host\\share\\ca.pem'], ['UNC с прямыми косыми', '//host/share/ca.pem'], ['смешанные разделители UNC', '\\/host/share'],
  ['поток NTFS у относительного', 'ca.pem:stream'], ['поток NTFS у абсолютного', 'C:\\dir\\ca.pem:stream'], ['поток NTFS ::$DATA', 'ca.pem::$DATA'], ['двоеточие в каталоге', 'a:b\\ca.pem'],
  ['двойная буква диска', 'C:C:\\ca.pem'], ['пустая строка', ''], ['NUL внутри', 'ca\u0000.pem'], ['перевод строки', 'ca\n.pem'], ['табуляция', 'ca\t.pem'],
  ['управляющий символ 0x1F', 'ca\u001f.pem'], ['DEL', 'ca\u007f.pem'], ['слишком длинный', `${'p'.repeat(4097)}`], ['не строка: число', 5], ['не строка: null', null], ['не строка: массив', ['ca.pem']],
  // Компоненты, которые Windows нормализует молча, и управляющие символы C1
  ['концевая точка файла', 'ca.pem.'], ['концевой пробел файла', 'ca.pem '], ['концевая точка каталога', 'sub.\\ca.pem'], ['концевой пробел каталога, прямая косая', 'sub /ca.pem'],
  ['концевая точка абсолютного каталога', 'C:\\certs.\\ca.pem'], ['несколько концевых точек', 'ca.pem...'], ['пробел перед расширением устройства', 'CON .txt'], ['U+0020 перед расширением устройства', 'CON .pem'],
  ['пробел перед расширением устройства COM1', 'sub\\com1 .pem'], ['пробел перед расширением устройства NUL, строчные', 'nul .pem'], ['C1 U+0080', 'ca\u0080.pem'], ['C1 U+0085 (NEL)', 'ca\u0085.pem'],
  ['C1 U+009F', 'ca\u009f.pem'],
];
const ACCEPTED: [string, string, 'relative' | 'absolute'][] = [
  ['относительный', 'ca.pem', 'relative'], ['относительный с подкаталогом', 'sub/ca.pem', 'relative'], ['относительный, обратная косая', 'sub\\ca.pem', 'relative'],
  ['точечные сегменты', './sub/../up.pem', 'relative'], ['родительский каталог', '..\\up.pem', 'relative'], ['абсолютный, обратная косая', 'C:\\certs\\ca.pem', 'absolute'],
  ['абсолютный, прямая косая', 'D:/certs/ca.pem', 'absolute'], ['абсолютный, строчная буква', 'e:\\ca.pem', 'absolute'], ['абсолютный в корне', 'C:\\ca.pem', 'absolute'],
  ['имя устройства остаётся для проверки ФС-слоя', 'CON', 'relative'],
  ['точечные сегменты внутри абсолютного', 'C:\\x\\..\\y', 'absolute'], ['прямая косая после диска', 'C:/x', 'absolute'], ['относительный с обратной косой', 'a\\b.pem', 'relative'],
  ['U+00A0 перед расширением — не U+0020, Windows его не отбрасывает: не устройство', 'CON\u00A0.pem', 'relative'], ['my.ca.pem', 'my.ca.pem', 'relative'], ['dir.v1\\ca.pem', 'dir.v1\\ca.pem', 'relative'],
  ['пробел внутри имени, не устройство', 'my ca.pem', 'relative'], ['пробел перед расширением обычного имени', 'ca .pem', 'relative'],
];

test('classify_table: таблица неоднозначных форм отвергается без обращения к ФС, допустимые распознаются', () => {
  assert.ok(REFUSED.length + ACCEPTED.length >= 20 && REFUSED.length >= 20, 'не менее 20 форм отказа');
  for (const [name, path] of REFUSED) assert.equal(classifyCaPath(path), null, name);
  for (const [name, path, kind] of ACCEPTED) assert.equal(classifyCaPath(path), kind, name);
});

test('reader_not_called: при отказе классификации lstat/open не вызываются, отказ фиксированный и без эха пути; допустимая форма до ФС доходит', async () => {
  const lstat = mock.method(fsp, 'lstat', async () => { throw new Error('ФС не должна вызываться'); });
  const open = mock.method(fsp, 'open', async () => { throw new Error('ФС не должна вызываться'); });
  syncBuiltinESMExports();
  try {
    for (const [name, path] of REFUSED.filter(([, p]) => typeof p === 'string') as [string, string][]) {   // `as`: фильтр оставляет только строковые пути
      await assert.rejects(readCaFile('C:\\conf\\c.json', path), (error: unknown) => {
        assert.ok(error instanceof LaunchRefusal, name);
        assert.deepEqual([error.code, error.flag], ['config_invalid_value', 'tls-ca-file'], name);
        const text = `${error.message}\n${describeRefusal(error)}\n${JSON.stringify({ ...error })}`;
        for (const part of path.split(/[\\/]/).filter((s) => s.length > 3)) assert.ok(!text.includes(part), `${name}: путь не эхом`);
        return true;
      }, name);
    }
    for (const bad of [5, null, undefined] as unknown[]) await assert.rejects(readCaFile('C:\\conf\\c.json', bad as string), (error: LaunchRefusal) => error.code === 'config_unreadable' || error.code === 'config_invalid_value');
    assert.equal(lstat.mock.callCount(), 0, 'lstat не вызван при отказе');
    assert.equal(open.mock.callCount(), 0, 'open не вызван при отказе');
    // контроль: допустимые формы доходят до ФС (двойник бросает → config_unreadable), то есть двойник действительно подключён
    // Формы с буквой диска доходят до ФС только на Windows: на POSIX результат разрешения содержит `:` и отвергается до lstat (продукт рассчитан на Windows, см. docs/*/configuration.md)
    const reaching = WIN ? ['ca.pem', 'C:\\certs\\ca.pem', 'D:/certs/ca.pem'] : ['ca.pem'];
    for (const path of ['ca.pem', 'C:\\certs\\ca.pem', 'D:/certs/ca.pem']) {
      await assert.rejects(readCaFile('C:\\conf\\c.json', path), (error: LaunchRefusal) => error.code === 'config_unreadable' && error.flag === 'tls-ca-file', path);
    }
    assert.equal(lstat.mock.callCount(), reaching.length, 'допустимые формы дошли до lstat');
  } finally {
    lstat.mock.restore();
    open.mock.restore();
    syncBuiltinESMExports();
  }
});

test('device_components: --config и CA отвергают устройство в любом исходном компоненте, ноль lstat/open; допустимые формы доходят до ФС', async () => {
  const lstat = mock.method(fsp, 'lstat', async () => { throw new Error('ФС не должна вызываться'); });
  const open = mock.method(fsp, 'open', async () => { throw new Error('ФС не должна вызываться'); });
  syncBuiltinESMExports();
  try {
    for (const path of ['CON .txt', 'C:\\x\\NUL .json', 'CON\\..\\c.json', 'a\\com1.txt\\..\\c.json']) {
      await assert.rejects(readConfigFile(path), (error) => error instanceof LaunchRefusal && error.code === 'config_unreadable' && error.flag === 'config', path);
    }
    for (const path of ['CON\\..\\ca.pem', 'C:\\x\\CON\\..\\ca.pem', 'sub/LPT1.x/../ca.pem']) {
      await assert.rejects(readCaFile('C:\\conf\\c.json', path), (error: LaunchRefusal) => error.code === 'config_unreadable' && error.flag === 'tls-ca-file', path);
    }
    await assert.rejects(readCaFile('C:\\conf\\c.json', 'CON .pem'), (error: LaunchRefusal) => error.code === 'config_invalid_value' && error.hint === 'path_shape');
    assert.equal(lstat.mock.callCount(), 0, 'lstat не вызван');
    assert.equal(open.mock.callCount(), 0, 'open не вызван');
    const ok = ['C:\\x\\..\\y.json', 'C:/x.json', 'a\\b.json', '..\\x.json', 'e:\\c.json', 'my.c.json', 'dir.v1\\c.json', 'CON\u00A0.json'];
    for (const path of ok) await assert.rejects(readConfigFile(path), (error: LaunchRefusal) => error.code === 'config_unreadable', path);
    for (const path of ['C:\\x\\..\\y\\ca.pem', 'C:/x/ca.pem', 'a\\b.pem', '..\\x\\ca.pem', 'e:\\ca.pem', 'my.ca.pem', 'dir.v1\\ca.pem', 'CON\u00A0.pem']) {
      await assert.rejects(readCaFile('C:\\conf\\c.json', path), (error: LaunchRefusal) => error.code === 'config_unreadable' && error.flag === 'tls-ca-file', path);
    }
    // На POSIX три формы с буквой диска (`C:\x\..`, `C:/x`, `e:\`) превращаются в путь с `:` и отвергаются до lstat
    assert.equal(lstat.mock.callCount(), ok.length + (WIN ? 8 : 5), 'допустимые формы дошли до lstat');
  } finally {
    lstat.mock.restore();
    open.mock.restore();
    syncBuiltinESMExports();
  }
});

test('nul_in_value: NUL в tls-ca-file отвергается общей проверкой значения (value_shape), не path_shape; текст фиксирован, без эха', async () => {
  const run = async (caPath: string): Promise<[string, string | undefined, string | undefined, string]> => {
    try {
      await parseLaunch(['--preview', '--config=c.json'], {}, async () => ({ endpoint: 'https://127.0.0.1:8443/IntegrationService.asmx', 'tls-ca-file': caPath }), async () => assert.fail('ФС не должна вызываться'));
    } catch (error) { return [(error as LaunchRefusal).code, (error as LaunchRefusal).flag, (error as LaunchRefusal).hint, describeRefusal(error as LaunchRefusal)]; }   // `as`: ждём отказ запуска
    return assert.fail('отказ ожидался');
  };
  const [code, flag, hint, text] = await run('секрет\u0000.pem');
  assert.deepEqual([code, flag, hint], ['config_invalid_value', 'tls-ca-file', 'value_shape']);
  assert.ok(!text.includes('секрет') && !text.includes('форма пути') && !text.includes('форму пути'), 'без эха и без подсказки о форме пути');
  assert.equal((await run('другое\u0000'))[3], text, 'текст фиксирован');
});

test('diagnostics_differ: форма пути и испорченное содержимое PEM в предпросмотре дают РАЗНЫЕ фиксированные тексты, без эха значения', async () => {
  const dir = makeTempDir('pn3-capath-');
  try {
    writeInside(dir, 'broken.pem', 'это не PEM');
    const preview = async (caPath: string) => {
      try {
        await parseLaunch(['--preview', '--config=c.json'], {}, async () => ({ endpoint: 'https://127.0.0.1:8443/IntegrationService.asmx', 'tls-ca-file': caPath }), (_config, path) => readCaFile(join(dir, 'c.json'), path));
      } catch (error) { return describeRefusal(error as LaunchRefusal); }   // `as`: ждём отказ запуска
      return assert.fail('отказ ожидался');
    };
    const shape = await preview('C:foo'), content = await preview('broken.pem');
    assert.match(shape, /^Ошибка запуска \[config_invalid_value\]: ключ tls-ca-file: недопустимая форма пути к файлу CA\. Подсказка: .*полный локальный путь вида C:.*UNC/);
    assert.match(content, /файл сертификатов CA не содержит допустимых сертификатов/);
    assert.notEqual(shape, content);
    assert.ok(!shape.includes('сертификатов CA не содержит') && !content.includes('форма пути'));
    assert.equal(await preview('C:foo'), shape, 'текст фиксированный');
    assert.equal(await preview('C:bar\\x'), shape, 'значение не эхом');
  } finally { removeTempDir(dir); }
});
