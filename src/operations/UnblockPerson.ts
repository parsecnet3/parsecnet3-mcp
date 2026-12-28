// SDK operation UnblockPerson: session S3, risk security, domain person.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements UnblockPerson and UnblockPersonResponse, types BaseResult, guid; reference docs/en/reference/UnblockPerson.md and docs/ru/reference/UnblockPerson.md.
// Подтверждённый Result=0 расходует ссылку (PDF).

import { type Declaration, GUID, PERSON_EDIT_REF, S3_SECURITY, consumeEdit, field, q, wire } from './declare.ts';

export const declaration = Object.freeze({
  name: 'UnblockPerson',
  titleStem: 'Снятие блокировок субъекта',
  description: 'Снимает все блокировки с ранее заблокированного субъекта. Вход: personEditRef. Выход: Result, ErrorMessage. После Result=0 ссылка расходуется. Влияет на проходы; ответ не подтверждает состояние контроллеров. Вызов не восстанавливает прежние ограничения; ответ может остаться в истории чата и журналах хоста.',
  domain: 'person',
  data: Object.freeze(['access-policy']),
  ...S3_SECURITY,
  refs: PERSON_EDIT_REF,
  ...wire('UnblockPerson', [field('personEditSessionID', GUID)], q('BaseResult')),
  resultPolicy: 'baseResult',
  paging: 'none',
  lifecycle: consumeEdit('personEdit', 'personEditRef'),
} satisfies Declaration);
