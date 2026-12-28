// Единственная точка входа продукта: ядро напрямую (справка, предпросмотр, serve). Прежняя конфигурация не конвертируется. Командная строка — только `--config`, `--preview`, `--help`; настройки — файл JSON.
import type { ExitCode, StartEnv } from '../contracts/kernel.d.mts';
import { assertNoLegacyEnv } from './config.ts';
import { ConfigError } from './errors.ts';
// Достижимость всех модулей ядра (index без побочных эффектов); режимы запуска разбирает parseLaunch, исполняет bootstrap.
import './kernel/index.ts';
import { bootstrap, reportLaunchFailure } from './kernel/bootstrap.ts';
import { parseLaunch } from './kernel/config.ts';
import { readCaFile, readConfigFile } from './kernel/config-file.ts';
import { LaunchRefusal } from './kernel/errors.ts';

async function run(args: readonly string[], env: StartEnv): Promise<ExitCode> {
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
