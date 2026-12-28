// SDK operation GetLicenseDongleInfo: session S1, risk read, domain license.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements GetLicenseDongleInfo and GetLicenseDongleInfoResponse, types guid; reference docs/en/reference/GetLicenseDongleInfo.md and docs/ru/reference/GetLicenseDongleInfo.md.

import { type Declaration, S1_READ, SESSION_ID, STRING, wire } from './declare.ts';

export const declaration = Object.freeze({
  name: 'GetLicenseDongleInfo',
  titleStem: 'Сведения о лицензионном ключе',
  description: 'Запрашивает сведения о лицензионном ключе. Вход: sessionRef?. Выход: строка WSDL без преобразования; длинная строка может выдаваться страницами. Только чтение; сведения могут сохраниться в истории чата и журналах хоста.',
  domain: 'license',
  data: Object.freeze(['license']),
  ...S1_READ,
  ...wire('GetLicenseDongleInfo', [SESSION_ID], STRING),
  resultPolicy: 'value',
  paging: 'local',
} satisfies Declaration);
