// SDK operation LicenseGetComponentInfo: session S1, risk read, domain license.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements LicenseGetComponentInfo and LicenseGetComponentInfoResponse, types BaseResult, StringResult, guid; reference docs/en/reference/LicenseGetComponentInfo.md and docs/ru/reference/LicenseGetComponentInfo.md.

import { type Declaration, COMPONENT_KEY_HISTORY_WARNING, S1_READ, SESSION_ID, STRING, field, q, wire } from './declare.ts';

export const declaration = Object.freeze({
  name: 'LicenseGetComponentInfo',
  titleStem: 'Сведения о компоненте лицензии',
  description: 'Запрашивает сведения о компоненте лицензии. Вход: sessionRef?, componentKey?; пропуск отличен от пустой строки. Выход: Result, ErrorMessage? и строка Value?. Только чтение; сведения о лицензии могут сохраниться в истории чата и журналах хоста. ' + COMPONENT_KEY_HISTORY_WARNING,
  domain: 'license',
  data: Object.freeze(['license']),
  ...S1_READ,
  ...wire('LicenseGetComponentInfo', [SESSION_ID, field('componentKey', STRING, { min: 0 })], q('StringResult')),
  resultPolicy: 'baseResult',
  paging: 'none',
} satisfies Declaration);
