// SDK operation GetAdvancedQRGroups: session S1, risk read, domain identifier.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements GetAdvancedQRGroups and GetAdvancedQRGroupsResponse, types BaseObject, ArrayOfQRAdvancedGroup, QRAdvancedGroup, guid; reference docs/en/reference/GetAdvancedQRGroups.md and docs/ru/reference/GetAdvancedQRGroups.md.

import { type Declaration, S1_READ, SESSION_ID, q, wire } from './declare.ts';

export const declaration = Object.freeze({
  name: 'GetAdvancedQRGroups',
  titleStem: 'Справочник групп расширенных QR',
  description: 'Возвращает группы контроллеров расширенных QR-кодов. Вход: sessionRef?. Выход: массив QRAdvancedGroup по WSDL, возможна постраничная выдача. Только чтение; данные могут сохраниться в истории чата и журналах хоста.',
  domain: 'identifier',
  data: Object.freeze(['access-policy']),
  ...S1_READ,
  ...wire('GetAdvancedQRGroups', [SESSION_ID], q('ArrayOfQRAdvancedGroup')),
  resultPolicy: 'value',
  paging: 'local',
} satisfies Declaration);
