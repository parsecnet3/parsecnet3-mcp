// SDK operation DeletePerson: session S1, risk destructive, domain person.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements DeletePerson and DeletePersonResponse, types BaseResult, guid; reference docs/en/reference/DeletePerson.md and docs/ru/reference/DeletePerson.md.
// Результат объявлен BaseResult: по WSDL допустимы наследники; Result≠0 — отказ службы; без квитанции исход неизвестен. Каскады, судьба связанных записей и откат в PDF не описаны; MCP их не выполняет и не проверяет.

import { type Declaration, GUID, S1_DESTRUCTIVE, SESSION_ID, field, wire, q } from './declare.ts';

export const declaration = Object.freeze({
  name: 'DeletePerson',
  titleStem: 'Удалить субъект доступа',
  description: 'Удаляет субъект доступа (сотрудника, посетителя, автомобиль) с указанным ключом. Вход: sessionRef?, personID. Выход: Result, ErrorMessage. Удаление данных службы; что станет с идентификаторами и связанными записями, PDF не описывает, документированного отката нет. MCP не откатывает и не повторяет вызов.',
  domain: 'person',
  data: Object.freeze(['personal']),
  ...S1_DESTRUCTIVE,
  ...wire('DeletePerson', [SESSION_ID, field('personID', GUID)], q('BaseResult')),
  resultPolicy: 'baseResult',
  paging: 'none',
} satisfies Declaration);
