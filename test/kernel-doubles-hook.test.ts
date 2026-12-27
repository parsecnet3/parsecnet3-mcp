// Подмена модулей слоя XML/SOAP/кодеков двойниками (test/helpers/kernel-doubles-env.mjs) для модулей `.ts`: хук разрешения узнаёт подменяемый модуль по логическому имени в любом из двух
// расширений и ведёт на двойник с тем расширением, которое у двойника есть. Контрольная часть различает режимы на настоящих загрузках: при двойнике реальный модуль НЕ выполняется
// (его побочный эффект не наступает), без двойника — выполняется. Деревья синтетические, во временном каталоге теста.
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { join } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { createResolveHook } from './helpers/kernel-doubles-env.mjs';
import { linkInside, removeInside, withTempTreeAsync as withTree } from './helpers/temp-tree.ts';

const MARK = 'pn3DoublesHookRealModuleRan';

/** Адрес каталога со слешем в конце (так хук отличает каталог от файла). */
const dirUrl = (root: string, name: string): URL => pathToFileURL(`${join(root, name)}/`);
const hookFor = (root: string) => createResolveHook({ kernelRoot: dirUrl(root, 'kernel').href, shimsRoot: dirUrl(root, 'shims'), replaced: new Set(['xml', 'types']), trustedRoot: dirUrl(root, '') });
const asResolved = (url: string) => ({ url, format: 'module' });

test('хук подмены: `kernel/xml` и `kernel/types` в расширении `.ts` и `.mjs` ведут на двойник с его расширением; остальное не меняется', () => {
  return withTree({ 'shims/xml.ts': '', 'shims/types.mjs': '' }, (root) => {
    const resolve = hookFor(root);
    const urlOf = (...parts: string[]): string => pathToFileURL(join(root, ...parts)).href;
    const next = (specifier: string): { url: string; format: string } => asResolved(specifier);
    assert.equal(resolve(urlOf('kernel', 'xml.ts'), {}, next).url, urlOf('shims', 'xml.ts'));
    assert.equal(resolve(urlOf('kernel', 'xml.mjs'), {}, next).url, urlOf('shims', 'xml.ts'), 'расширение двойника не зависит от расширения реального модуля');
    assert.equal(resolve(urlOf('kernel', 'types.ts'), {}, next).url, urlOf('shims', 'types.mjs'));
    assert.equal(resolve(urlOf('kernel', 'types.mjs'), {}, next).url, urlOf('shims', 'types.mjs'));
    // Не подменяются: другой модуль ядра, модуль с общим началом имени, файл вне ядра, не исходник.
    for (const untouched of [urlOf('kernel', 'session.ts'), urlOf('kernel', 'xml-helpers.ts'), urlOf('kernel', 'sub', 'xml.ts'), urlOf('other', 'xml.ts'), urlOf('kernel', 'xml.json'), 'node:fs']) {
      assert.equal(resolve(untouched, {}, next).url, untouched, untouched);
    }
  });
});

test('хук подмены: нет двойника или двойник в двух расширениях — ошибка с именем, а не тихая подмена другим файлом', () => {
  return withTree({ 'shims/types.mjs': '', 'shims/types.ts': '' }, (root) => {
    const resolve = hookFor(root);
    const next = (specifier: string): { url: string; format: string } => asResolved(specifier);
    assert.throws(() => resolve(pathToFileURL(join(root, 'kernel', 'xml.ts')).href, {}, next), /No module shims\/xml\.\(mjs\|ts\)/);
    assert.throws(() => resolve(pathToFileURL(join(root, 'kernel', 'types.ts')).href, {}, next), /The module shims\/types exists in two extensions: shims\/types\.mjs \+ shims\/types\.ts/);
  });
});

test('контроль режимов на настоящей загрузке: при двойнике реальный `.ts` не выполняется и потребитель получает двойник; без хука выполняется реальный', async () => {
  const files = {
    'kernel/xml.ts': `Reflect.set(globalThis, '${MARK}', true);\nexport const kind: string = 'real';\n`,
    'shims/xml.ts': "export const kind: string = 'double';\n",
    'with-double.ts': "import { kind } from './kernel/xml.ts';\nexport { kind };\n",
    'without-double.ts': "import { kind } from './kernel/xml.ts';\nexport { kind };\n",
  };
  await withTree(files, async (root) => {
    Reflect.deleteProperty(globalThis, MARK);
    const handle = registerHooks({ resolve: hookFor(root) });
    try {
      const doubled: { kind: string } = await import(pathToFileURL(join(root, 'with-double.ts')).href);
      assert.equal(doubled.kind, 'double', 'потребитель получил двойник');
      assert.equal(Reflect.get(globalThis, MARK), undefined, 'реальный модуль не выполнялся');
    } finally { handle.deregister(); }
    // Контроль: тот же импорт без хука выполняет реальный модуль — признак виден, различие режимов настоящее.
    const real: { kind: string } = await import(pathToFileURL(join(root, 'without-double.ts')).href);
    assert.equal(real.kind, 'real');
    assert.equal(Reflect.get(globalThis, MARK), true, 'без хука реальный модуль выполнился');
    Reflect.deleteProperty(globalThis, MARK);
  });
});

