// SDK operation GetPersonBioIdentifiers: session S1, risk read, domain biometrics.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements GetPersonBioIdentifiers and GetPersonBioIdentifiersResponse, types BaseObject, ArrayOfBioIdentifier, BioIdentifier, guid; reference docs/en/reference/GetPersonBioIdentifiers.md and docs/ru/reference/GetPersonBioIdentifiers.md.
// Результат — массив БЕЗ поля Result (resultPolicy value); BIO_DESCRIPTOR схемой не ограничен: большой ответ выдаётся страницами из снимка (items, при непомещающейся записи — json-bytes от полного data). Шаблоны не логируются.

import { type Declaration, GUID, S1_READ, SESSION_ID, field, q, wire } from './declare.ts';

export const declaration = Object.freeze({
  name: 'GetPersonBioIdentifiers',
  titleStem: 'Биометрические идентификаторы субъекта',
  description: 'Возвращает все биометрические идентификаторы субъекта по personID с шаблонами BIO_DESCRIPTOR (base64). Вход: sessionRef?, personID. Выход: массив записей, возможна постраничная доставка. Только чтение; ответ содержит биометрию, она может сохраниться в истории чата и журналах хоста (зависит от хоста).',
  domain: 'biometrics',
  data: Object.freeze(['biometrics']),
  ...S1_READ,
  ...wire('GetPersonBioIdentifiers', [SESSION_ID, field('personID', GUID)], q('ArrayOfBioIdentifier')),
  resultPolicy: 'value',
  paging: 'local',
} satisfies Declaration);
