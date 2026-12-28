// SDK operation GetAccessGroups: session S1, risk read, domain access-group.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements GetAccessGroups and GetAccessGroupsResponse, types BaseObject, ArrayOfAccessGroup, AccessGroup, guid; reference docs/en/reference/GetAccessGroups.md and docs/ru/reference/GetAccessGroups.md.

import { type Declaration, S1_READ, SESSION_ID, q, wire } from './declare.ts';

export const declaration = Object.freeze({
  name: 'GetAccessGroups',
  titleStem: 'Справочник групп доступа',
  description: 'Возвращает доступные группы доступа. Вход: sessionRef?. Выход: массив AccessGroup по WSDL, возможна постраничная выдача. Только чтение; данные могут сохраниться в истории чата и журналах хоста.',
  domain: 'access-group',
  data: Object.freeze(['access-policy']),
  ...S1_READ,
  ...wire('GetAccessGroups', [SESSION_ID], q('ArrayOfAccessGroup')),
  resultPolicy: 'value',
  paging: 'local',
} satisfies Declaration);
