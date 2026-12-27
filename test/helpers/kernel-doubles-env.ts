// Оснастка исполнителя операций: подмена модулей слоя XML/SOAP/кодеков типов двойниками (test/helpers/kernel-xsd-doubles.ts) на время теста. Исполнитель по графу зависимостей импортирует
// xml/soap/types/schema/wsdl-types статически, поэтому подмена идёт хуком разрешения модулей. Хук нужно зарегистрировать ДО динамического импорта src: тест вызывает
// `await loadKernel()` и берёт модули из результата. При REAL_TYPE_LAYER=1 подмены нет (те же тесты можно прогнать на реальных модулях слоя XML/SOAP/кодеков: тесты не опираются на формы двойников,
// кроме выбора типов из kernel-xsd-doubles.TYPES — для реальных модулей их подставит `compileTypes(WSDL_TYPES)`).
// Модули — `.mjs` и `.ts` (одно логическое имя — один файл): хук узнаёт подменяемый модуль по логическому имени и ведёт на двойник с тем расширением, которое есть у двойника;
// импорты оснастки находят файл по логическому имени так же (scripts/lib/source-files.ts), поэтому переименование модулей слоя не отключает подмену молча.
import { registerHooks } from 'node:module';
import type { ResolveFnOutput, ResolveHookContext } from 'node:module';
import { isAbsolute, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { exactDirectory, resolveSourceModule, sourceExtension } from '../../scripts/lib/source-files.ts';

/** Контракт ядра (`contracts/kernel.d.mts`) — один файл на все модули; по модулям он не разбит. */
export type KernelContract = typeof import('../../contracts/kernel.d.mts');
/** Экспорты одного модуля: имена берутся у настоящего файла (то, чего в нём нет, обратиться не даёт), типы — из контракта. Имя, которого нет в контракте, в тип не попадает. */
type Exports<Source> = Pick<KernelContract, Extract<keyof Source, keyof KernelContract>>;
/** Модуль слоя XML/SOAP/кодеков в режиме двойника: набор экспортов двойника (`IS_DOUBLE: true`). */
export type DoublesLayer = typeof import('./kernel-xsd-doubles.ts');
/** Экспорты модулей ядра по логическому имени. У пяти подменяемых модулей результат зависит от режима: шим из kernel-xsd-shims/ (двойник) либо настоящий модуль (REAL_TYPE_LAYER=1), поэтому тип — объединение экспортов шима и настоящего файла, а доступно только общее. */
export type KernelModules = {
  errors: Exports<typeof import('../../src/kernel/errors.ts')>; annotations: Exports<typeof import('../../src/kernel/annotations.ts')>; limits: Exports<typeof import('../../src/kernel/limits.ts')>;
  refs: Exports<typeof import('../../src/kernel/refs.ts')>; session: Exports<typeof import('../../src/kernel/session.ts')>; pagination: Exports<typeof import('../../src/kernel/pagination.ts')>;
  operation: Exports<typeof import('../../src/kernel/operation.ts')>; shared: Exports<typeof import('../../src/kernel/shared.ts')>;
  xml: Exports<typeof import('../../src/kernel/xml.ts')> | typeof import('./kernel-xsd-shims/xml.ts'); soap: Exports<typeof import('../../src/kernel/soap.ts')> | typeof import('./kernel-xsd-shims/soap.ts');
  types: Exports<typeof import('../../src/kernel/types.ts')> | typeof import('./kernel-xsd-shims/types.ts'); schema: Exports<typeof import('../../src/kernel/schema.ts')> | typeof import('./kernel-xsd-shims/schema.ts');
  'wsdl-types': Exports<typeof import('../../src/kernel/wsdl-types.ts')> | typeof import('./kernel-xsd-shims/wsdl-types.ts');
};
/** Построители деклараций типов (kernel-type-decls.ts): общие для обоих режимов. */
export type TypeDecls = typeof import('./kernel-type-decls.ts');
/** Слой XML/SOAP/кодеков в режиме настоящих модулей: декларации плюс экспорты пяти настоящих модулей; у него нет экспортов двойника (`allFields`, `lookup`, `derivedOf`, …). */
export type RealLayer = TypeDecls & Exports<typeof import('../../src/kernel/xml.ts')> & Exports<typeof import('../../src/kernel/soap.ts')> & Exports<typeof import('../../src/kernel/types.ts')>
  & Exports<typeof import('../../src/kernel/schema.ts')> & Exports<typeof import('../../src/kernel/wsdl-types.ts')> & { readonly IS_DOUBLE: false };
/** Слой выбранного режима: различается по `IS_DOUBLE`. */
export type TypeLayer = DoublesLayer | RealLayer;

// Доверенный корень — корень репозитория: пути модулей разрешаются от него, и каждая папка пути (`src`, `test`, …) проверяется как папка, а не только последняя.
const repositoryUrl = new URL('../../', import.meta.url);
const kernelUrl = new URL('../../src/kernel/', import.meta.url);
const shimsUrl = new URL('./kernel-xsd-shims/', import.meta.url);
const REPLACED = new Set(['xml', 'soap', 'types', 'schema', 'wsdl-types']);
let registered = false;

/** Путь папки `directory` от доверенного корня, через `/`; папка вне корня — ошибка. */
function areaOf(trusted: URL, directory: URL): string {
  const path = relative(fileURLToPath(trusted), fileURLToPath(directory)).split(sep).join('/');
  if (path === '..' || path.startsWith('../') || isAbsolute(path)) throw new Error(`${fileURLToPath(directory)} is not below ${fileURLToPath(trusted)}`);
  return path;
}

/** URL модуля `<name>.mjs|ts` в папке `area` доверенного корня: ровно один из двух файлов существует (иначе ошибка), путь собирается из найденного, каждая папка пути проверена. */
const moduleUrl = (trusted: URL, area: string, name: string): string => new URL(resolveSourceModule(trusted, area === '' ? name : `${area}/${name}`), trusted).href;

/**
 * Хук разрешения: модуль `<kernel>/<имя>` из набора REPLACED (с любым из двух расширений) заменяется двойником `<shims>/<имя>`; остальное — без изменений.
 * Корни и поиск двойника внедряются, чтобы поведение проверялось на синтетическом дереве `.ts` (test/kernel-doubles-hook.test.ts).
 */
export type ResolveHookOptions = { kernelRoot?: string; shimsRoot?: URL; replaced?: ReadonlySet<string>; trustedRoot?: URL };
/** Контекст и следующий шаг разрешения в том виде, в каком хук их использует (контекст читается только по `parentURL`; тесты передают `{}`). */
type HookContext = Partial<ResolveHookContext>;
type HookNext = (specifier: string, context?: HookContext) => ResolveFnOutput;

export function createResolveHook({ kernelRoot = kernelUrl.href, shimsRoot = shimsUrl, replaced = REPLACED, trustedRoot = repositoryUrl }: ResolveHookOptions = {}) {
  const root = decodeURIComponent(new URL(kernelRoot).pathname).toLowerCase();
  const shimsArea = areaOf(trustedRoot, new URL(shimsRoot));
  // Области ядра и двойников — обычные папки от доверенного корня (ни ссылки, ни junction, ни другого регистра ни у одной папки пути): иначе загрузчик раскрыл бы ссылку, настоящий
  // путь не совпал бы с областью, и реальный модуль выполнился бы без подмены. Проверка идёт до регистрации хука; отсутствующая папка — не ошибка (модулей в ней нет).
  for (const [what, area] of [['The kernel area', areaOf(trustedRoot, new URL(kernelRoot))], ['The shims area', shimsArea]] as const) if (area !== '') exactDirectory(fileURLToPath(trustedRoot), area.split('/'), what);
  return function resolve(specifier: string, context: HookContext | undefined, next: HookNext): ResolveFnOutput {
    // Адрес, который просят загрузить, — до раскрытия ссылок: если он в области ядра, а результат вне её, ссылка на пути подменила бы модуль; это отказ, а не молчаливая загрузка.
    let asked: string | null = null;
    try { const requested = new URL(specifier, context?.parentURL); if (requested.protocol === 'file:' && (requested.hostname === '' || requested.hostname.toLowerCase() === 'localhost')) asked = decodeURIComponent(requested.pathname).toLowerCase(); } catch { /* не адрес файла */ }
    const resolved = next(specifier, context);
    // Цель определяется по пути разобранного `file:` URL: `?query` и `#fragment` не входят в путь, поэтому `xml.ts?sample` — тот же модуль, что `xml.ts`, и тоже заменяется двойником
    // (двойник берётся без query и fragment, реальный модуль не исполняется ни в какой записи адреса).
    let url: URL;
    try { url = new URL(resolved.url); } catch { return resolved; }
    // Двойник подставляется только вместо модуля этой машины (пустой хост или `localhost`). `file://host/<тот же путь>` — файл на другом узле (на Windows — UNC-путь `\\host\…`):
    // это не модуль ядра этого дерева, поэтому он не заменяется и двойник не получает чужой модуль; решение о нём остаётся за загрузчиком.
    // Известное ограничение: если сам корень репозитория лежит на UNC-пути (`\\узел\ресурс\…`), адреса его модулей тоже с непустым хостом, и подмена не включается — тесты там не поддержаны.
    if (url.protocol !== 'file:' || !(url.hostname === '' || url.hostname.toLowerCase() === 'localhost')) return resolved;
    // Запись `x%6Dl.ts` Node читает как `xml.ts`: имя сравнивается после раскодирования процентов.
    let path: string;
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
export const kernelModule = <N extends keyof KernelModules>(name: N): Promise<KernelModules[N]> => import(moduleUrl(repositoryUrl, 'src/kernel', name));

/**
 * Модули слоя XML/SOAP/кодеков одного выбранного режима: двойник (по умолчанию) либо реальные модули (REAL_TYPE_LAYER=1). Все функции и привязанные поля берутся из ОДНОГО набора; декларации — из kernel-type-decls.ts
 * (построители не зависят от реализации). `IS_DOUBLE` отличает режимы: тесты, проверяющие сам двойник, в режиме реальных модулей не выполняются, остальные идут как контрактные.
 */
async function selectTypeLayer(decls: TypeDecls): Promise<TypeLayer> {
  if (process.env.REAL_TYPE_LAYER !== '1') return import(moduleUrl(repositoryUrl, 'test/helpers', 'kernel-xsd-doubles'));
  const [xml, soap, types, schema, wsdl] = await Promise.all((['xml', 'soap', 'types', 'schema', 'wsdl-types'] as const).map(kernelModule)) as [KernelModules['xml'], KernelModules['soap'], KernelModules['types'], KernelModules['schema'], KernelModules['wsdl-types']];
  // `as` выше: результат `map` — массив объединений, а порядок известен; кортеж не даёт спреду размножать объединения (TS2590). Ниже `as`: набор экспортов собирается спредом пяти настоящих модулей; его форму задаёт RealLayer.
  return { ...decls, IS_DOUBLE: false, ...xml, ...soap, ...types, ...schema, ...wsdl } as RealLayer;
}

/** Регистрирует подмену и импортирует модули исполнителя операций вместе с выбранным набором модулей слоя XML/SOAP/кодеков. */
export async function loadKernel() {
  register();
  const decls: TypeDecls = await import(moduleUrl(repositoryUrl, 'test/helpers', 'kernel-type-decls'));
  // `as`: распаковка списка имён теряет кортеж; порядок результатов — порядок имён и набор типов.
  const [errors, annotations, limits, refs, session, pagination, operation, shared, typeLayer] = await Promise.all([
    ...(['errors', 'annotations', 'limits', 'refs', 'session', 'pagination', 'operation', 'shared'] as const).map(kernelModule), selectTypeLayer(decls)]) as [KernelModules['errors'], KernelModules['annotations'], KernelModules['limits'], KernelModules['refs'], KernelModules['session'], KernelModules['pagination'], KernelModules['operation'], KernelModules['shared'], TypeLayer];
  return { errors, annotations, limits, refs, session, pagination, operation, shared, typeLayer, realTypeLayer: process.env.REAL_TYPE_LAYER === '1' };
}
