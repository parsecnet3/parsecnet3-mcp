// Единственная точка входа продукта: ядро напрямую (справка, предпросмотр, serve). Прежняя конфигурация не конвертируется. Командная строка — только `--config`, `--preview`, `--help`; настройки — файл JSON.
import { assertNoLegacyEnv } from './config.mjs';
import { ConfigError } from './errors.mjs';
// Достижимость всех модулей ядра (index без побочных эффектов); режимы запуска разбирает parseLaunch, исполняет bootstrap.
import './kernel/index.mjs';
import { bootstrap, reportLaunchFailure } from './kernel/bootstrap.mjs';
import { parseLaunch } from './kernel/config.mjs';
import { readCaFile, readConfigFile } from './kernel/config-file.mjs';
import { LaunchRefusal } from './kernel/errors.mjs';

async function run(args, env) {
  try {
    assertNoLegacyEnv(env);
    const launch = await parseLaunch(args, env, readConfigFile, readCaFile);
    return await bootstrap(launch, { env, input: process.stdin, output: process.stdout, diagnostics: process.stderr });
  } catch (e) {
    // Отказ запуска до bootstrap (parseLaunch): код 2 с фиксированной причиной без значения флага; устаревшее окружение — код 2; прочее — 1 без текста исключения.
    if (e instanceof LaunchRefusal) return reportLaunchFailure(e, { diagnostics: process.stderr });
    const known = e instanceof ConfigError;
    process.stderr.write((known ? `Ошибка матрицы: ${e.configCode}` : 'Внутренняя ошибка MCP') + '\n');
    return known ? 2 : 1;
  }
}

process.exitCode = await run(process.argv.slice(2), process.env);
