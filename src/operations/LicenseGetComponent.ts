// SDK operation LicenseGetComponent: session S1, risk read, domain license.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements LicenseGetComponent and LicenseGetComponentResponse, types BaseResult, StringResult, guid; reference docs/en/reference/LicenseGetComponent.md and docs/ru/reference/LicenseGetComponent.md.

import { type Declaration, COMPONENT_KEY_HISTORY_WARNING, S1_READ, SESSION_ID, STRING, field, q, wire } from './declare.ts';

export const declaration = Object.freeze({
  name: 'LicenseGetComponent',
  titleStem: 'Чтение компонента лицензии',
  description: 'Запрашивает компонент лицензии. Вход: sessionRef?, componentKey?; пропуск отличен от пустой строки. Выход: Result, ErrorMessage? и строка Value?. Только чтение; сведения о лицензии могут сохраниться в истории чата и журналах хоста. ' + COMPONENT_KEY_HISTORY_WARNING,
  domain: 'license',
  data: Object.freeze(['license']),
  ...S1_READ,
  ...wire('LicenseGetComponent', [SESSION_ID, field('componentKey', STRING, { min: 0 })], q('StringResult')),
  resultPolicy: 'baseResult',
  paging: 'none',
} satisfies Declaration);
