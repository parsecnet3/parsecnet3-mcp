// SDK operation GetBlackList: session S1, risk read, domain blacklist.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements GetBlackList and GetBlackListResponse, types BaseObject, BasePerson, Person, ArrayOfPerson, guid; reference docs/en/reference/GetBlackList.md and docs/ru/reference/GetBlackList.md.

import { type Declaration, S1_READ, SESSION_ID, q, wire } from './declare.ts';

export const declaration = Object.freeze({
  name: 'GetBlackList',
  titleStem: 'Чтение чёрного списка',
  description: 'Читает чёрный список. Вход: sessionRef?. Выход: массив Person. Персональные данные и сведения о нахождении в списке могут сохраниться в истории чата и журналах хоста.',
  domain: 'blacklist',
  data: Object.freeze(['personal']),
  ...S1_READ,
  ...wire('GetBlackList', [SESSION_ID], q('ArrayOfPerson')),
  resultPolicy: 'value',
  paging: 'local',
} satisfies Declaration);
