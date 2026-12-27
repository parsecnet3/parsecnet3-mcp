// SDK operation BlockPerson: session S3, risk security, domain person.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements BlockPerson and BlockPersonResponse, types BaseResult, guid; reference docs/en/reference/BlockPerson.md and docs/ru/reference/BlockPerson.md.
// Подтверждённый Result=0 расходует ссылку (PDF). typeBlock — xs:int по WSDL, без локального перечисления.

import { type Declaration, GUID, INT, PERSON_EDIT_REF, S3_SECURITY, consumeEdit, field, q, wire } from './declare.ts';

export const declaration = Object.freeze({
  name: 'BlockPerson',
  titleStem: 'Блокировка субъекта (запрет входа/выхода)',
  description: 'Запрещает субъекту вход и/или выход. Вход: personEditRef, typeBlock (1 — выход, 2 — вход, 3 — оба запрета). Выход: Result, ErrorMessage. После Result=0 ссылка расходуется. Влияет на проходы; ответ не подтверждает состояние контроллеров. MCP не откатывает вызов; параметры могут остаться в истории чата и журналах хоста.',
  domain: 'person',
  data: Object.freeze(['access-policy']),
  ...S3_SECURITY,
  refs: PERSON_EDIT_REF,
  ...wire('BlockPerson', [field('personEditSessionID', GUID), field('typeBlock', INT)], q('BaseResult')),
  resultPolicy: 'baseResult',
  paging: 'none',
  lifecycle: consumeEdit('personEdit', 'personEditRef'),
} satisfies Declaration);
