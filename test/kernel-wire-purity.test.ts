// Модули провода и данных не делают ввода-вывода. Первый тест — наблюдатель попыток Socket.connect (оснастка observed-child добавляет --allow-net, поэтому он доказывает только отсутствие попыток подключения);
// второй — сценарий БЕЗ SOAP (xml, types, schema, wsdl-types) под --permission БЕЗ --allow-net, записи и чтения вне src/: любое обращение к сети или файлам было бы отказом разрешений. Граф зависимостей и запреты гигиены — test/kernel-hygiene.test.ts и test/hygiene.test.ts.
// Сценарии дочерних процессов — файлы `.ts` в test/helpers/ (wire-purity-*-child.ts): их типы проверяет `npm run typecheck`, а Node стирает их при запуске.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { runObserved } from '../acceptance/helpers/observed-child.ts';
import { makeTempDir, removeTempDir } from './helpers/temp-tree.ts';

const SRC = fileURLToPath(new URL('../src/', import.meta.url));
const SOAP_CHILD = fileURLToPath(new URL('./helpers/wire-purity-soap-child.ts', import.meta.url));
const TYPES_CHILD = fileURLToPath(new URL('./helpers/wire-purity-types-child.ts', import.meta.url));
const NET_DENIED_CHILD = fileURLToPath(new URL('./helpers/wire-purity-net-denied-child.ts', import.meta.url));

test('xml, soap, types, schema и wsdl-types: наблюдатель не видит ни одной попытки подключения, stdout/stderr пусты, кроме маркера результата', async () => {
  const work = makeTempDir('pn3-wire-pure-');
  try {
    const env = Object.fromEntries(['TEMP', 'TMP', 'SystemRoot', 'WINDIR'].filter((key) => process.env[key]).map((key) => [key, process.env[key]]));
    const run = await runObserved({ flags: [`--allow-fs-read=${SRC}`, `--allow-fs-read=${SOAP_CHILD}`], script: SOAP_CHILD, cwd: work, env });
    assert.equal(run.stderr, '');
    assert.match(run.stdout, /^wire-ok \d+ 1 0$/);
    assert.deepEqual([run.code, run.observer.attempts], [0, 0]);
  } finally {
    removeTempDir(work);
  }
});

test('xml, types, schema и wsdl-types (без SOAP) под --permission без --allow-net, без записи и без чтения вне src/: сценарий выполняется (сеть и файлы недоступны по разрешениям)', async () => {
  const work = makeTempDir('pn3-wire-pure2-');
  try {
    const env = Object.fromEntries(['TEMP', 'TMP', 'SystemRoot', 'WINDIR'].filter((key) => process.env[key]).map((key) => [key, process.env[key]]));
    const run = spawnSync(process.execPath, ['--permission', '--disable-warning=ExperimentalWarning', `--allow-fs-read=${SRC}`, `--allow-fs-read=${TYPES_CHILD}`, TYPES_CHILD], { cwd: work, env, encoding: 'utf8', timeout: 20000 });
    assert.deepEqual([run.status, run.stdout, run.stderr], [0, 'OK 1 0 a', '']);
    // Контроль запускает файл, а не строку `-e`: право чтения — только на сам файл (сети по-прежнему нет в списке прав).
    const denied = spawnSync(process.execPath, ['--permission', '--disable-warning=ExperimentalWarning', `--allow-fs-read=${NET_DENIED_CHILD}`, NET_DENIED_CHILD], { cwd: work, env, encoding: 'utf8', timeout: 20000 });
    assert.equal(denied.stdout, 'ERR_ACCESS_DENIED', 'контроль: без --allow-net сама песочница отказывает в сети');
  } finally {
    removeTempDir(work);
  }
});
