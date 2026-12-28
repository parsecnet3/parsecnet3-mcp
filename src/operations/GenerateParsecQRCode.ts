// SDK operation GenerateParsecQRCode: session S1, risk security, domain identifier.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements GenerateParsecQRCode and GenerateParsecQRCodeResponse, types BaseResult, StringResult, guid; reference docs/en/reference/GenerateParsecQRCode.md and docs/ru/reference/GenerateParsecQRCode.md.
// Value результата — реквизит доступа: выдаётся в data как пришёл, но MCP не пишет его в stderr, журналы и собственные ошибки. changesData:null — изменение данных службы документацией не установлено; без квитанции исход неизвестен.

import { type Declaration, S1_CREDENTIAL, SESSION_ID, STRING, field, q, wire } from './declare.ts';

export const declaration = Object.freeze({
  name: 'GenerateParsecQRCode',
  titleStem: 'Данные QR-кода идентификатора',
  description: 'Формирует строку с зашифрованным кодом идентификатора cardCode для QR, которую принимают считыватели Parsec (PDF). Вход: sessionRef?, cardCode?. Выход: Result, ErrorMessage, Value. Value — реквизит доступа: может сохраниться в истории чата и журналах хоста (зависит от хоста). Изменение данных службы документацией не установлено; отзыв строки PDF не описывает.',
  domain: 'identifier',
  data: Object.freeze(['credentials']),
  ...S1_CREDENTIAL,
  ...wire('GenerateParsecQRCode', [SESSION_ID, field('cardCode', STRING, { min: 0 })], q('StringResult')),
  resultPolicy: 'baseResult',
  paging: 'none',
} satisfies Declaration);
