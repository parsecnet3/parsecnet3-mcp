// Second contour: the detector of copied excerpts. Run it explicitly with a local source (`npm --silent run test:excerpts -- --source <file-or-folder>`); it is not part of `npm test`.
// These tests run on invented text only and check the detector, its launcher and the refusals. The comparison of the real tree with the local source is test/excerpts/public-tree.test.ts.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import type { SpawnSyncReturns } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { checkExcerpts, loadSources, safeError } from '../../scripts/check-excerpts.ts';
import { SOURCES_ENV, decodeSources, encodeSources } from '../../scripts/lib/excerpt-sources.ts';
import { buildIndex, extractExcerpts, findRuns, normalize } from '../../scripts/lib/excerpts.ts';
import { makeTempDir, mkdirInside, mkdirInsideStrict, removeInsideStrict, removeTempDir, writeInside } from '../helpers/temp-tree.ts';

// The scripts under test are not typed yet (slice D): the shapes of their results that the tests read are named here, and a result is narrowed with `as` where it is read.
type Run = { readonly chars: number; readonly words: number };
type SourceCount = { readonly files: number; readonly passages: number; readonly windows: number };

// A nested `node --test` inherits NODE_TEST_CONTEXT from the runner of this file and then reports success whatever happens: it must start as a fresh runner.
const nestedEnv = (sources: string | undefined) => { const env = { ...process.env }; delete env.NODE_TEST_CONTEXT; delete env[SOURCES_ENV]; if (sources !== undefined) env[SOURCES_ENV] = sources; return env; };
const script = fileURLToPath(new URL('../../scripts/check-excerpts.ts', import.meta.url));

// Invented passages in the shape of a vendor description, with a line reference of the kind the local notes use.
const SENTENCE_A = 'Возвращает перечень неиспользуемых заготовок бланков из архива канцелярии по заданному номеру смены';
const SENTENCE_B = 'The routine rotates every dormant ledger page of the archive wing into a sealed cabinet at the end of a shift';
const ref = (...numbers: number[]) => ['PDF L', numbers.join('–')].join('');
const SOURCE = [
  '# Invented notes',
  `- **[PDF]** ${ref(10, 12)} (p. 3): «${SENTENCE_A}»`,
  `- **[PDF]** ${ref(20)} (p. 4): ${SENTENCE_B}`,
  'A plain line with «a quoted phrase that is the project’s own wording and long enough» outside any citation.',
  '> a block quote of the project’s own that is long enough to count in the broad mode',
].join('\n');

test('извлечение: по умолчанию только цитирующие строки; с all — любые цитаты, прямые кавычки и блок-цитаты', () => {
  const strict = extractExcerpts(SOURCE) as string[];   // `as`: the script is untyped until slice D; the excerpts are strings
  assert.deepEqual(strict.sort(), [SENTENCE_A, SENTENCE_B].sort());
  const all = extractExcerpts(SOURCE, { all: true }) as string[];
  assert.ok(all.length > strict.length && all.some((text) => text.includes('own wording')) && all.some((text) => text.startsWith('a block quote')));
  assert.deepEqual(extractExcerpts('no quotes here\n«short»\n'), []);
});

test('нормализация: регистр, «ё», пунктуация и разметка не прячут копию; идентификаторы с внутренней заглавной — разрыв, а не текст', () => {
  assert.equal(normalize('Ёлка, «Новая»  — год!\n'), 'елка новая год');
  assert.equal(normalize('Call GetPerson now'), 'call \u0001 now');
  assert.equal(normalize('readOnlyHint false'), '\u0001 false');
});

