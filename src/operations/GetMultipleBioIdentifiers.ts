// SDK operation GetMultipleBioIdentifiers: session S1, risk read, domain biometrics.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements GetMultipleBioIdentifiers and GetMultipleBioIdentifiersResponse, types BaseObject, ArrayOfGuid, ArrayOfBioIdentifier, BioIdentifier, guid; reference docs/en/reference/GetMultipleBioIdentifiers.md and docs/ru/reference/GetMultipleBioIdentifiers.md.
// personIDs — ArrayOfGuid (порядок и повторы сохраняются; пропуск ≠ []), массив не усекается и не дробится; результат — массив БЕЗ поля Result (resultPolicy value), большой ответ — страницы из снимка. Шаблоны не логируются.

import { type Declaration, GUID, S1_READ, SESSION_ID, STRING, field, q, wire } from './declare.ts';

export const declaration = Object.freeze({
  name: 'GetMultipleBioIdentifiers',
  titleStem: 'Биометрические идентификаторы нескольких субъектов',
  description: 'Возвращает биометрические идентификаторы субъектов из массива personIDs, опционально для одной системы systemID. Вход: sessionRef?, personIDs?, systemID?. Выход: массив записей, возможна постраничная доставка. Только чтение; ответ — биометрия, она может сохраниться в истории чата и журналах хоста (зависит от хоста).',
  domain: 'biometrics',
  data: Object.freeze(['biometrics']),
  ...S1_READ,
  ...wire('GetMultipleBioIdentifiers', [SESSION_ID, field('personIDs', q('ArrayOfGuid'), { min: 0 }), field('systemID', STRING, { min: 0 })], q('ArrayOfBioIdentifier')),
  resultPolicy: 'value',
  paging: 'local',
} satisfies Declaration);
