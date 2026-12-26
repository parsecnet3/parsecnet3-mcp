// Оснастка исполнителя операций: подмена модулей слоя XML/SOAP/кодеков типов двойниками (test/helpers/kernel-xsd-doubles.mjs) на время теста. Исполнитель по графу зависимостей импортирует
// xml/soap/types/schema/wsdl-types статически, поэтому подмена идёт хуком разрешения модулей. Хук нужно зарегистрировать ДО динамического импорта src: тест вызывает
// `await loadKernel()` и берёт модули из результата. При REAL_TYPE_LAYER=1 подмены нет (те же тесты можно прогнать на реальных модулях слоя XML/SOAP/кодеков: тесты не опираются на формы двойников,
// кроме выбора типов из kernel-xsd-doubles.TYPES — для реальных модулей их подставит `compileTypes(WSDL_TYPES)`).
// Модули — `.mjs` и `.ts` (одно логическое имя — один файл): хук узнаёт подменяемый модуль по логическому имени и ведёт на двойник с тем расширением, которое есть у двойника;
// импорты оснастки находят файл по логическому имени так же (scripts/lib/source-files.ts), поэтому переименование модулей слоя не отключает подмену молча.
import { registerHooks } from 'node:module';
import { resolveSourceModule, sourceExtension } from '../../scripts/lib/source-files.ts';

const kernelUrl = new URL('../../src/kernel/', import.meta.url);
const helpersUrl = new URL('./', import.meta.url);
const shimsUrl = new URL('./kernel-xsd-shims/', import.meta.url);
const REPLACED = new Set(['xml', 'soap', 'types', 'schema', 'wsdl-types']);
let registered = false;

/** URL модуля `<name>.mjs|ts` в каталоге: ровно один из двух файлов существует (иначе ошибка), путь собирается из найденного. */
const moduleUrl = (directory, name) => new URL(resolveSourceModule(directory, name), directory).href;

/**
 * Хук разрешения: модуль `<kernel>/<имя>` из набора REPLACED (с любым из двух расширений) заменяется двойником `<shims>/<имя>`; остальное — без изменений.
 * Корни и поиск двойника внедряются, чтобы поведение проверялось на синтетическом дереве `.ts` (test/kernel-doubles-hook.test.ts).
 */
export function createResolveHook({ kernelRoot = kernelUrl.href, shimsRoot = shimsUrl, replaced = REPLACED } = {}) {
  const root = kernelRoot.toLowerCase();
  const directory = new URL(shimsRoot);
  return function resolve(specifier, context, next) {
    const resolved = next(specifier, context);
    const url = resolved.url.toLowerCase();
    if (url.startsWith(root)) {
      const extension = sourceExtension(url);
      if (extension !== null) {
        const name = url.slice(root.length, -extension.length);
        if (replaced.has(name)) return { ...resolved, url: moduleUrl(directory, name) };
      }
    }
    return resolved;
  };
}

function register() {
  if (registered || process.env.REAL_TYPE_LAYER === '1') return;
  registered = true;
  registerHooks({ resolve: createResolveHook() });
}

/** Модуль ядра по логическому имени (`xml`, `kernel/…` без расширения): как его видит остальной код — при двойнике это двойник, иначе реальный модуль. */
export const kernelModule = (name) => import(moduleUrl(kernelUrl, name));

/**
 * Модули слоя XML/SOAP/кодеков одного выбранного режима: двойник (по умолчанию) либо реальные модули (REAL_TYPE_LAYER=1). Все функции и привязанные поля берутся из ОДНОГО набора; декларации — из kernel-type-decls.mjs
 * (построители не зависят от реализации). `IS_DOUBLE` отличает режимы: тесты, проверяющие сам двойник, в режиме реальных модулей не выполняются, остальные идут как контрактные.
 */
async function selectTypeLayer(decls) {
  if (process.env.REAL_TYPE_LAYER !== '1') return import(moduleUrl(helpersUrl, 'kernel-xsd-doubles'));
  const [xml, soap, types, schema, wsdl] = await Promise.all(['xml', 'soap', 'types', 'schema', 'wsdl-types'].map(kernelModule));
  return { ...decls, IS_DOUBLE: false, ...xml, ...soap, ...types, ...schema, ...wsdl };
}

/** Регистрирует подмену и импортирует модули исполнителя операций вместе с выбранным набором модулей слоя XML/SOAP/кодеков. */
export async function loadKernel() {
  register();
  const decls = await import(moduleUrl(helpersUrl, 'kernel-type-decls'));
  const [errors, annotations, limits, refs, session, pagination, operation, shared, typeLayer] = await Promise.all([
    ...['errors', 'annotations', 'limits', 'refs', 'session', 'pagination', 'operation', 'shared'].map(kernelModule), selectTypeLayer(decls)]);
  return { errors, annotations, limits, refs, session, pagination, operation, shared, typeLayer, realTypeLayer: process.env.REAL_TYPE_LAYER === '1' };
}
