// SDK operation CheckRole: session S1, risk read, domain session.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements CheckRole and CheckRoleResponse, types BaseResult, guid; reference docs/en/reference/CheckRole.md and docs/ru/reference/CheckRole.md.

import { type Declaration, S1_READ, SESSION_ID, STRING, field, q, wire } from './declare.ts';

export const declaration = Object.freeze({
  name: 'CheckRole',
  titleStem: 'Проверка права текущего оператора',
  description: 'Проверяет право текущего оператора. Вход: sessionRef?, roleName?. Выход: Result, ErrorMessage и поля допустимого наследника BaseResult. Только чтение; при внутреннем входе открытие и закрытие сеанса могут попасть в аудит службы.',
  domain: 'session',
  data: Object.freeze(['operator-role']),
  ...S1_READ,
  ...wire('CheckRole', [SESSION_ID, field('roleName', STRING, { min: 0 })], q('BaseResult')),
  resultPolicy: 'baseResult',
  paging: 'none',
} satisfies Declaration);
