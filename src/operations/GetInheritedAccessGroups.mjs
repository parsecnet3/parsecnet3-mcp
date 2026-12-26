// SDK operation GetInheritedAccessGroups: session S1, risk read, domain access-group.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.mjs).
// Consumes: operations/declare.mjs. Contract: WSDL elements GetInheritedAccessGroups and GetInheritedAccessGroupsResponse, types ArrayOfGuid, guid; reference docs/en/reference/GetInheritedAccessGroups.md and docs/ru/reference/GetInheritedAccessGroups.md.

import { GUID, S1_READ, SESSION_ID, field, q, wire } from './declare.mjs';

export const declaration = Object.freeze({
  name: 'GetInheritedAccessGroups',
  titleStem: 'Вложенные группы по приоритету наследования',
  description: 'Возвращает GUID вложенных групп доступа в порядке службы. Вход: accessGroupID, sessionRef?. Выход: массив GUID по WSDL, возможна постраничная выдача. Только чтение; данные могут сохраниться в истории чата и журналах хоста.',
  domain: 'access-group',
  data: Object.freeze(['access-policy']),
  ...S1_READ,
  ...wire('GetInheritedAccessGroups', [SESSION_ID, field('accessGroupID', GUID)], q('ArrayOfGuid')),
  resultPolicy: 'value',
  paging: 'local',
});
