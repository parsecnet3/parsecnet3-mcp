// SDK operation ChangePersonIdentifier: session S3, risk security, domain identifier.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements ChangePersonIdentifier and ChangePersonIdentifierResponse, types BaseObject, BaseIdentifier, BaseResult, guid; reference docs/en/reference/ChangePersonIdentifier.md and docs/ru/reference/ChangePersonIdentifier.md.
// PDF не обещает автозакрытия. PRIVILEGE_MASK передаётся по WSDL, хотя служба его игнорирует (PDF).

import { type Declaration, GUID, PERSON_EDIT_REF, S3_SECURITY, field, q, wire } from './declare.ts';

export const declaration = Object.freeze({
  name: 'ChangePersonIdentifier',
  titleStem: 'Изменение идентификатора субъекта',
  description: 'Изменяет настройки уже выданного субъекту идентификатора. Вход: personEditRef, необязательный identifier (BaseIdentifier или его наследник). Выход: Result, ErrorMessage. Меняет доступ; служба игнорирует PRIVILEGE_MASK. Ссылка сохраняется. Код карты может остаться в истории чата и журналах хоста.',
  domain: 'identifier',
  data: Object.freeze(['identifier']),
  ...S3_SECURITY,
  refs: PERSON_EDIT_REF,
  ...wire('ChangePersonIdentifier', [field('personEditSessionID', GUID), field('identifier', q('BaseIdentifier'), { min: 0 })], q('BaseResult')),
  resultPolicy: 'baseResult',
  paging: 'none',
} satisfies Declaration);
