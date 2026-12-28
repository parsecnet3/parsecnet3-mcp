// SDK operation DeletePassageRole: session S1, risk destructive, domain identifier.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements DeletePassageRole and DeletePassageRoleResponse, types BaseResult, guid; reference docs/en/reference/DeletePassageRole.md and docs/ru/reference/DeletePassageRole.md.
// Результат объявлен BaseResult: по WSDL допустимы наследники; Result≠0 — отказ службы; без квитанции исход неизвестен. Откат и каскады MCP не выполняет.

import { type Declaration, GUID, S1_DESTRUCTIVE, SESSION_ID, field, wire, q } from './declare.ts';

export const declaration = Object.freeze({
  name: 'DeletePassageRole',
  titleStem: 'Удаление роли группового прохода',
  description: 'Удаляет роль группового прохода по roleID. Вход: sessionRef?, roleID. Выход: Result, ErrorMessage. Удаление данных службы; что станет с картами, у которых указана эта роль, не описано, документированного отката нет. MCP не откатывает вызов.',
  domain: 'identifier',
  data: Object.freeze(['access-policy']),
  ...S1_DESTRUCTIVE,
  ...wire('DeletePassageRole', [SESSION_ID, field('roleID', GUID)], q('BaseResult')),
  resultPolicy: 'baseResult',
  paging: 'none',
} satisfies Declaration);
