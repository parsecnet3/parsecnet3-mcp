// SDK operation SavePassageRole: session S1, risk write, domain identifier.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements SavePassageRole and SavePassageRoleResponse, types PassageRole, BaseObject, BaseResult, guid; reference docs/en/reference/SavePassageRole.md and docs/ru/reference/SavePassageRole.md.
// Результат объявлен BaseResult: по WSDL допустимы наследники, поля производного выдаются целиком; Result≠0 — отказ службы; без квитанции исход неизвестен.

import { type Declaration, S1_WRITE, SESSION_ID, field, q, wire } from './declare.ts';

export const declaration = Object.freeze({
  name: 'SavePassageRole',
  titleStem: 'Изменение роли группового прохода',
  description: 'Изменяет параметры роли группового прохода по ID. Вход: sessionRef?, role (ID, NAME, DESCRIPTION). Выход: Result, ErrorMessage. Запись меняет данные службы; роль может быть связана с картами, влияние изменения и трактовка пропущенных полей не описаны. MCP не откатывает вызов.',
  domain: 'identifier',
  data: Object.freeze(['access-policy']),
  ...S1_WRITE,
  ...wire('SavePassageRole', [SESSION_ID, field('role', q('PassageRole'), { min: 0 })], q('BaseResult')),
  resultPolicy: 'baseResult',
  paging: 'none',
} satisfies Declaration);
