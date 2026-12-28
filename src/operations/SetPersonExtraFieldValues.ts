// SDK operation SetPersonExtraFieldValues: session S3, risk write, domain person.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements SetPersonExtraFieldValues and SetPersonExtraFieldValuesResponse, types BaseObject, BaseResult, ArrayOfExtraFieldValue, ExtraFieldValue, guid; reference docs/en/reference/SetPersonExtraFieldValues.md and docs/ru/reference/SetPersonExtraFieldValues.md.
// `values` необязателен (пропуск ≠ [] ≠ список), порядок и повторы сохраняются, null-позиция — xsi:nil. PDF автозакрытия не обещает: ссылка остаётся и после Result=0. Результат объявлен BaseResult.

import { type Declaration, GUID, PERSON_EDIT_REF, S3_WRITE, field, q, wire } from './declare.ts';

export const declaration = Object.freeze({
  name: 'SetPersonExtraFieldValues',
  titleStem: 'Установить значения дополнительных полей субъекта',
  description: 'Устанавливает значения нескольких дополнительных полей субъекта в открытом сеансе редактирования. Вход: personEditRef, values — массив ExtraFieldValue (TEMPLATE_ID, VALUE типа xs:anyType; необязателен). Выход: Result, ErrorMessage. Автозакрытие PDF не обещает: ссылка остаётся. Атомарность не описана; MCP не откатывает.',
  domain: 'person',
  data: Object.freeze(['field-value']),
  ...S3_WRITE,
  refs: PERSON_EDIT_REF,
  ...wire('SetPersonExtraFieldValues', [field('personEditSessionID', GUID), field('values', q('ArrayOfExtraFieldValue'), { min: 0 })], q('BaseResult')),
  resultPolicy: 'baseResult',
  paging: 'none',
} satisfies Declaration);
