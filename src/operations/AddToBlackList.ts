// SDK operation AddToBlackList: session S1, risk security, domain blacklist.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements AddToBlackList and AddToBlackListResponse, types BaseResult, guid; reference docs/en/reference/AddToBlackList.md and docs/ru/reference/AddToBlackList.md.
// Метки равны базовой строке (domain blacklist, risk security, data personal): дельты риска нет. Результат объявлен BaseResult; Result≠0 — отказ службы; без квитанции исход неизвестен. MCP не откатывает вызов.

import { type Declaration, GUID, S1_SECURITY, SESSION_ID, field, q, wire } from './declare.ts';

export const declaration = Object.freeze({
  name: 'AddToBlackList',
  titleStem: 'Добавление субъекта в чёрный список',
  description: 'Добавляет субъекта доступа personID в чёрный список. Вход: sessionRef?, personID. Выход: Result, ErrorMessage. Как список влияет на проходы, SDK не описывает; в PNOffice операция не поддерживается. Запись меняет данные службы о человеке. MCP не откатывает вызов.',
  domain: 'blacklist',
  data: Object.freeze(['personal']),
  ...S1_SECURITY,
  ...wire('AddToBlackList', [SESSION_ID, field('personID', GUID)], q('BaseResult')),
  resultPolicy: 'baseResult',
  paging: 'none',
} satisfies Declaration);