test('поиск: копия с другой пунктуацией, регистром и переносами находится; пересказ и общие слова — нет', () => {
  const index = buildIndex(extractExcerpts(SOURCE));
  const copy = `Doc: **${SENTENCE_A.toUpperCase()}**.`;
  const [run] = findRuns(index, copy) as [Run, ...Run[]];   // `as`: the copy is found, so there is a first run (the read of `run` fails otherwise, as before)
  assert.ok(run.chars >= SENTENCE_A.length - 2 && run.words >= 10, JSON.stringify(run));
  const broken = SENTENCE_B.split(' ').join('\n  ');
  assert.ok(findRuns(index, `// ${broken}`).length === 1, 'переносы строк и отступы');
  const partial = findRuns(index, `Intro. ${SENTENCE_B.split(' ').slice(0, 9).join(' ')}. Outro.`);
  assert.ok(partial.length === 1 && (partial[0] as Run).words >= 8, 'девять слов подряд — копия');
  assert.deepEqual(findRuns(index, 'Returns the list of unused form blanks of the chancery archive for the given shift number.'), [], 'пересказ');
  assert.deepEqual(findRuns(index, 'A dormant ledger page. The archive wing. A sealed cabinet. The end of a shift.'), [], 'общие слова вразброс');
});

test('поиск: пороги — 39 символов и 7 слов проходят, 40 символов или 8 слов — находка; настройка порога меняет границу', () => {
  const text = 'Alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi';
  const index = buildIndex([text]);
  const flat = normalize(text);
  assert.deepEqual(findRuns(index, flat.slice(0, 39)), [], '39 символов');
  const forty = findRuns(index, flat.slice(0, 41));
  assert.ok(forty.length === 1 && (forty[0] as Run).chars >= 40, '40 символов и больше');
  const short = buildIndex(['a b c d e f g h i j']);
  assert.deepEqual(findRuns(short, 'a b c d e f g'), [], '7 слов');
  assert.equal(findRuns(short, 'a b c d e f g h').length, 1, '8 слов');
  assert.equal(findRuns(buildIndex([text], { minChars: 20 }), flat.slice(0, 20)).length, 1, 'порог 20');
});

test('поиск: списки имён операций и аннотаций не считаются копией; собственные фразы проекта маскируются с обеих сторон', () => {
  const names = 'CreateVehicleAccessGroup CreateVehicleTempAccessGroup DeleteAdvancedQRGroup SaveBioIdentifier GetAllStockIdentifiers SetPersonOrgUnit';
  assert.deepEqual(findRuns(buildIndex([names, names]), names), []);
  const own = 'значения могут сохраниться в истории чата и журналах хоста согласно предупреждению';
  assert.equal(findRuns(buildIndex([own]), own).length, 1, 'без маскирования это находка');
  assert.deepEqual(findRuns(buildIndex([own], { ownPhrases: ['могут сохраниться в истории чата и журналах хоста'] } as Parameters<typeof buildIndex>[1]), own), []);
});

