// SDK operation CreateAccessGroup: session S1, risk write, domain access-group.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements CreateAccessGroup and CreateAccessGroupResponse, types GuidResult, BaseResult, ArrayOfGuid, guid; reference docs/en/reference/CreateAccessGroup.md and docs/ru/reference/CreateAccessGroup.md.
// groupName и territories необязательны (пропуск ≠ "" и []); scheduleID обязателен. Value обязателен по WSDL и выдаётся как данные (ключ группы); Result≠0 — отказ службы; без квитанции исход неизвестен.

import { type Declaration, GUID, S1_WRITE, SESSION_ID, STRING, field, q, wire } from './declare.ts';

export const declaration = Object.freeze({
  name: 'CreateAccessGroup',
  titleStem: 'Создание группы доступа',
  description: 'Создаёт группу доступа типа «Parsec» с уникальным именем по расписанию для выбранных территорий. Вход: sessionRef?, groupName?, scheduleID, territories?. Выход: Result, ErrorMessage, Value (GUID группы). Запись меняет данные службы; группа даёт права проходов тем, кому её назначат. MCP не откатывает вызов.',
  domain: 'access-group',
  data: Object.freeze(['access-policy']),
  ...S1_WRITE,
  ...wire('CreateAccessGroup', [SESSION_ID, field('groupName', STRING, { min: 0 }), field('scheduleID', GUID), field('territories', q('ArrayOfGuid'), { min: 0 })], q('GuidResult')),
  resultPolicy: 'baseResult',
  paging: 'none',
} satisfies Declaration);
