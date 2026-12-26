// Непубликуемый вход для фиксированных профилей листинга: состав не зависит от миграции штатных чтений.
import { bootstrap, reportLaunchFailure } from '../../src/kernel/bootstrap.mjs';
import { parseLaunch } from '../../src/kernel/config.mjs';
import { readCaFile, readConfigFile } from '../../src/kernel/config-file.mjs';
import { REVISION } from '../../src/kernel/revision.mjs';
import { bindOperation } from '../../src/operations/bind.mjs';
import { GUID, S1_READ, SESSION_ID, field, q, wire } from '../../src/operations/declare.mjs';
import { REGISTRY } from '../../src/registry.mjs';

// Образцы по WSDL: ответы GetOrgUnitSubItems и GetPersonScheduleFixes.
const samples = new Map([
  ['GetOrgUnitSubItems', ['orgUnitID', 'ArrayOfBaseObject']],
  ['GetPersonScheduleFixes', ['personID', 'ArrayOfPersonScheduleFix']],
]);
const internal = new Set(['OpenSession', 'CloseSession']);

function profileRegistry(profile) {
  if (profile !== 'modern-pair') throw new Error('Неизвестный тестовый профиль листинга');
  return REGISTRY.filter(({ name }) => samples.has(name) || internal.has(name)).map(({ operation, ...entry }) => {
    const sample = samples.get(entry.name);
    if (sample === undefined) return entry;
    const [arg, resultType] = sample;
    const { domain, data } = REVISION.rowFor(entry.name);
    const op = bindOperation({
      name: entry.name, titleStem: 'Образец чтения', description: 'Синтетическое определение для проверки листинга.',
      domain, data, ...S1_READ,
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
