// Тестовый вход интеграции (слои кодека, исполнителя операций и запуска/транспорта вместе): настоящий разбор запуска и настоящий bootstrap интегратора поверх ТЕСТОВОГО реестра с образцами (GetHolidays — S1-чтение,
// DeleteOrgUnit — S1-запись с квитанцией). Никаких двойников и hooks: тот же код, что штатный (parseLaunch → compilePolicy → допуск → сборка → stdio), отличается только реестр хоста.
// Это не публикуемый сервер: штатный вход — src/server.ts со штатным реестром.
import { sampleRegistry } from '../../test/helpers/integ-samples.ts';
import { bootstrap, reportLaunchFailure } from '../../src/kernel/bootstrap.ts';
import { parseLaunch } from '../../src/kernel/config.ts';
import { readCaFile, readConfigFile } from '../../src/kernel/config-file.ts';

const host = { env: process.env, input: process.stdin, output: process.stdout, diagnostics: process.stderr, registry: sampleRegistry };
try {
  const launch = await parseLaunch(process.argv.slice(2), process.env, readConfigFile, readCaFile);
  process.exitCode = await bootstrap(launch, host);
} catch (error) {
  process.exitCode = reportLaunchFailure(error, host);
}
