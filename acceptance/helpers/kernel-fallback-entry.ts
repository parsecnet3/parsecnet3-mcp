// Непубликуемый вход для фиксированных профилей листинга: состав не зависит от миграции штатных чтений.
import { bootstrap, reportLaunchFailure } from '../../src/kernel/bootstrap.ts';
import { parseLaunch } from '../../src/kernel/config.ts';
import { readCaFile, readConfigFile } from '../../src/kernel/config-file.ts';
import { REVISION } from '../../src/kernel/revision.ts';
import { bindOperation } from '../../src/operations/bind.ts';
import { GUID, S1_READ, SESSION_ID, field, q, wire } from '../../src/operations/declare.ts';
import { REGISTRY } from '../../src/registry.ts';

// Образцы по WSDL: ответы GetOrgUnitSubItems и GetPersonScheduleFixes.
const samples = new Map<string, readonly [arg: string, resultType: string]>([
  ['GetOrgUnitSubItems', ['orgUnitID', 'ArrayOfBaseObject']],
  ['GetPersonScheduleFixes', ['personID', 'ArrayOfPersonScheduleFix']],
]);
const internal = new Set(['OpenSession', 'CloseSession']);

function profileRegistry(profile: string | undefined) {
  if (profile !== 'modern-pair') throw new Error('Неизвестный тестовый профиль листинга');
  return REGISTRY.filter(({ name }) => samples.has(name) || internal.has(name)).map(({ operation, ...entry }) => {
    const sample = samples.get(entry.name);
    if (sample === undefined) return entry;
    const [arg, resultType] = sample;
    const { domain, data } = REVISION.rowFor(entry.name)!;   // `!`: имя взято из реестра; пустой ответ дал бы то же TypeError при разборе
    const op = bindOperation({
      name: entry.name, titleStem: 'Образец чтения', description: 'Синтетическое определение для проверки листинга.',
      domain: domain!, data, ...S1_READ,   // `!` у domain: kernel/revision.ts ещё не типизирован (выведено `string | undefined`); метка области есть у каждой строки редакции
      ...wire(entry.name, [SESSION_ID, field(arg, GUID)], q(resultType)),
      resultPolicy: 'value', paging: 'local',
    }, entry.wsdl);
    return { ...entry, operation: op };
  });
}

const host = { env: process.env, input: process.stdin, output: process.stdout, diagnostics: process.stderr };
try {
  const registry = profileRegistry(process.env.PN3_TEST_FALLBACK_PROFILE);
  const launch = await parseLaunch(process.argv.slice(2), process.env, readConfigFile, readCaFile);
  process.exitCode = await bootstrap(launch, { ...host, registry });
} catch (error) {
  process.exitCode = reportLaunchFailure(error, host);
}
