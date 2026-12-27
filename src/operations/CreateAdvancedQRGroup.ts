// SDK operation CreateAdvancedQRGroup: session S1, risk write, domain identifier.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements CreateAdvancedQRGroup and CreateAdvancedQRGroupResponse, types BaseResult, ArrayOfGuid, guid; reference docs/en/reference/CreateAdvancedQRGroup.md and docs/ru/reference/CreateAdvancedQRGroup.md.
// groupID — xs:short (границы проверяет только тип); groupName и territories необязательны (пропуск ≠ "" и []). Результат объявлен BaseResult; подтверждения загрузки группы в контроллеры нет.

import { type Declaration, S1_WRITE, SESSION_ID, SHORT, STRING, field, q, wire } from './declare.ts';

export const declaration = Object.freeze({
  name: 'CreateAdvancedQRGroup',
  titleStem: 'Создание группы контроллеров расширенных QR',
  description: 'Заводит группу расширенных QR-контроллеров: groupID (short), groupName, territories. Вход: sessionRef?, groupID, groupName?, territories?. Выход: Result, ErrorMessage. Запись меняет данные службы; загрузка информации в контроллеры может занять время, контроллеры должны быть на связи; подтверждения загрузки нет.',
  domain: 'identifier',
  data: Object.freeze(['access-policy']),
  ...S1_WRITE,
  ...wire('CreateAdvancedQRGroup', [SESSION_ID, field('groupID', SHORT), field('groupName', STRING, { min: 0 }), field('territories', q('ArrayOfGuid'), { min: 0 })], q('BaseResult')),
  resultPolicy: 'baseResult',
  paging: 'none',
} satisfies Declaration);
