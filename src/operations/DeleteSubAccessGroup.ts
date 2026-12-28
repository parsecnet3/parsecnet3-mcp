// SDK operation DeleteSubAccessGroup: session S1, risk destructive, domain access-group.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements DeleteSubAccessGroup and DeleteSubAccessGroupResponse, types BaseResult, guid; reference docs/en/reference/DeleteSubAccessGroup.md and docs/ru/reference/DeleteSubAccessGroup.md.
// Порядок полей WSDL: accessGroupID, затем subGroupID. Результат объявлен BaseResult; Result≠0 — отказ службы; без квитанции исход неизвестен. Откат MCP не выполняет.

import { type Declaration, GUID, S1_DESTRUCTIVE, SESSION_ID, field, q, wire } from './declare.ts';

export const declaration = Object.freeze({
  name: 'DeleteSubAccessGroup',
  titleStem: 'Удаление группы компонент',
  description: 'Удаляет группу компонент (подгруппу) subGroupID из группы доступа accessGroupID. Вход: sessionRef?, accessGroupID, subGroupID. Выход: Result, ErrorMessage. Удаление данных службы; влияние на права держателей группы и поведение при несоответствии subGroupID группе не описаны. MCP не откатывает вызов.',
  domain: 'access-group',
  data: Object.freeze(['access-policy']),
  ...S1_DESTRUCTIVE,
  ...wire('DeleteSubAccessGroup', [SESSION_ID, field('accessGroupID', GUID), field('subGroupID', GUID)], q('BaseResult')),
  resultPolicy: 'baseResult',
  paging: 'none',
} satisfies Declaration);
