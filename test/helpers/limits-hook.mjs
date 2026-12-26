// Установка двойника limits.mjs загрузчиком модулей (module.registerHooks, синхронно, в этом процессе): действует на импорты, выполненные ПОСЛЕ вызова.
// Двойник подставляется только если настоящий src/kernel/limits.mjs — заглушка (строка «Статус: ЗАГЛУШКА»); иначе ничего не меняется.
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const REAL = fileURLToPath(new URL('../../src/kernel/limits.mjs', import.meta.url));
const DOUBLE = pathToFileURL(fileURLToPath(new URL('./limits-double.mjs', import.meta.url))).href;

export const limitsIsStub = () => readFileSync(REAL, 'utf8').includes('Статус: ЗАГЛУШКА');

let installed = false;
export function installLimitsDouble() {
  if (installed || !limitsIsStub()) return limitsIsStub();
  installed = true;
  const realUrl = pathToFileURL(REAL).href;
  registerHooks({
    resolve(specifier, context, nextResolve) {
      const resolved = nextResolve(specifier, context);
      return resolved.url === realUrl ? { ...resolved, url: DOUBLE } : resolved;
    },
  });
  return true;
}
