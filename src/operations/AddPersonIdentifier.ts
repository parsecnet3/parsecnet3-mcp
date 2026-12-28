// SDK operation AddPersonIdentifier: session S3, risk security, domain identifier.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements AddPersonIdentifier and AddPersonIdentifierResponse, types BaseObject, BaseIdentifier, BaseResult, guid; reference docs/en/reference/AddPersonIdentifier.md and docs/ru/reference/AddPersonIdentifier.md.
// PDF не обещает автозакрытия. PRIVILEGE_MASK передаётся по WSDL, хотя служба его игнорирует (PDF).

import { type Declaration, GUID, PERSON_EDIT_REF, S3_SECURITY, field, q, wire } from './declare.ts';

export const declaration = Object.freeze({
  name: 'AddPersonIdentifier',
  titleStem: 'Добавление идентификатора субъекту',
  description: 'Добавляет идентификатор субъекту или меняет уже имеющийся. Вход: personEditRef, необязательный identifier (BaseIdentifier или его наследник). Выход: Result, ErrorMessage. Меняет доступ; служба игнорирует PRIVILEGE_MASK. Ссылка сохраняется. Код карты может остаться в истории чата и журналах хоста.',
  domain: 'identifier',
  data: Object.freeze(['identifier']),
  ...S3_SECURITY,
  refs: PERSON_EDIT_REF,
  ...wire('AddPersonIdentifier', [field('personEditSessionID', GUID), field('identifier', q('BaseIdentifier'), { min: 0 })], q('BaseResult')),
  resultPolicy: 'baseResult',
  paging: 'none',
} satisfies Declaration);
