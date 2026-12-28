// SDK operation GetCardCodeFromUID: session S1, risk read, domain identifier.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements GetCardCodeFromUID and GetCardCodeFromUIDResponse, types BaseResult, StringResult, guid; reference docs/en/reference/GetCardCodeFromUID.md and docs/ru/reference/GetCardCodeFromUID.md.
// `UID` необязателен (пропуск, пустая строка и пробелы различаются), `reverseByteOrder` обязателен. Формат UID MCP не проверяет — решает служба.

import { type Declaration, BOOLEAN, S1_READ, SESSION_ID, STRING, field, q, wire } from './declare.ts';

export const declaration = Object.freeze({
  name: 'GetCardCodeFromUID',
  titleStem: 'Код карты по UID',
  description: 'Вычисляет код карты Mifare по UID (hex). Вход: sessionRef?, UID, reverseByteOrder (обязателен). Выход: Result, ErrorMessage, Value. Результат зависит от серверных настроек настольных считывателей. Только чтение. Переданный UID и возвращённый код могут сохраниться в истории чата и журналах хоста.',
  domain: 'identifier',
  data: Object.freeze(['identifier']),
  ...S1_READ,
  ...wire('GetCardCodeFromUID', [SESSION_ID, field('UID', STRING, { min: 0 }), field('reverseByteOrder', BOOLEAN)], q('StringResult')),
  resultPolicy: 'baseResult',
  paging: 'none',
} satisfies Declaration);
