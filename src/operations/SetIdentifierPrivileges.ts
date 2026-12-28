// SDK operation SetIdentifierPrivileges: session S1, risk security, domain identifier.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements SetIdentifierPrivileges and SetIdentifierPrivilegesResponse, types BaseResult, guid; reference docs/en/reference/SetIdentifierPrivileges.md and docs/ru/reference/SetIdentifierPrivileges.md.
// privilegesMask — xs:long: безопасное JSON-целое или десятичная строка, диапазон проверяется точно (кодек типов); смысл битов MCP не ограничивает. Замена это или добавление битов, PDF не уточняет. Результат объявлен BaseResult (по WSDL допустимы наследники).

import { type Declaration, LONG, S1_SECURITY, SESSION_ID, STRING, field, q, wire } from './declare.ts';

export const declaration = Object.freeze({
  name: 'SetIdentifierPrivileges',
  titleStem: 'Привилегии идентификатора',
  description: 'Устанавливает набор привилегий идентификатора по коду карты cardCode битовой маской privilegesMask (xs:long; значения битов — таблица PDF). Вход: sessionRef?, cardCode?, privilegesMask. Выход: Result, ErrorMessage. Запись меняет данные службы; замена или добавление битов PDF не уточняет. Код карты может сохраниться в истории чата и журналах хоста (зависит от хоста). MCP не откатывает вызов.',
  domain: 'identifier',
  data: Object.freeze(['access-policy']),
  ...S1_SECURITY,
  ...wire('SetIdentifierPrivileges', [SESSION_ID, field('cardCode', STRING, { min: 0 }), field('privilegesMask', LONG)], q('BaseResult')),
  resultPolicy: 'baseResult',
  paging: 'none',
} satisfies Declaration);