test('хук подмены: `?запрос`, `#фрагмент` и процентная запись имени не уводят подменяемый модуль от двойника (расширения `.mjs` и `.ts`); соседние имена с теми же суффиксами не подменяются', () => {
  return withTree({ 'shims/xml.ts': '', 'shims/types.mjs': '' }, (root) => {
    const resolve = hookFor(root);
    const urlOf = (...parts: string[]): string => pathToFileURL(join(root, ...parts)).href;
    const next = (specifier: string): { url: string; format: string } => asResolved(specifier);
    for (const suffix of ['?sample', '#sample', '?a=1&b=2#c', '?']) {
      assert.equal(resolve(`${urlOf('kernel', 'xml.ts')}${suffix}`, {}, next).url, urlOf('shims', 'xml.ts'), `xml.ts${suffix}`);
      assert.equal(resolve(`${urlOf('kernel', 'xml.mjs')}${suffix}`, {}, next).url, urlOf('shims', 'xml.ts'), `xml.mjs${suffix}`);
      assert.equal(resolve(`${urlOf('kernel', 'types.mjs')}${suffix}`, {}, next).url, urlOf('shims', 'types.mjs'), `types.mjs${suffix}`);
      assert.equal(resolve(`${urlOf('kernel', 'types.ts')}${suffix}`, {}, next).url, urlOf('shims', 'types.mjs'), `types.ts${suffix}`);
    }
    assert.equal(resolve(`${urlOf('kernel')}/x%6Dl.ts`, {}, next).url, urlOf('shims', 'xml.ts'), 'процентная запись буквы имени');
    for (const untouched of [`${urlOf('kernel', 'xml-helpers.ts')}?sample`, `${urlOf('kernel', 'sub', 'xml.ts')}#sample`, `${urlOf('other', 'xml.ts')}?sample`, `${urlOf('kernel', 'xml.json')}?sample`]) {
      assert.equal(resolve(untouched, {}, next).url, untouched, untouched);
    }
  });
});

for (const extension of ['mjs', 'ts'] as const) {
  for (const suffix of ['?sample', '#sample']) {
    test(`контроль на настоящей загрузке: реальный \`kernel/xml.${extension}${suffix}\` не выполняется при двойнике и выполняется без хука`, async () => {
      const files = {
        [`kernel/xml.${extension}`]: `Reflect.set(globalThis, '${MARK}', true);\nexport const kind = 'real';\n`,
        'shims/xml.ts': "export const kind: string = 'double';\n",
        [`consumer-${extension}.ts`]: `import { kind } from './kernel/xml.${extension}${suffix}';\nexport { kind };\n`,
        [`plain-${extension}.ts`]: `import { kind } from './kernel/xml.${extension}${suffix}';\nexport { kind };\n`,
      };
      await withTree(files, async (root) => {
        Reflect.deleteProperty(globalThis, MARK);
        const handle = registerHooks({ resolve: hookFor(root) });
        try {
          const doubled: { kind: string } = await import(pathToFileURL(join(root, `consumer-${extension}.ts`)).href);
          assert.equal(doubled.kind, 'double', 'потребитель получил двойник');
          assert.equal(Reflect.get(globalThis, MARK), undefined, 'реальный модуль не выполнялся');
        } finally { handle.deregister(); }
        const real: { kind: string } = await import(pathToFileURL(join(root, `plain-${extension}.ts`)).href);
        assert.equal(real.kind, 'real');
        assert.equal(Reflect.get(globalThis, MARK), true, 'без хука реальный модуль выполнился');
        Reflect.deleteProperty(globalThis, MARK);
      });
    });
  }
}

