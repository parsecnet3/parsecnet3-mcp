// SDK operation GenerateAdvancedParsecQRCode: session S1, risk security, domain identifier.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements GenerateAdvancedParsecQRCode and GenerateAdvancedParsecQRCodeResponse, types BaseObject, BaseResult, StringResult, QRAdvancedData, ArrayOfShort, guid; reference docs/en/reference/GenerateAdvancedParsecQRCode.md and docs/ru/reference/GenerateAdvancedParsecQRCode.md.
// qrData необязателен (minOccurs=0); внутри TimeFrom и TimeTo обязательны, но nillable (null → xsi:nil), Groups необязателен (пропуск ≠ []), CardID — xs:unsignedInt. Value — реквизит доступа: MCP не пишет его в stderr, журналы и ошибки. changesData:null.

import { type Declaration, S1_CREDENTIAL, SESSION_ID, field, q, wire } from './declare.ts';

export const declaration = Object.freeze({
  name: 'GenerateAdvancedParsecQRCode',
  titleStem: 'Данные расширенного QR-кода',
  description: 'Формирует строку расширенного QR-кода с заданными правами (PDF): срок DateFrom/DateTo, время TimeFrom/TimeTo (значение или null), группы контроллеров Groups, CardID. Вход: sessionRef?, qrData?. Выход: Result, ErrorMessage, Value. Value — реквизит доступа: может сохраниться в истории чата и журналах хоста (зависит от хоста). Изменение данных службы не установлено.',
  domain: 'identifier',
  data: Object.freeze(['credentials']),
  ...S1_CREDENTIAL,
  ...wire('GenerateAdvancedParsecQRCode', [SESSION_ID, field('qrData', q('QRAdvancedData'), { min: 0 })], q('StringResult')),
  resultPolicy: 'baseResult',
  paging: 'none',
} satisfies Declaration);
