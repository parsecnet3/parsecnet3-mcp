// SDK operation SaveBioIdentifier: session S1, risk write, domain biometrics.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements SaveBioIdentifier and SaveBioIdentifierResponse, types BaseObject, BaseResult, BioIdentifier, guid; reference docs/en/reference/SaveBioIdentifier.md and docs/ru/reference/SaveBioIdentifier.md.
// Результат объявлен BaseResult: по WSDL допустимы наследники, Result≠0 — отказ службы; без квитанции исход неизвестен. Шаблон BIO_DESCRIPTOR MCP не пишет в stderr, журналы и собственные ошибки; смысл пропущенных полей MCP не задаёт.

import { type Declaration, S1_WRITE, SESSION_ID, field, q, wire } from './declare.ts';

export const declaration = Object.freeze({
  name: 'SaveBioIdentifier',
  titleStem: 'Сохранение биометрического идентификатора',
  description: 'Сохраняет (изменяет) биометрический идентификатор: IDENTIFIER_ID, PERSON_ID, SYSTEM_ID, BIO_ID, BIO_DESCRIPTOR (base64). Вход: sessionRef?, bioIdentifier. Выход: Result, ErrorMessage. Запись меняет данные службы; трактовка пропущенных полей не описана, биометрия — особо чувствительные данные. MCP не откатывает вызов.',
  domain: 'biometrics',
  data: Object.freeze(['biometrics']),
  ...S1_WRITE,
  ...wire('SaveBioIdentifier', [SESSION_ID, field('bioIdentifier', q('BioIdentifier'), { min: 0 })], q('BaseResult')),
  resultPolicy: 'baseResult',
  paging: 'none',
} satisfies Declaration);
