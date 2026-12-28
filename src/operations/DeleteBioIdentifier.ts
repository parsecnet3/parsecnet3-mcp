// SDK operation DeleteBioIdentifier: session S1, risk destructive, domain biometrics.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements DeleteBioIdentifier and DeleteBioIdentifierResponse, types BaseResult, guid; reference docs/en/reference/DeleteBioIdentifier.md and docs/ru/reference/DeleteBioIdentifier.md.
// Результат объявлен BaseResult: по WSDL допустимы наследники; Result≠0 — отказ службы; без квитанции исход неизвестен. Откат и предварительные чтения MCP не выполняет, отдельной копии для отката не хранит.

import { type Declaration, GUID, S1_DESTRUCTIVE, SESSION_ID, field, q, wire } from './declare.ts';

export const declaration = Object.freeze({
  name: 'DeleteBioIdentifier',
  titleStem: 'Удаление биометрического идентификатора по ключу',
  description: 'Удаляет биометрический идентификатор по identifierID. Вход: sessionRef?, identifierID. Выход: Result, ErrorMessage. Удаление данных службы; документированного отката нет, отдельной копии для отката MCP не хранит. Если это единственный носитель доступа человека, последствия для прохода не описаны. MCP не откатывает вызов.',
  domain: 'biometrics',
  data: Object.freeze(['biometrics']),
  ...S1_DESTRUCTIVE,
  ...wire('DeleteBioIdentifier', [SESSION_ID, field('identifierID', GUID)], q('BaseResult')),
  resultPolicy: 'baseResult',
  paging: 'none',
} satisfies Declaration);
