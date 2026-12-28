// SDK operation DeleteAccessGroup: session S1, risk destructive, domain access-group.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements DeleteAccessGroup and DeleteAccessGroupResponse, types BaseResult, guid; reference docs/en/reference/DeleteAccessGroup.md and docs/ru/reference/DeleteAccessGroup.md.
// Результат объявлен BaseResult: по WSDL допустимы наследники; Result≠0 — отказ службы; без квитанции исход неизвестен. Каскады и откат MCP не выполняет.

import { type Declaration, GUID, S1_DESTRUCTIVE, SESSION_ID, field, q, wire } from './declare.ts';

export const declaration = Object.freeze({
  name: 'DeleteAccessGroup',
  titleStem: 'Удаление группы доступа',
  description: 'Удаляет группу доступа по accessGroupID (только типы «Parsec» и «Автомобильный номер»). Вход: sessionRef?, accessGroupID. Выход: Result, ErrorMessage. Удаление данных службы; что станет с людьми, картами и наследованием, где группа используется, не описано. Документированного отката нет; MCP не откатывает вызов.',
  domain: 'access-group',
  data: Object.freeze(['access-policy']),
  ...S1_DESTRUCTIVE,
  ...wire('DeleteAccessGroup', [SESSION_ID, field('accessGroupID', GUID)], q('BaseResult')),
  resultPolicy: 'baseResult',
  paging: 'none',
} satisfies Declaration);
