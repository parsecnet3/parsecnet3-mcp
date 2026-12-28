// SDK operation AddSubAccessGroup: session S1, risk security, domain access-group.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements AddSubAccessGroup and AddSubAccessGroupResponse, types GuidResult, BaseResult, ArrayOfGuid, guid; reference docs/en/reference/AddSubAccessGroup.md and docs/ru/reference/AddSubAccessGroup.md.
// accessGroupID и scheduleID обязательны, territories необязателен (пропуск ≠ []). По PDF территория, уже входящая в другую подгруппу той же группы, удаляется оттуда службой; MCP до и после вызова группу не читает и не откатывает.

import { type Declaration, GUID, S1_SECURITY, SESSION_ID, field, q, wire } from './declare.ts';

export const declaration = Object.freeze({
  name: 'AddSubAccessGroup',
  titleStem: 'Добавление группы компонент к группе доступа',
  description: 'Включает в имеющуюся группу доступа дочернюю группу (компонент) с расписанием и набором территорий. Вход: sessionRef?, accessGroupID, scheduleID, territories?. Выход: Result, ErrorMessage, Value (GUID подгруппы). Запись меняет данные службы и права доступа: территория, уже входящая в другую подгруппу этой группы, будет удалена оттуда. MCP не откатывает вызов.',
  domain: 'access-group',
  data: Object.freeze(['access-policy']),
  ...S1_SECURITY,
  ...wire('AddSubAccessGroup', [SESSION_ID, field('accessGroupID', GUID), field('scheduleID', GUID), field('territories', q('ArrayOfGuid'), { min: 0 })], q('GuidResult')),
  resultPolicy: 'baseResult',
  paging: 'none',
} satisfies Declaration);
