// SDK operation GetAllBioIdentifiers: session S1, risk read, domain biometrics.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements GetAllBioIdentifiers and GetAllBioIdentifiersResponse, types BaseObject, ArrayOfBioIdentifier, BioIdentifier, guid; reference docs/en/reference/GetAllBioIdentifiers.md and docs/ru/reference/GetAllBioIdentifiers.md.
// Результат — массив БЕЗ поля Result (resultPolicy value); охват и размер ответа схемой не ограничены: ответ больше --max-soap-response или снимочного бюджета — отказ без частичной выдачи. Шаблоны не логируются.

import { type Declaration, S1_READ, SESSION_ID, STRING, field, q, wire } from './declare.ts';

export const declaration = Object.freeze({
  name: 'GetAllBioIdentifiers',
  titleStem: 'Все биометрические идентификаторы',
  description: 'Возвращает биометрические идентификаторы с шаблонами BIO_DESCRIPTOR (base64); systemID необязателен, смысл его пропуска не описан. Вход: sessionRef?, systemID?. Выход: массив записей, возможна постраничная доставка. Только чтение; объём не ограничен схемой, ответ — биометрия, она может сохраниться в истории чата и журналах хоста (зависит от хоста).',
  domain: 'biometrics',
  data: Object.freeze(['biometrics']),
  ...S1_READ,
  ...wire('GetAllBioIdentifiers', [SESSION_ID, field('systemID', STRING, { min: 0 })], q('ArrayOfBioIdentifier')),
  resultPolicy: 'value',
  paging: 'local',
} satisfies Declaration);
