// SDK operation DeleteAdvancedQRGroup: session S1, risk destructive, domain identifier.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements DeleteAdvancedQRGroup and DeleteAdvancedQRGroupResponse, types BaseResult, guid; reference docs/en/reference/DeleteAdvancedQRGroup.md and docs/ru/reference/DeleteAdvancedQRGroup.md.
// groupID — xs:short. Результат объявлен BaseResult; Result≠0 — отказ службы; без квитанции исход неизвестен. Влияние на выданные QR-коды источник не описывает; откат и каскады MCP не выполняет.

import { type Declaration, S1_DESTRUCTIVE, SESSION_ID, SHORT, field, q, wire } from './declare.ts';

export const declaration = Object.freeze({
  name: 'DeleteAdvancedQRGroup',
  titleStem: 'Удаление группы контроллеров расширенных QR',
  description: 'Убирает группу расширенных QR-контроллеров с заданным groupID (short). Вход: sessionRef?, groupID. Выход: Result, ErrorMessage. Удаление данных службы: ранее выданные расширенные QR-коды с этой группой могут перестать действовать, поведение не описано; документированного отката нет.',
  domain: 'identifier',
  data: Object.freeze(['access-policy']),
  ...S1_DESTRUCTIVE,
  ...wire('DeleteAdvancedQRGroup', [SESSION_ID, field('groupID', SHORT)], q('BaseResult')),
  resultPolicy: 'baseResult',
  paging: 'none',
} satisfies Declaration);
