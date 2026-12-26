// Единственное назначение: статически подключить модули ядра к src/server.mjs
// (test/distribution.test.mjs требует литеральных относительных импортов без glob).
// Экспорты: контрактные точки входа модулей ядра и src/registry.mjs (без пересечений имён).
// Потребляет: все модули ядра и реестр. Побочных эффектов нет: ни ввода-вывода, ни сети, ни чтения файлов и окружения при импорте;
// наблюдаемое поведение точки входа и листинга инструментов не меняется. Никто из модулей ядра не импортирует index.mjs и bootstrap.mjs.

export * from './shared.mjs';
export * from './xml.mjs';
export * from './soap.mjs';
export { compileTypes, decodeRecord, encodeFields, typeModelOf } from './types.mjs';
export * from './schema.mjs';
export * from './wsdl-types.mjs';
export * from './errors.mjs';
export * from './annotations.mjs';
export * from './limits.mjs';
export * from './refs.mjs';
export * from './session.mjs';
export * from './pagination.mjs';
export * from './operation.mjs';
export * from './config.mjs';
export * from './config-file.mjs';
export * from './transport.mjs';
export * from './rpc-tools.mjs';
export * from './bootstrap.mjs';
export * from './revision.mjs';
export * from '../registry.mjs';
