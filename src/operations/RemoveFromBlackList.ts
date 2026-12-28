// SDK operation RemoveFromBlackList: session S1, risk security, domain blacklist.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements RemoveFromBlackList and RemoveFromBlackListResponse, types BaseResult, guid; reference docs/en/reference/RemoveFromBlackList.md and docs/ru/reference/RemoveFromBlackList.md.
// Метки равны базовой строке (domain blacklist, risk security, data personal): дельты риска нет. Результат объявлен BaseResult; Result≠0 — отказ службы; без квитанции исход неизвестен. MCP не откатывает вызов.

import { type Declaration, GUID, S1_SECURITY, SESSION_ID, field, q, wire } from './declare.ts';

export const declaration = Object.freeze({
  name: 'RemoveFromBlackList',
  titleStem: 'Удаление субъекта из чёрного списка',
  description: 'Удаляет субъекта доступа personID из чёрного списка. Вход: sessionRef?, personID. Выход: Result, ErrorMessage. Влияние списка на проходы PDF не описывает; в PNOffice операция не поддерживается. Запись меняет данные службы о человеке. MCP не откатывает вызов.',
  domain: 'blacklist',
  data: Object.freeze(['personal']),
  ...S1_SECURITY,
  ...wire('RemoveFromBlackList', [SESSION_ID, field('personID', GUID)], q('BaseResult')),
  resultPolicy: 'baseResult',
  paging: 'none',
} satisfies Declaration);
