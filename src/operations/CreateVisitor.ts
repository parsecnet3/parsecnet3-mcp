// SDK operation CreateVisitor: session S1, risk write, domain visitor.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements CreateVisitor and CreateVisitorResponse, types BaseObject, BasePerson, Person, GuidResult, BaseResult, guid; reference docs/en/reference/CreateVisitor.md and docs/ru/reference/CreateVisitor.md.

import { type Declaration, S1_WRITE, SESSION_ID, field, q, wire } from './declare.ts';

export const declaration = Object.freeze({
  name: 'CreateVisitor',
  titleStem: 'Создание карточки посетителя',
  description: 'Создаёт карточку посетителя, не заявку. Вход: sessionRef?, person? (Person или PersonWithPhoto). Выход: Result, ErrorMessage?, Value (GUID карточки по квитанции службы). Изменяет данные; привязка пропусков и назначение прав не входят в вызов MCP. Персональные данные и фото могут остаться в истории чата и журналах хоста. PDF описывает SUBJECT_TYPE только для чтения.',
  domain: 'visitor',
  data: Object.freeze(['personal']),
  ...S1_WRITE,
  ...wire('CreateVisitor', [SESSION_ID, field('person', q('Person'), { min: 0 })], q('GuidResult')),
  resultPolicy: 'baseResult',
  paging: 'none',
} satisfies Declaration);
