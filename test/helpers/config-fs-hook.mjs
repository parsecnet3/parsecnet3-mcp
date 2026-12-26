// Загрузчик: импорт `node:fs/promises` из src/kernel/config-file.mjs заменяется двойником config-fs-double.mjs (остальные модули не затронуты). Действует на импорты ПОСЛЕ вызова.
import { registerHooks } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const DOUBLE = pathToFileURL(fileURLToPath(new URL('./config-fs-double.mjs', import.meta.url))).href;
const TARGET = pathToFileURL(fileURLToPath(new URL('../../src/kernel/config-file.mjs', import.meta.url))).href;

export function installFsDouble() {
  registerHooks({
    resolve(specifier, context, nextResolve) {
      if ((specifier === 'node:fs/promises' || specifier === 'fs/promises') && context.parentURL === TARGET) return { url: DOUBLE, shortCircuit: true };
      return nextResolve(specifier, context);
    },
  });
}
