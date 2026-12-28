// SDK operation SetInheritedAccessGroups: session S1, risk security, domain access-group.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements SetInheritedAccessGroups and SetInheritedAccessGroupsResponse, types BaseResult, ArrayOfGuid, guid; reference docs/en/reference/SetInheritedAccessGroups.md and docs/ru/reference/SetInheritedAccessGroups.md.
// inheritedGroups необязателен: пропуск ≠ [] (по PDF отмена наследования — пустой массив; результат при пропуске PDF не описывает); порядок и повторы сохраняются. Результат объявлен BaseResult.

import { type Declaration, GUID, S1_SECURITY, SESSION_ID, field, q, wire } from './declare.ts';

export const declaration = Object.freeze({
  name: 'SetInheritedAccessGroups',
  titleStem: 'Вложенные (наследуемые) группы доступа',
  description: 'Задаёт вложенные группы доступа для группы; порядок элементов — приоритет наследования; пустой массив отменяет наследование. Вход: sessionRef?, accessGroupID, inheritedGroups?. Выход: Result, ErrorMessage. Запись меняет данные службы и права доступа держателей группы. Результат при пропуске inheritedGroups не описан. MCP не откатывает вызов.',
  domain: 'access-group',
  data: Object.freeze(['access-policy']),
  ...S1_SECURITY,
  ...wire('SetInheritedAccessGroups', [SESSION_ID, field('accessGroupID', GUID), field('inheritedGroups', q('ArrayOfGuid'), { min: 0 })], q('BaseResult')),
  resultPolicy: 'baseResult',
  paging: 'none',
} satisfies Declaration);
