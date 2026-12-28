// SDK operation SendVerificationCommand: session S1, risk hardware, domain hardware.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements SendVerificationCommand and SendVerificationCommandResponse, types BaseResult, guid; reference docs/en/reference/SendVerificationCommand.md and docs/ru/reference/SendVerificationCommand.md.
// PDF в описании результата пишет «массив BaseResult», WSDL — один BaseResult (реализация следует WSDL). Один POST метода; повторов, чтений до и после и отката нет; Result=0 исполнение устройством не удостоверяет.

import { type Declaration, BOOLEAN, GUID, S1_HARDWARE, SESSION_ID, field, wire, q } from './declare.ts';

export const declaration = Object.freeze({
  name: 'SendVerificationCommand',
  titleStem: 'Подтверждение или запрет прохода',
  description: 'Посылает контроллеру территории подтверждение (passAllow=true) или запрет (false) прохода субъекта. Вход: sessionRef?, territoryID, personID, passAllow. Выход: Result, ErrorMessage. В настройках контроллера должно быть программное подтверждение. MCP отправляет вызов без дополнительного подтверждения; исполнение ответ не удостоверяет; при потере ответа исход неизвестен.',
  domain: 'hardware',
  data: Object.freeze(['hardware-command']),
  ...S1_HARDWARE,
  ...wire('SendVerificationCommand', [SESSION_ID, field('territoryID', GUID), field('personID', GUID), field('passAllow', BOOLEAN)], q('BaseResult')),
  resultPolicy: 'baseResult',
  paging: 'none',
} satisfies Declaration);
