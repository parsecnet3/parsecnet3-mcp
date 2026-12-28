// SDK operation GetEventHistoryResult: session S2, risk read, domain events.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements GetEventHistoryResult and GetEventHistoryResultResponse, types BaseObject, ArrayOfGuid, ArrayOfAnyType, ArrayOfEventObject, EventObject, guid; reference docs/en/reference/GetEventHistoryResult.md and docs/ru/reference/GetEventHistoryResult.md.
// Постраничность нативная: `fields`, `offset`, `count` уходят службе буквально (без сортировки, дедупликации, поправок), локального курсора нет; значения `Values` — xs:anyType по фактическому xsi:type, позиции nil сохраняются.

import { type Declaration, INT, REPORT_ID, REPORT_REF, S2_READ, SESSION_ID, field, q, record } from './declare.ts';

export const declaration = Object.freeze({
  name: 'GetEventHistoryResult',
  titleStem: 'События отчёта (порция)',
  description: 'Возвращает порцию событий открытого отчёта. Вход: sessionRef, reportRef (обязательны), fields (GUID полей), offset, count — как в SDK, без пересчёта. Выход: массив EventObject с Values; Values[i] соответствует fields[i]. Данные о людях могут сохраниться в истории чата и журналах хоста.',
  domain: 'events',
  data: Object.freeze(['event-history']),
  ...S2_READ,
  refs: Object.freeze([...S2_READ.refs, REPORT_REF]),
  request: record('GetEventHistoryResult', [SESSION_ID, REPORT_ID, field('fields', q('ArrayOfGuid'), { min: 0 }), field('offset', INT), field('count', INT)]),
  response: record('GetEventHistoryResultResponse', [field('GetEventHistoryResultResult', q('ArrayOfEventObject'), { min: 0 })]),
  projection: Object.freeze({ result: 'GetEventHistoryResultResult', replace: Object.freeze([]) }),
  resultPolicy: 'value',
  paging: 'native',
} satisfies Declaration);
