// SDK operation CreatePassageRole: session S1, risk write, domain identifier.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements CreatePassageRole and CreatePassageRoleResponse, types PassageRole, BaseObject, GuidResult, BaseResult, guid; reference docs/en/reference/CreatePassageRole.md and docs/ru/reference/CreatePassageRole.md.
// Результат — GuidResult (Result, ErrorMessage?, Value): Value обязателен по WSDL; Result≠0 — отказ службы (outcome rejected, Value выдаётся как пришёл и ключом созданной роли не является); без квитанции исход неизвестен.

import { type Declaration, S1_WRITE, SESSION_ID, field, q, wire } from './declare.ts';

export const declaration = Object.freeze({
  name: 'CreatePassageRole',
  titleStem: 'Создание роли группового прохода',
  description: 'Создаёт роль группового прохода (ID, NAME, DESCRIPTION); нулевой ID — служба генерирует ключ. Вход: sessionRef?, role. Выход: Result, ErrorMessage, Value (GUID роли). Запись меняет данные службы; роль влияет на правила группового прохода через IdentifierExData. MCP не откатывает вызов и не проверяет его после.',
  domain: 'identifier',
  data: Object.freeze(['access-policy']),
  ...S1_WRITE,
  ...wire('CreatePassageRole', [SESSION_ID, field('role', q('PassageRole'), { min: 0 })], q('GuidResult')),
  resultPolicy: 'baseResult',
  paging: 'none',
} satisfies Declaration);