test('хук подмены: область двойников или ядра — ссылка или junction (сама папка или любая над ней) — отказ при создании хука, до регистрации', async (t) => {
  await withTree({ 'kernel/keep.txt': '' }, async (root) => {
    await withTree({ 'xml.ts': "export const kind: string = 'outside';\n", 'kernel/xml.ts': "export const kind: string = 'outside';\n" }, async (outside) => {
      if (!linkInside(root, 'shims', outside, 'dir', t)) return;
      assert.throws(() => hookFor(root), /The shims area: shims is not a regular folder/);
    });
  });
  await withTree({ 'shims/keep.txt': '' }, async (root) => {
    await withTree({ 'kernel/xml.ts': "export const kind: string = 'outside';\n" }, async (outside) => {
      // `src` — ссылка: областью ядра будет `src/kernel`, до которой загрузчик дошёл бы по чужому каталогу.
      if (!linkInside(root, 'src', outside, 'dir', t)) return;
      const create = (): unknown => createResolveHook({ kernelRoot: dirUrl(root, 'src/kernel').href, shimsRoot: dirUrl(root, 'shims'), replaced: new Set(['xml']), trustedRoot: dirUrl(root, '') });
      assert.throws(create, /The kernel area: src is not a regular folder/);
    });
  });
  await withTree({ 'shims/keep.txt': '' }, async (root) => {
    await withTree({ 'x.txt': '' }, async (outside) => {
      if (!linkInside(root, 'kernel', outside, 'dir', t)) return;
      assert.throws(() => hookFor(root), /The kernel area: kernel is not a regular folder/);
    });
  });
});

test('настоящая загрузка: папка `src` подменена ссылкой уже ПОСЛЕ создания хука — хук не пропускает раскрытый путь через next(): загрузка отказывает, реальный модуль из чужого каталога не выполняется', async (t) => {
  const marker = `export const kind: string = 'real';\nReflect.set(globalThis, '${MARK}', true);\n`;
  await withTree({ 'src/kernel/keep.txt': '', 'shims/xml.ts': "export const kind: string = 'double';\n", 'consumer.ts': "import { kind } from './src/kernel/xml.ts';\nexport { kind };\n" }, async (root) => {
    await withTree({ 'kernel/xml.ts': marker }, async (outside) => {
      const resolve = createResolveHook({ kernelRoot: dirUrl(root, 'src/kernel').href, shimsRoot: dirUrl(root, 'shims'), replaced: new Set(['xml']), trustedRoot: dirUrl(root, '') });
      removeInside(root, 'src');
      if (!linkInside(root, 'src', outside, 'dir', t)) return;
      Reflect.deleteProperty(globalThis, MARK);
      const handle = registerHooks({ resolve });
      try {
        // Относительный импорт через ссылку и адрес `file:` через неё — оба отказывают; ни один не выполняет модуль-маркер.
        await assert.rejects(import(pathToFileURL(join(root, 'consumer.ts')).href), /is in the kernel area but resolves to .*: a link or a junction on the way, refused/);
        await assert.rejects(import(pathToFileURL(join(root, 'src', 'kernel', 'xml.ts')).href), /is in the kernel area but resolves to/);
        assert.equal(Reflect.get(globalThis, MARK), undefined, 'реальный модуль из чужого каталога не выполнялся');
      } finally { handle.deregister(); Reflect.deleteProperty(globalThis, MARK); }
    });
  });
});

test('хук подмены: тот же путь на другом узле (`file://example-host/…`, UNC) не заменяется двойником; пустой хост и `localhost` — заменяются; чужой модуль двойник не получает', () => {
  return withTree({ 'shims/xml.ts': '', 'shims/types.mjs': '' }, (root) => {
    const resolve = hookFor(root);
    const next = (specifier: string): { url: string; format: string } => asResolved(specifier);
    const local = pathToFileURL(join(root, 'kernel', 'xml.ts')).href;
    assert.match(local, /^file:\/\/\/[^/]/, 'локальный адрес — с пустым хостом');
    const path = local.slice('file://'.length);
    const doubled = pathToFileURL(join(root, 'shims', 'xml.ts')).href;
    assert.equal(resolve(local, {}, next).url, doubled);
    assert.equal(resolve(`file://localhost${path}`, {}, next).url, doubled, 'localhost — этот же узел');
    assert.equal(resolve(`file://LOCALHOST${path}`, {}, next).url, doubled);
    for (const host of ['example-host', 'example-host.example', '192.0.2.7', 'nas']) {
      for (const suffix of ['', '?sample', '#sample']) {
        const foreign = `file://${host}${path}${suffix}`;
        assert.equal(resolve(foreign, {}, next).url, new URL(foreign).href, `${host}${suffix}: чужой узел не подменяется`);
      }
    }
    // Контроль прежнего поведения: сравнение одного pathname подставило бы двойник и для чужого узла.
    assert.equal(new URL(`file://example-host${path}`).pathname, new URL(local).pathname);
  });
});
