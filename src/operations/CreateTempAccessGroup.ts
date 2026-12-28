// SDK operation CreateTempAccessGroup: session S1, risk write, domain access-group.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements CreateTempAccessGroup and CreateTempAccessGroupResponse, types GuidResult, BaseResult, ArrayOfGuid, guid; reference docs/en/reference/CreateTempAccessGroup.md and docs/ru/reference/CreateTempAccessGroup.md.
// scheduleID обязателен, territories необязателен (пропуск ≠ []). Value обязателен по WSDL и выдаётся как данные (ключ группы); Result≠0 — отказ службы; без квитанции исход неизвестен.

import { type Declaration, GUID, S1_WRITE, SESSION_ID, field, q, wire } from './declare.ts';

export const declaration = Object.freeze({
  name: 'CreateTempAccessGroup',
  titleStem: 'Создание временной группы доступа',
  description: 'Создаёт временную группу доступа типа «Parsec» по расписанию для территорий; у группы ограниченное «время жизни», без привязки к идентификатору она недействительна. Вход: sessionRef?, scheduleID, territories?. Выход: Result, ErrorMessage, Value (GUID). Запись меняет данные службы; срок жизни PDF не описывает. MCP не откатывает вызов.',
  domain: 'access-group',
  data: Object.freeze(['access-policy']),
  ...S1_WRITE,
  ...wire('CreateTempAccessGroup', [SESSION_ID, field('scheduleID', GUID), field('territories', q('ArrayOfGuid'), { min: 0 })], q('GuidResult')),
  resultPolicy: 'baseResult',
  paging: 'none',
} satisfies Declaration);
