// SDK operation AddBioIdentifier: session S1, risk write, domain biometrics.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements AddBioIdentifier and AddBioIdentifierResponse, types BaseObject, GuidResult, BaseResult, BioIdentifier, guid; reference docs/en/reference/AddBioIdentifier.md and docs/ru/reference/AddBioIdentifier.md.
// Биометрический шаблон — особо чувствительные данные: MCP не пишет значение в stderr, журналы и собственные ошибки (данные ответа службы выдаются по настройкам защиты), большой вход не дробится (отказ по входному бюджету до сети). Без квитанции исход неизвестен; откат MCP не выполняет.

import { type Declaration, S1_WRITE, SESSION_ID, field, q, wire } from './declare.ts';

export const declaration = Object.freeze({
  name: 'AddBioIdentifier',
  titleStem: 'Добавление биометрического идентификатора',
  description: 'Добавляет биометрический идентификатор субъекта: IDENTIFIER_ID, PERSON_ID, SYSTEM_ID, BIO_ID, BIO_DESCRIPTOR (шаблон, base64). Вход: sessionRef?, bioIdentifier. Выход: Result, ErrorMessage, Value (GUID). Запись меняет данные службы; биометрия — особо чувствительные данные, вызов и ответ могут сохраниться в истории хоста (зависит от хоста). MCP не откатывает вызов.',
  domain: 'biometrics',
  data: Object.freeze(['biometrics']),
  ...S1_WRITE,
  ...wire('AddBioIdentifier', [SESSION_ID, field('bioIdentifier', q('BioIdentifier'), { min: 0 })], q('GuidResult')),
  resultPolicy: 'baseResult',
  paging: 'none',
} satisfies Declaration);
