// SDK operation SetPersonPhoto: session S3, risk write, domain person.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements SetPersonPhoto and SetPersonPhotoResponse, types BaseResult, guid; reference docs/en/reference/SetPersonPhoto.md and docs/ru/reference/SetPersonPhoto.md.
// `photoByteArray` — xs:base64Binary (0..1, не nillable): пропуск ≠ "" ≠ значение; фото — особо чувствительные данные, в журналы и ошибки MCP не пишется. Подтверждённый Result=0 расходует ссылку (PDF); результат объявлен BaseResult.

import { type Declaration, BASE64, GUID, PERSON_EDIT_REF, S3_WRITE, consumeEdit, field, wire, q } from './declare.ts';

export const declaration = Object.freeze({
  name: 'SetPersonPhoto',
  titleStem: 'Установить фото субъекта',
  description: 'Сохраняет фото субъекта доступа в открытом сеансе редактирования. Вход: personEditRef, photoByteArray (base64; пропуск, пустая строка и значение различаются). Выход: Result, ErrorMessage. После Result=0 служба закрывает сеанс, ссылка расходуется. Фото человека — особо чувствительные данные; MCP не откатывает вызов.',
  domain: 'person',
  data: Object.freeze(['photo']),
  ...S3_WRITE,
  refs: PERSON_EDIT_REF,
  ...wire('SetPersonPhoto', [field('personEditSessionID', GUID), field('photoByteArray', BASE64, { min: 0 })], q('BaseResult')),
  resultPolicy: 'baseResult',
  paging: 'none',
  lifecycle: consumeEdit('personEdit', 'personEditRef'),
} satisfies Declaration);
