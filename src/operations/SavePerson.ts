// SDK operation SavePerson: session S3, risk write, domain person.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements SavePerson and SavePersonResponse, types BaseObject, BasePerson, BaseResult, guid; reference docs/en/reference/SavePerson.md and docs/ru/reference/SavePerson.md.
// Вместо `personEditSessionID` — обязательная `personEditRef`; операторский сеанс не открывается и в запросе не передаётся. `person` необязателен (0..1, не nillable); `$type` Person/PersonWithPhoto добавляет поля цепочки (PHOTO — чувствительные данные, в журналы и ошибки MCP не пишется). Подтверждённый Result=0 расходует ссылку (PDF); результат объявлен BaseResult.

import { type Declaration, GUID, PERSON_EDIT_REF, S3_WRITE, consumeEdit, field, q, wire } from './declare.ts';

export const declaration = Object.freeze({
  name: 'SavePerson',
  titleStem: 'Сохранить данные субъекта',
  description: 'Изменяет данные субъекта доступа в открытом сеансе редактирования. Вход: personEditRef, person ($type: Person, PersonWithPhoto, иначе BasePerson; PHOTO — base64). Выход: Result, ErrorMessage. После Result=0 служба закрывает сеанс редактирования, ссылка расходуется. Меняет персональные данные и фото; MCP не откатывает вызов.',
  domain: 'person',
  data: Object.freeze(['personal']),
  ...S3_WRITE,
  refs: PERSON_EDIT_REF,
  ...wire('SavePerson', [field('personEditSessionID', GUID), field('person', q('BasePerson'), { min: 0 })], q('BaseResult')),
  resultPolicy: 'baseResult',
  paging: 'none',
  lifecycle: consumeEdit('personEdit', 'personEditRef'),
} satisfies Declaration);
