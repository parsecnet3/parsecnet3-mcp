// Единственное назначение: статически подключить модули ядра к src/server.ts
// (test/distribution.test.ts требует литеральных относительных импортов без glob).
// Экспорты: контрактные точки входа модулей ядра и src/registry.ts (без пересечений имён).
// Потребляет: все модули ядра и реестр. Побочных эффектов нет: ни ввода-вывода, ни сети, ни чтения файлов и окружения при импорте;
// наблюдаемое поведение точки входа и листинга инструментов не меняется. Никто из модулей ядра не импортирует index.ts и bootstrap.ts.

export * from './shared.ts';
export * from './xml.ts';
export * from './soap.ts';
export { compileTypes, decodeRecord, encodeFields, typeModelOf } from './types.ts';
export * from './schema.ts';
export * from './wsdl-types.ts';
export * from './errors.ts';
export * from './annotations.ts';
export * from './limits.ts';
export * from './refs.ts';
export * from './session.ts';
export * from './pagination.ts';
export * from './operation.ts';
export * from './config.ts';
export * from './config-file.ts';
export * from './transport.ts';
export * from './rpc-tools.ts';
export * from './bootstrap.ts';
export * from './revision.ts';
export * from '../registry.ts';
