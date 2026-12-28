// SDK operation GetObjectName: session S1, risk read, domain unknown.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements GetObjectName and GetObjectNameResponse, types BaseResult, StringResult, guid; reference docs/en/reference/GetObjectName.md and docs/ru/reference/GetObjectName.md.

import { type Declaration, GUID, S1_READ, SESSION_ID, field, q, wire } from './declare.ts';

export const declaration = Object.freeze({
  name: 'GetObjectName',
  titleStem: 'Имя объекта по GUID',
  description: 'Читает имя объекта по его ключу. Вход: sessionRef?, objectID. Выход: Result, ErrorMessage? и Value? (имя как строка WSDL). Только чтение; название может сохраниться в истории чата и журналах хоста.',
  domain: 'unknown',
  data: Object.freeze(['unknown']),
  ...S1_READ,
  ...wire('GetObjectName', [SESSION_ID, field('objectID', GUID)], q('StringResult')),
  resultPolicy: 'baseResult',
  paging: 'none',
} satisfies Declaration);
