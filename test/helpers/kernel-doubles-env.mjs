// Оснастка исполнителя операций: подмена модулей слоя XML/SOAP/кодеков типов двойниками (test/helpers/kernel-xsd-doubles.mjs) на время теста. Исполнитель по графу зависимостей импортирует
// xml/soap/types/schema/wsdl-types статически, поэтому подмена идёт хуком разрешения модулей. Хук нужно зарегистрировать ДО динамического импорта src: тест вызывает
// `await loadKernel()` и берёт модули из результата. При REAL_TYPE_LAYER=1 подмены нет (те же тесты можно прогнать на реальных модулях слоя XML/SOAP/кодеков: тесты не опираются на формы двойников,
// кроме выбора типов из kernel-xsd-doubles.TYPES — для реальных модулей их подставит `compileTypes(WSDL_TYPES)`).
// Модули — `.mjs` и `.ts` (одно логическое имя — один файл): хук узнаёт подменяемый модуль по логическому имени и ведёт на двойник с тем расширением, которое есть у двойника;
// импорты оснастки находят файл по логическому имени так же (scripts/lib/source-files.ts), поэтому переименование модулей слоя не отключает подмену молча.
import { registerHooks } from 'node:module';
import { isAbsolute, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { exactDirectory, resolveSourceModule, sourceExtension } from '../../scripts/lib/source-files.ts';

// Доверенный корень — корень репозитория: пути модулей разрешаются от него, и каждая папка пути (`src`, `test`, …) проверяется как папка, а не только последняя.
const repositoryUrl = new URL('../../', import.meta.url);
const kernelUrl = new URL('../../src/kernel/', import.meta.url);
const shimsUrl = new URL('./kernel-xsd-shims/', import.meta.url);
const REPLACED = new Set(['xml', 'soap', 'types', 'schema', 'wsdl-types']);
let registered = false;

/** Путь папки `directory` от доверенного корня, через `/`; папка вне корня — ошибка. */
function areaOf(trusted, directory) {
  const path = relative(fileURLToPath(trusted), fileURLToPath(directory)).split(sep).join('/');
  if (path === '..' || path.startsWith('../') || isAbsolute(path)) throw new Error(`${fileURLToPath(directory)} is not below ${fileURLToPath(trusted)}`);
  return path;
}

/** URL модуля `<name>.mjs|ts` в папке `area` доверенного корня: ровно один из двух файлов существует (иначе ошибка), путь собирается из найденного, каждая папка пути проверена. */
const moduleUrl = (trusted, area, name) => new URL(resolveSourceModule(trusted, area === '' ? name : `${area}/${name}`), trusted).href;

/**
 * Хук разрешения: модуль `<kernel>/<имя>` из набора REPLACED (с любым из двух расширений) заменяется двойником `<shims>/<имя>`; остальное — без изменений.
 * Корни и поиск двойника внедряются, чтобы поведение проверялось на синтетическом дереве `.ts` (test/kernel-doubles-hook.test.ts).
 */
export function createResolveHook({ kernelRoot = kernelUrl.href, shimsRoot = shimsUrl, replaced = REPLACED, trustedRoot = repositoryUrl } = {}) {
  const root = decodeURIComponent(new URL(kernelRoot).pathname).toLowerCase();
  const shimsArea = areaOf(trustedRoot, new URL(shimsRoot));
  // Области ядра и двойников — обычные папки от доверенного корня (ни ссылки, ни junction, ни другого регистра ни у одной папки пути): иначе загрузчик раскрыл бы ссылку, настоящий
  // путь не совпал бы с областью, и реальный модуль выполнился бы без подмены. Проверка идёт до регистрации хука; отсутствующая папка — не ошибка (модулей в ней нет).
  for (const [what, area] of [['The kernel area', areaOf(trustedRoot, new URL(kernelRoot))], ['The shims area', shimsArea]]) if (area !== '') exactDirectory(fileURLToPath(trustedRoot), area.split('/'), what);
  return function resolve(specifier, context, next) {
    // Адрес, который просят загрузить, — до раскрытия ссылок: если он в области ядра, а результат вне её, ссылка на пути подменила бы модуль; это отказ, а не молчаливая загрузка.
    let asked = null;
    try { const requested = new URL(specifier, context?.parentURL); if (requested.protocol === 'file:' && (requested.hostname === '' || requested.hostname.toLowerCase() === 'localhost')) asked = decodeURIComponent(requested.pathname).toLowerCase(); } catch { /* не адрес файла */ }
    const resolved = next(specifier, context);
    // Цель определяется по пути разобранного `file:` URL: `?query` и `#fragment` не входят в путь, поэтому `xml.ts?sample` — тот же модуль, что `xml.ts`, и тоже заменяется двойником
    // (двойник берётся без query и fragment, реальный модуль не исполняется ни в какой записи адреса).
    let url;
    try { url = new URL(resolved.url); } catch { return resolved; }
    // Двойник подставляется только вместо модуля этой машины (пустой хост или `localhost`). `file://host/<тот же путь>` — файл на другом узле (на Windows — UNC-путь `\\host\…`):
    // это не модуль ядра этого дерева, поэтому он не заменяется и двойник не получает чужой модуль; решение о нём остаётся за загрузчиком.
    // Известное ограничение: если сам корень репозитория лежит на UNC-пути (`\\узел\ресурс\…`), адреса его модулей тоже с непустым хостом, и подмена не включается — тесты там не поддержаны.
    if (url.protocol !== 'file:' || !(url.hostname === '' || url.hostname.toLowerCase() === 'localhost')) return resolved;
    // Запись `x%6Dl.ts` Node читает как `xml.ts`: имя сравнивается после раскодирования процентов.
    let path;
    try { path = decodeURIComponent(url.pathname).toLowerCase(); } catch { return resolved; }
    if (asked !== null && asked.startsWith(root) && !path.startsWith(root)) throw new Error(`${specifier} is in the kernel area but resolves to ${resolved.url}: a link or a junction on the way, refused`);
    if (path.startsWith(root)) {
      const extension = sourceExtension(path);
      if (extension !== null) {
        const name = path.slice(root.length, -extension.length);
        // Формат берётся загрузчиком по расширению двойника (`format` реального модуля к нему не относится: `.mjs` → `.ts` иначе читался бы как JavaScript).
        if (replaced.has(name)) { const { format: _real, ...rest } = resolved; return { ...rest, url: moduleUrl(trustedRoot, shimsArea, name) }; }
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
export const kernelModule = (name) => import(moduleUrl(repositoryUrl, 'src/kernel', name));

/**
 * Модули слоя XML/SOAP/кодеков одного выбранного режима: двойник (по умолчанию) либо реальные модули (REAL_TYPE_LAYER=1). Все функции и привязанные поля берутся из ОДНОГО набора; декларации — из kernel-type-decls.mjs
 * (построители не зависят от реализации). `IS_DOUBLE` отличает режимы: тесты, проверяющие сам двойник, в режиме реальных модулей не выполняются, остальные идут как контрактные.
 */
async function selectTypeLayer(decls) {
  if (process.env.REAL_TYPE_LAYER !== '1') return import(moduleUrl(repositoryUrl, 'test/helpers', 'kernel-xsd-doubles'));
  const [xml, soap, types, schema, wsdl] = await Promise.all(['xml', 'soap', 'types', 'schema', 'wsdl-types'].map(kernelModule));
  return { ...decls, IS_DOUBLE: false, ...xml, ...soap, ...types, ...schema, ...wsdl };
}

/** Регистрирует подмену и импортирует модули исполнителя операций вместе с выбранным набором модулей слоя XML/SOAP/кодеков. */
export async function loadKernel() {
  register();
  const decls = await import(moduleUrl(repositoryUrl, 'test/helpers', 'kernel-type-decls'));
  const [errors, annotations, limits, refs, session, pagination, operation, shared, typeLayer] = await Promise.all([
    ...['errors', 'annotations', 'limits', 'refs', 'session', 'pagination', 'operation', 'shared'].map(kernelModule), selectTypeLayer(decls)]);
  return { errors, annotations, limits, refs, session, pagination, operation, shared, typeLayer, realTypeLayer: process.env.REAL_TYPE_LAYER === '1' };
}
