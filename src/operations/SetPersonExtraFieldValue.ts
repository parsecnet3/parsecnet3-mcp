// SDK operation SetPersonExtraFieldValue: session S3, risk write, domain person.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements SetPersonExtraFieldValue and SetPersonExtraFieldValueResponse, types BaseResult, guid; reference docs/en/reference/SetPersonExtraFieldValue.md and docs/ru/reference/SetPersonExtraFieldValue.md.
// PDF автозакрытия не обещает: ссылка остаётся и после Result=0. Требование PDF об xsi:type MCP не навязывает: без `type` (`{lexical}`) xsi:type не отправляется. Результат объявлен BaseResult.

import { type Declaration, ANY_TYPE, GUID, PERSON_EDIT_REF, S3_WRITE, field, q, wire } from './declare.ts';

export const declaration = Object.freeze({
  name: 'SetPersonExtraFieldValue',
  titleStem: 'Записать значение дополнительного поля у субъекта',
  description: 'Устанавливает значение одного дополнительного поля субъекта в открытом сеансе редактирования. Вход: personEditRef, templateID, value (xs:anyType: {type,lexical}, {lexical} или дерево; необязателен). Выход: Result, ErrorMessage. Автозакрытие PDF не обещает: ссылка остаётся. Для списковых полей значение может расширить список; MCP не откатывает.',
  domain: 'person',
  data: Object.freeze(['field-value']),
  ...S3_WRITE,
  refs: PERSON_EDIT_REF,
  ...wire('SetPersonExtraFieldValue', [field('personEditSessionID', GUID), field('templateID', GUID), field('value', ANY_TYPE, { min: 0 })], q('BaseResult')),
  resultPolicy: 'baseResult',
  paging: 'none',
} satisfies Declaration);
