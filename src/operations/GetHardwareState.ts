// SDK operation GetHardwareState: session S1, risk read, domain hardware.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements GetHardwareState and GetHardwareStateResponse, types BaseObject, ArrayOfGuid, ArrayOfHardwareState, HardwareState, guid; reference docs/en/reference/GetHardwareState.md and docs/ru/reference/GetHardwareState.md.
// territoryIDs — ArrayOfGuid (порядок и повторы сохраняются; пропуск ≠ []), массив не усекается и не дробится; результат — массив БЕЗ поля Result (resultPolicy value). Состояние не подтверждает выполнение команды. Значения не логируются.

import { type Declaration, S1_READ, SESSION_ID, field, q, wire } from './declare.ts';

export const declaration = Object.freeze({
  name: 'GetHardwareState',
  titleStem: 'Состояние оборудования (территорий)',
  description: 'Возвращает битовые маски состояния территорий. Вход: sessionRef?, territoryIDs?. Выход: массив HardwareState (TerritoryID, State — 64-бит десятичной строкой). Только чтение; состояние не подтверждает выполнение команды. Данные оборудования могут сохраниться в истории чата и журналах хоста (зависит от хоста).',
  domain: 'hardware',
  data: Object.freeze(['hardware-state']),
  ...S1_READ,
  ...wire('GetHardwareState', [SESSION_ID, field('territoryIDs', q('ArrayOfGuid'), { min: 0 })], q('ArrayOfHardwareState')),
  resultPolicy: 'value',
  paging: 'local',
} satisfies Declaration);