test('командная строка: находка даёт код 1 и только путь с длинами; чистое дерево — 0; без источника, с лишним аргументом и без цитат — 2', async () => {
  const dir = makeTempDir('pn3-excerpts-');
  try {
    const tree = join(dir, 'tree'), source = join(dir, 'source');
    mkdirInside(dir, 'tree/src');
    mkdirInside(dir, 'source');
    writeInside(dir, 'source/notes.md', SOURCE);
    writeInside(dir, 'tree/src/copied.mjs', `// ${SENTENCE_A}\n`);
    writeInside(dir, 'tree/src/clean.mjs', '// Own wording about something else entirely.\n');
    const run = (...args: string[]) => spawnSync(process.execPath, [script, ...args], { encoding: 'utf8' });
    const found = run('--source', source, '--tree', tree);
    assert.equal(found.status, 1, found.stderr);
    assert.match(found.stdout, /^src\/copied\.mjs: \d+ words, \d+ characters \(1 run\)$/m);
    assert.doesNotMatch(found.stdout, /clean\.mjs/);
    for (const word of ['неиспользуемых', 'бланков', 'канцелярии', 'dormant', 'ledger']) assert.ok(!found.stdout.includes(word) && !found.stderr.includes(word), `текст источника не выводится: ${word}`);
    removeInsideStrict(dir, 'tree/src/copied.mjs');
    const clean = run('--source', source, '--tree', tree);
    assert.equal(clean.status, 0, clean.stdout);
    assert.match(clean.stdout, /no shared runs/);
    for (const args of [[], ['--tree', tree], ['--source'], ['--source', source, '--bogus', 'x'], ['--source', source, '--min-words', '1']]) assert.equal(run(...args).status, 2, args.join(' '));
    const empty = join(dir, 'empty');
    mkdirInsideStrict(dir, 'empty');
    writeInside(dir, 'empty/plain.md', 'nothing quoted here\n');
    const none = run('--source', empty, '--tree', tree);
    assert.equal(none.status, 2);
    assert.match(none.stderr, /^source 1 contributes no usable fragments \(no quoted passages;/m);
    const missing = run('--source', join(dir, 'missing'), '--tree', tree);
    assert.equal(missing.status, 2);
    assert.match(missing.stderr, /cannot be read \(ENOENT\)/);
    assert.ok(!missing.stderr.includes(dir) && !missing.stderr.includes('missing'), 'the private path of the source is not printed');
    // The public tree itself is passed through the same reader: a source folder inside the tree is read as well.
    const result = await checkExcerpts({ sources: [source], tree });
    assert.equal(result.findings.length, 0);
    assert.equal(result.excerpts, 2);
  } finally { removeTempDir(dir); }
});

test('источник: пустой путь, путь без Markdown-файла и нечитаемый путь — отказ без приватного пути; показ по источнику: файлы / цитаты / пригодные окна', async () => {
  const dir = makeTempDir('pn3-excerpts-src-');
  try {
    const good = join(dir, 'good'), nodocs = join(dir, 'nodocs'), quiet = join(dir, 'quiet');
    for (const folder of ['good', 'nodocs', 'quiet']) mkdirInside(dir, folder);
    writeInside(dir, 'good/notes.md', SOURCE);
    writeInside(dir, 'nodocs/data.txt', 'not markdown');
    writeInside(dir, 'quiet/plain.md', 'nothing quoted here\n');
    const tree = join(dir, 'tree');
    mkdirInside(dir, 'tree');
    writeInside(dir, 'tree/a.mjs', '// own text\n');
    await assert.rejects(checkExcerpts({ sources: [''], tree }), /empty/);
    await assert.rejects(checkExcerpts({ sources: ['  '], tree }), /empty/);
    await assert.rejects(checkExcerpts({ sources: [good, nodocs], tree }), /no Markdown file/);
    await assert.rejects(checkExcerpts({ sources: [good, join(dir, 'missing')], tree }), (error) => !safeError(error).includes(dir) && /ENOENT/.test(safeError(error)));
    const result = await checkExcerpts({ sources: [good], tree });
    assert.deepEqual(result.perSource.map(({ files, passages }) => [files, passages]), [[1, 2]]);
    assert.ok((result.perSource[0] as SourceCount).windows > 0);
    const run = (...args: string[]) => spawnSync(process.execPath, [script, ...args, '--tree', tree], { encoding: 'utf8' });
    assert.equal(run('--source', '').status, 2);
    const shown = run('--source', good);
    assert.equal(shown.status, 0, shown.stderr);
    assert.match(shown.stdout, /^source 1: 1 file\(s\), 2 passage\(s\), [1-9]\d* usable window\(s\)$/m);
    const launcher = fileURLToPath(new URL('../../scripts/test-excerpts.ts', import.meta.url));
    assert.equal(spawnSync(process.execPath, [launcher, '--source', ''], { encoding: 'utf8' }).status, 2);
  } finally { removeTempDir(dir); }
});

test('пустое дерево и пустой индекс — отказ, а не «чисто»: дерево без текстовых файлов, цитаты короче порогов, цитаты целиком из собственных фраз; тот же отказ в командной строке и во втором контуре', async () => {
  const dir = makeTempDir('pn3-excerpts-empty-');
  try {
    const good = join(dir, 'good'), shortPassages = join(dir, 'short'), masked = join(dir, 'masked'), emptyTree = join(dir, 'empty-tree'), binaryTree = join(dir, 'binary-tree'), tree = join(dir, 'tree');
    for (const folder of ['good', 'short', 'masked', 'empty-tree', 'binary-tree', 'tree']) mkdirInside(dir, folder);
    writeInside(dir, 'good/notes.md', SOURCE);
    // Quoted, but shorter than both thresholds (3 words, 20 characters): the index holds nothing.
    writeInside(dir, 'short/notes.md', `- **[PDF]** ${ref(1)} (p. 1): «short quoted words»\n`);
    // Quoted and long, but every word of it is a stock phrase of the project: after masking nothing is left.
    const phrase = (await readFile(new URL('../../scripts/excerpts-own-phrases.txt', import.meta.url), 'utf8')).split('\n').find((line) => line.trim() !== '' && !line.startsWith('#') && line.split(/\s+/).length >= 8);
    assert.ok(phrase, 'в списке собственных фраз есть фраза не короче порога');
    writeInside(dir, 'masked/notes.md', `- **[PDF]** ${ref(2)} (p. 1): «${phrase}»\n`);
    writeInside(dir, 'binary-tree/data.bin', 'x');
    writeInside(dir, 'tree/a.mjs', '// something else entirely\n');

    await assert.rejects(checkExcerpts({ sources: [shortPassages], tree }), /source 1 contributes no usable fragments \(every passage is below the thresholds or is masked/);
    await assert.rejects(checkExcerpts({ sources: [masked], tree }), /source 1 contributes no usable fragments \(every passage is below the thresholds or is masked/);
    await assert.rejects(checkExcerpts({ sources: [good], tree: emptyTree }), /no text file/);
    await assert.rejects(checkExcerpts({ sources: [good], tree: binaryTree }), /no text file/);

    const run = (...args: string[]) => spawnSync(process.execPath, [script, ...args], { encoding: 'utf8' });
    for (const args of [['--source', shortPassages, '--tree', tree], ['--source', masked, '--tree', tree], ['--source', good, '--tree', emptyTree], ['--source', good, '--tree', binaryTree]]) {
      const refused = run(...args);
      assert.equal(refused.status, 2, args.join(' ').replaceAll(dir, '<tmp>'));
      assert.match(refused.stderr, /nothing to compare with|nothing was compared/);
      assert.ok(!refused.stderr.includes(dir) && !refused.stdout.includes('no shared runs'));
    }
    const counted = run('--source', good, '--tree', tree);
    assert.equal(counted.status, 0, counted.stderr);
    assert.match(counted.stdout, /^source files: 1, quoted passages: 2, index windows: [1-9]\d*, public files checked: 1$/m);

    // The second contour (the test of the public tree) refuses the same inputs with a failure, and counts what it compared when it passes. Its tree is the repository itself, so only the source is varied.
    const treeTest = fileURLToPath(new URL('./public-tree.test.ts', import.meta.url));
    const second = (sources: string | undefined) => spawnSync(process.execPath, ['--test', treeTest], { encoding: 'utf8', env: nestedEnv(sources) });
    for (const [label, value] of [['пустой массив', '[]'], ['не массив', 'a;b'], ['пустой путь', JSON.stringify([good, ''])], ['нет Markdown', JSON.stringify([emptyTree])], ['цитаты короче порогов', JSON.stringify([shortPassages])], ['цитаты из собственных фраз', JSON.stringify([masked])]]) {
      const failed = second(value);
      assert.notEqual(failed.status, 0, label);
      assert.ok(!`${failed.stdout}${failed.stderr}`.includes(dir), `${label}: приватный путь не выведен`);
    }
    const unset = spawnSync(process.execPath, ['--test', treeTest], { encoding: 'utf8', env: nestedEnv(undefined) });
    assert.equal(unset.status, 0, 'без источника файл пропускает проверку с причиной');
    assert.match(unset.stdout, /# no local source: run `npm --silent run test:excerpts/);
  } finally { removeTempDir(dir); }
});

test('список источников передаётся массивом JSON: путь с «;», «:» и пробелами не разрезается; пустой элемент и не массив — отказ; второй контур читает такой источник и печатает счётчики', async () => {
  assert.deepEqual(decodeSources(encodeSources(['a;b', 'c:d', ' e f '])), ['a;b', 'c:d', ' e f ']);
  for (const bad of [[], [''], ['  '], ['x', ''], 'x', null, [1]]) assert.throws(() => encodeSources(bad as string[]), /nothing to compare with/);   // `as`: deliberately invalid inputs, the refusal is checked
  for (const bad of ['', 'a;b', '{}', '[]', '[""]', '["x",""]', '[1]']) assert.throws(() => decodeSources(bad), /JSON array|nothing to compare with/, bad);
  const dir = makeTempDir('pn3-excerpts-sep-');
  try {
    const odd = join(dir, 'odd;name, with spaces');
    mkdirInside(dir, 'odd;name, with spaces');
    // An invented sentence assembled from generated words: no contiguous copy of it exists in the files of this repository, the test file included.
    const words = Array.from({ length: 12 }, (_, i) => `zq${i}vx`).join(' ');
    writeInside(dir, 'odd;name, with spaces/notes.md', `- **[PDF]** ${ref(3)} (p. 1): «${words}»\n`);
    const treeTest = fileURLToPath(new URL('./public-tree.test.ts', import.meta.url));
    const passed = spawnSync(process.execPath, ['--test', treeTest], { encoding: 'utf8', env: nestedEnv(encodeSources([odd])) });
    assert.equal(passed.status, 0, `${passed.stdout}${passed.stderr}`.replaceAll(dir, '<tmp>').slice(0, 800));
    assert.match(passed.stdout, /sources: 1, source files: 1, quoted passages: 1, index windows: [1-9]\d*, public files checked: [1-9]\d{2,}/);
    assert.match(passed.stdout, /source 1: 1 file\(s\), 1 passage\(s\)/);
    assert.ok(!passed.stdout.includes(dir) && !passed.stdout.includes('zq0vx'), 'ни путь, ни текст источника не выводятся');
    // The launcher: the same path as one argument, an empty one refused with usage.
    const launcher = fileURLToPath(new URL('../../scripts/test-excerpts.ts', import.meta.url));
    for (const args of [['--source', odd, '--source', ''], ['--source', '  '], []]) assert.equal(spawnSync(process.execPath, [launcher, ...args], { encoding: 'utf8' }).status, 2, args.join(' ').replaceAll(dir, '<tmp>'));
  } finally { removeTempDir(dir); }
});

test('каждый явно названный источник обязателен: валидный + без цитат, валидный + только короткая цитата, валидный + полностью замаскированная цитата — отказ кодом 2 с номером источника, в командной строке, в библиотеке и в лаунчере до запуска тестов', async () => {
  const dir = makeTempDir('pn3-excerpts-pairs-');
  try {
    const good = join(dir, 'good'), quiet = join(dir, 'quiet'), short = join(dir, 'short'), masked = join(dir, 'masked'), tree = join(dir, 'tree');
    for (const folder of ['good', 'quiet', 'short', 'masked', 'tree']) mkdirInside(dir, folder);
    writeInside(dir, 'good/notes.md', SOURCE);
    writeInside(dir, 'quiet/plain.md', 'nothing quoted here\n');
    writeInside(dir, 'short/notes.md', `- **[PDF]** ${ref(1)} (p. 1): «short quoted words»\n`);
    const phrase = (await readFile(new URL('../../scripts/excerpts-own-phrases.txt', import.meta.url), 'utf8')).split('\n').find((line) => line.trim() !== '' && !line.startsWith('#') && line.split(/\s+/).length >= 8);
    writeInside(dir, 'masked/notes.md', `- **[PDF]** ${ref(2)} (p. 1): «${phrase}»\n`);
    writeInside(dir, 'tree/a.mjs', '// something else entirely\n');
    const launcher = fileURLToPath(new URL('../../scripts/test-excerpts.ts', import.meta.url));
    const cli = (...args: string[]) => spawnSync(process.execPath, [script, ...args, '--tree', tree], { encoding: 'utf8' });
    const launch = (...args: string[]) => spawnSync(process.execPath, [launcher, ...args], { encoding: 'utf8', env: nestedEnv(undefined) });
    const reasons = { quiet: 'no quoted passages', short: 'every passage is below the thresholds or is masked', masked: 'every passage is below the thresholds or is masked' };
    for (const [label, bad] of [['без цитат', quiet], ['только короткая цитата', short], ['полностью замаскированная цитата', masked]] satisfies [string, string][]) {
      const key = bad === quiet ? 'quiet' : bad === short ? 'short' : 'masked';
      // The valid source alone passes; with the empty one next to it the whole run is refused, whichever comes first.
      assert.equal(cli('--source', good).status, 0, label);
      for (const [order, args, number] of [['после', [good, bad], 2], ['до', [bad, good], 1]] satisfies [string, string[], number][]) {
        const message = new RegExp(`^source ${number} contributes no usable fragments \\(${reasons[key]}`, 'm');
        await assert.rejects(checkExcerpts({ sources: args, tree }), new RegExp(message.source.slice(1)), `${label} (${order}): библиотека`);
        const refused = cli(...args.flatMap((value) => ['--source', value]));
        assert.equal(refused.status, 2, `${label} (${order}): командная строка`);
        assert.match(refused.stderr, message);
        assert.ok(!refused.stdout.includes('no shared runs') && !refused.stderr.includes(dir) && !refused.stdout.includes(dir), `${label} (${order}): без «чисто» и без пути`);
        // The launcher stops before the tests start: code 2, nothing on stdout (no counts, no test report), the same numbered message.
        const stopped = launch(...args.flatMap((value) => ['--source', value]));
        assert.equal(stopped.status, 2, `${label} (${order}): лаунчер`);
        assert.equal(stopped.stdout, '', `${label} (${order}): тесты не запускались`);
        assert.match(stopped.stderr, message);
        assert.ok(!stopped.stderr.includes(dir), `${label} (${order}): лаунчер не печатает путь`);
      }
    }
    // The count per source: files / passages / usable windows.
    const shown = await checkExcerpts({ sources: [good], tree });
    assert.deepEqual(shown.perSource.map(({ files, passages }) => [files, passages]), [[1, 2]]);
    assert.ok((shown.perSource[0] as SourceCount).windows > 0);
    // The second contour refuses the same pairs with a failure too (the test of the public tree is the last line of defence when it is started without the launcher).
    const treeTest = fileURLToPath(new URL('./public-tree.test.ts', import.meta.url));
    for (const bad of [quiet, short, masked]) {
      const failed = spawnSync(process.execPath, ['--test', treeTest], { encoding: 'utf8', env: nestedEnv(encodeSources([good, bad])) });
      assert.notEqual(failed.status, 0, 'тест дерева отказывает при источнике без вклада');
      assert.ok(!`${failed.stdout}${failed.stderr}`.includes(dir));
    }
  } finally { removeTempDir(dir); }
});

test('относительный --source разрешается один раз от папки вызова: проверка до тестов и дочерний запуск читают один и тот же файл, а не два разных по одному относительному пути', async (t) => {
  // The launcher starts `node --test test/excerpts/`, which runs this very file again with the sources in the environment: there the test would start the launcher once more without end.
  if (process.env[SOURCES_ENV] !== undefined) { t.skip('запущен дочерним процессом лаунчера: повторный запуск лаунчера из него не выполняется'); return; }
  const dir = makeTempDir('pn3-excerpts-rel-');
  try {
    // The caller's folder holds a `README.md` with one invented passage; the repository root holds another `README.md` under the very same relative path (the child process starts in the root).
    const words = Array.from({ length: 12 }, (_, i) => `rq${i}wx`).join(' ');
    writeInside(dir, 'README.md', `- **[PDF]** ${ref(5)} (p. 2): «${words}»\n`);
    const repo = fileURLToPath(new URL('../../', import.meta.url));
    const rootCounts = await loadSources({ sources: [join(repo, 'README.md')] }).then(({ perSource }) => `${(perSource[0] as SourceCount).files}/${(perSource[0] as SourceCount).passages}`, () => 'refused');
    assert.notEqual(rootCounts, '1/1', 'предусловие: файл корня репозитория отличается от файла папки вызова');
    const launcher = fileURLToPath(new URL('../../scripts/test-excerpts.ts', import.meta.url));
    const run = (...args: string[]) => spawnSync(process.execPath, [launcher, ...args], { cwd: dir, encoding: 'utf8', env: nestedEnv(undefined), timeout: 240000 });
    for (const relative of ['README.md', join('.', 'README.md'), join('..', basename(dir), 'README.md')]) {
      const result = run('--source', relative);
      const shown = `${result.stdout}${result.stderr}`.replaceAll(dir, '<tmp>').slice(0, 800);
      assert.equal(result.status, 0, `${relative}: ${shown}`);
      // The preflight line and the line of the child run both count the file of the caller's folder: one file, one passage.
      assert.equal([...result.stdout.matchAll(/source 1: 1 file\(s\), 1 passage\(s\), [1-9]\d* usable window\(s\)/g)].length, 2, `${relative}: проверка до тестов и дочерний запуск`);
      assert.match(result.stdout, /sources: 1, source files: 1, quoted passages: 1, index windows: [1-9]\d*, public files checked: [1-9]\d{2,}/, `${relative}: дочерний запуск`);
      assert.ok(!result.stdout.includes(dir) && !result.stdout.includes('rq0wx'), `${relative}: ни путь, ни текст не выводятся`);
    }
    // Two relative paths to different files keep their order and their own counts.
    mkdirInside(dir, 'second');
    writeInside(dir, 'second/notes.md', `- **[PDF]** ${ref(6)} (p. 2): «${words.replaceAll('rq', 'rz')}»\n- **[PDF]** ${ref(7)} (p. 2): «${words.replaceAll('rq', 'ry')}»\n`);
    const two = run('--source', 'README.md', '--source', 'second');
    assert.equal(two.status, 0, `${two.stdout}${two.stderr}`.replaceAll(dir, '<tmp>').slice(0, 800));
    assert.match(two.stdout, /source 1: 1 file\(s\), 1 passage\(s\)/);
    assert.match(two.stdout, /source 2: 1 file\(s\), 2 passage\(s\)/);
    assert.match(two.stdout, /sources: 2, source files: 2, quoted passages: 3,/);
  } finally { removeTempDir(dir); }
});

test('документированная команда не печатает путь источника: `npm --silent run test:excerpts -- …` и `node scripts/test-excerpts.ts …`; обычный `npm run` печатает аргументы (контроль)', async (t) => {
  const dir = makeTempDir('pn3-excerpts-silent-');
  try {
    // A folder with a recognisable name and no quoted passage: the launcher refuses it before any test starts (no recursion into this very file), and every output of the command is searched for the name.
    const marker = 'zzprivate-source-marker';
    const source = join(dir, marker);
    mkdirInside(dir, marker);
    writeInside(dir, `${marker}/plain.md`, 'nothing quoted here\n');
    const seen = (result: SpawnSyncReturns<string>) => `${result.stdout}${result.stderr}`;
    const direct = spawnSync(process.execPath, [fileURLToPath(new URL('../../scripts/test-excerpts.ts', import.meta.url)), '--source', source], { encoding: 'utf8', env: nestedEnv(undefined) });
    assert.equal(direct.status, 2);
    assert.ok(!seen(direct).includes(marker) && !seen(direct).includes(dir), 'прямой запуск не печатает путь');
    const here = dirname(process.execPath);
    const npmCli = [join(here, 'node_modules', 'npm', 'bin', 'npm-cli.js'), join(here, '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js')].find((path) => existsSync(path));
    if (npmCli === undefined) { t.diagnostic('пропущено: npm рядом с исполняемым файлом Node не найден; команда `npm --silent run` не запускалась'); return; }
    const repo = fileURLToPath(new URL('../../', import.meta.url));
    const npm = (...args: string[]) => spawnSync(process.execPath, [npmCli, ...args, 'run', 'test:excerpts', '--', '--source', source], { cwd: repo, encoding: 'utf8', env: nestedEnv(undefined) });
    const silent = npm('--silent');
    assert.equal(silent.status, 2, seen(silent));
    assert.ok(!seen(silent).includes(marker) && !seen(silent).includes(dir), 'именно документированная команда: путь источника не напечатан');
    assert.match(silent.stderr, /^source 1 contributes no usable fragments/m);
    // The control: without --silent npm prints the whole command line, the path included; this is why the manuals warn about it.
    const plain = npm();
    t.diagnostic(`обычный npm run печатает аргументы с путём: ${seen(plain).includes(marker)}`);
  } finally { removeTempDir(dir); }
});
