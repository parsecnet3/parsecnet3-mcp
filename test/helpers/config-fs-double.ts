// Двойник node:fs/promises для readConfigFile (тесты запуска и конфигурации): подставляется загрузчиком ТОЛЬКО для импорта из src/kernel/config-file.ts (config-fs-hook.ts).
// Поведение задаёт тест через `state` (lstat/open); журнал вызовов — `state.log`. Реальной файловой системы и сети не касается.
/** Поведение двойника: тест подменяет `lstat` и `open` (результат — дескриптор или статистика, форму задаёт тест); `log` — журнал вызовов `[имя, второй аргумент]`. */
export const state: {
  lstat: (path: string, options?: unknown) => Promise<unknown>;
  open: (path: string, flags?: unknown) => Promise<unknown>;
  log: [string, unknown][];
} = { lstat: async () => { throw new Error('lstat не задан'); }, open: async () => { throw new Error('open не задан'); }, log: [] };

export async function lstat(path: string, options?: unknown): Promise<unknown> { state.log.push(['lstat', options]); return state.lstat(path, options); }
export async function open(path: string, flags?: unknown): Promise<unknown> { state.log.push(['open', flags]); return state.open(path, flags); }
