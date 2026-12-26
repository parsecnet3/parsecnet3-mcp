// Оснастка исполнителя операций: подмена модулей слоя XML/SOAP/кодеков типов двойниками (test/helpers/kernel-xsd-doubles.mjs) на время теста. Исполнитель по графу зависимостей импортирует
// xml/soap/types/schema/wsdl-types статически, поэтому подмена идёт хуком разрешения модулей. Хук нужно зарегистрировать ДО динамического импорта src: тест вызывает
// `await loadKernel()` и берёт модули из результата. При REAL_TYPE_LAYER=1 подмены нет (те же тесты можно прогнать на реальных модулях слоя XML/SOAP/кодеков: тесты не опираются на формы двойников,
// кроме выбора типов из kernel-xsd-doubles.TYPES — для реальных модулей их подставит `compileTypes(WSDL_TYPES)`).
import { registerHooks } from 'node:module';

const root = new URL('../../src/kernel/', import.meta.url).href.toLowerCase();
const shims = new URL('./kernel-xsd-shims/', import.meta.url).href;
const REPLACED = new Set(['xml', 'soap', 'types', 'schema', 'wsdl-types']);
let registered = false;

function register() {
  if (registered || process.env.REAL_TYPE_LAYER === '1') return;
  registered = true;
  registerHooks({
    resolve(specifier, context, next) {
      const resolved = next(specifier, context);
      const url = resolved.url.toLowerCase();
      if (url.startsWith(root) && url.endsWith('.mjs')) {
        const name = url.slice(root.length, -4);
        if (REPLACED.has(name)) return { ...resolved, url: `${shims}${name}.mjs` };
      }
      return resolved;
    },
  });
}

/**
 * Модули слоя XML/SOAP/кодеков одного выбранного режима: двойник (по умолчанию) либо реальные модули (REAL_TYPE_LAYER=1). Все функции и привязанные поля берутся из ОДНОГО набора; декларации — из kernel-type-decls.mjs
 * (построители не зависят от реализации). `IS_DOUBLE` отличает режимы: тесты, проверяющие сам двойник, в режиме реальных модулей не выполняются, остальные идут как контрактные.
 */
async function selectTypeLayer(decls) {
  if (process.env.REAL_TYPE_LAYER !== '1') return import('./kernel-xsd-doubles.mjs');
  const [xml, soap, types, schema, wsdl] = await Promise.all(['xml', 'soap', 'types', 'schema', 'wsdl-types'].map((name) => import(`../../src/kernel/${name}.mjs`)));
  return { ...decls, IS_DOUBLE: false, ...xml, ...soap, ...types, ...schema, ...wsdl };
}

/** Регистрирует подмену и импортирует модули исполнителя операций вместе с выбранным набором модулей слоя XML/SOAP/кодеков. */
export async function loadKernel() {
  register();
  const load = (name) => import(`../../src/kernel/${name}.mjs`);
  const decls = await import('./kernel-type-decls.mjs');
  const [errors, annotations, limits, refs, session, pagination, operation, shared, typeLayer] = await Promise.all([
    load('errors'), load('annotations'), load('limits'), load('refs'), load('session'), load('pagination'), load('operation'), load('shared'), selectTypeLayer(decls)]);
  return { errors, annotations, limits, refs, session, pagination, operation, shared, typeLayer, realTypeLayer: process.env.REAL_TYPE_LAYER === '1' };
}