// SDK operation DeletePersonBioIdentifier: session S1, risk destructive, domain biometrics.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements DeletePersonBioIdentifier and DeletePersonBioIdentifierResponse, types BaseResult, guid; reference docs/en/reference/DeletePersonBioIdentifier.md and docs/ru/reference/DeletePersonBioIdentifier.md.
// systemID и bioID — необязательные строки (пропуск, "" и пробелы различаются на проводе); что удаляется при пропуске, PDF не описывает, MCP значений не подставляет. Результат — BaseResult, без квитанции исход неизвестен.

import { type Declaration, GUID, S1_DESTRUCTIVE, SESSION_ID, STRING, field, q, wire } from './declare.ts';

export const declaration = Object.freeze({
  name: 'DeletePersonBioIdentifier',
  titleStem: 'Удаление биометрического идентификатора субъекта',
  description: 'Удаляет биометрический идентификатор субъекта по personID, systemID и bioID. Вход: sessionRef?, personID, systemID?, bioID?. Выход: Result, ErrorMessage. Удаление данных службы; что удаляется при пропуске systemID или bioID, не описано (возможно, больше записей). MCP значений не подставляет и не откатывает вызов.',
  domain: 'biometrics',
  data: Object.freeze(['biometrics']),
  ...S1_DESTRUCTIVE,
  ...wire('DeletePersonBioIdentifier', [SESSION_ID, field('personID', GUID), field('systemID', STRING, { min: 0 }), field('bioID', STRING, { min: 0 })], q('BaseResult')),
  resultPolicy: 'baseResult',
  paging: 'none',
} satisfies Declaration);
