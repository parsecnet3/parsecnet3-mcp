// SDK operation GetPassageRoles: session S1, risk read, domain identifier.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements GetPassageRoles and GetPassageRolesResponse, types PassageRole, BaseObject, ArrayOfPassageRole, guid; reference docs/en/reference/GetPassageRoles.md and docs/ru/reference/GetPassageRoles.md.

import { type Declaration, S1_READ, SESSION_ID, q, wire } from './declare.ts';

export const declaration = Object.freeze({
  name: 'GetPassageRoles',
  titleStem: 'Справочник ролей группового прохода',
  description: 'Возвращает роли группового прохода. Вход: sessionRef?. Выход: массив PassageRole по WSDL, возможна постраничная выдача. Только чтение; данные могут сохраниться в истории чата и журналах хоста.',
  domain: 'identifier',
  data: Object.freeze(['access-policy']),
  ...S1_READ,
  ...wire('GetPassageRoles', [SESSION_ID], q('ArrayOfPassageRole')),
  resultPolicy: 'value',
  paging: 'local',
} satisfies Declaration);
