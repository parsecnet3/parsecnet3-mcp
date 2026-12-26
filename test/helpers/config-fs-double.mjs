// Двойник node:fs/promises для readConfigFile (тесты запуска и конфигурации): подставляется загрузчиком ТОЛЬКО для импорта из src/kernel/config-file.mjs (config-fs-hook.mjs).
// Поведение задаёт тест через `state` (lstat/open); журнал вызовов — `state.log`. Реальной файловой системы и сети не касается.
export const state = { lstat: async () => { throw new Error('lstat не задан'); }, open: async () => { throw new Error('open не задан'); }, log: [] };

export async function lstat(path, options) { state.log.push(['lstat', options]); return state.lstat(path, options); }
export async function open(path, flags) { state.log.push(['open', flags]); return state.open(path, flags); }
