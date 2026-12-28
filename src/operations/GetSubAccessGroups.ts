// SDK operation GetSubAccessGroups: session S1, risk read, domain access-group.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements GetSubAccessGroups and GetSubAccessGroupsResponse, types BaseObject, ArrayOfGuid, ArrayOfSubAccessGroup, SubAccessGroup, guid; reference docs/en/reference/GetSubAccessGroups.md and docs/ru/reference/GetSubAccessGroups.md.
// Результат — массив БЕЗ поля Result (resultPolicy value); Territories необязателен: пропуск, [] и список различаются. Значения не логируются.

import { type Declaration, GUID, S1_READ, SESSION_ID, field, q, wire } from './declare.ts';

export const declaration = Object.freeze({
  name: 'GetSubAccessGroups',
  titleStem: 'Подгруппы компонентов группы доступа',
  description: 'Возвращает подгруппы компонентов (SubAccessGroup) группы доступа accessGroupID. Вход: sessionRef?, accessGroupID. Выход: массив SubAccessGroup: SubGroupID, ScheduleID, Territories. Только чтение; в PNOffice не поддерживается; показывает территории и расписания, ответ может сохраниться в истории чата и журналах хоста (зависит от хоста).',
  domain: 'access-group',
  data: Object.freeze(['access-policy']),
  ...S1_READ,
  ...wire('GetSubAccessGroups', [SESSION_ID, field('accessGroupID', GUID)], q('ArrayOfSubAccessGroup')),
  resultPolicy: 'value',
  paging: 'local',
} satisfies Declaration);
