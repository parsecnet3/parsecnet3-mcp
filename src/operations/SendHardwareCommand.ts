// SDK operation SendHardwareCommand: session S1, risk hardware, domain hardware.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements SendHardwareCommand and SendHardwareCommandResponse, types BaseResult, guid; reference docs/en/reference/SendHardwareCommand.md and docs/ru/reference/SendHardwareCommand.md.
// command — xs:int как задан: коды PDF (1…2048) НЕ ограничивают значение, суммы и неизвестные коды передаются без подмены. Один POST метода; повторов, чтений до и после, подтверждающих диалогов и отката нет. Result=0 — ответ службы, а не доказательство исполнения устройством.

import { type Declaration, GUID, INT, S1_HARDWARE, SESSION_ID, field, wire, q } from './declare.ts';

export const declaration = Object.freeze({
  name: 'SendHardwareCommand',
  titleStem: 'Команда оборудованию',
  description: 'Посылает числовой код команды (1…2048: дверь, блокировки, охрана, реле, антипассбэк) устройству территории. Вход: sessionRef?, territoryID, command. Выход: Result, ErrorMessage. MCP отправляет вызов без дополнительного подтверждения; физический эффект возможен сразу, но исполнение ответ не удостоверяет; при потере ответа исход неизвестен. Повтор не выполняется.',
  domain: 'hardware',
  data: Object.freeze(['hardware-command']),
  ...S1_HARDWARE,
  ...wire('SendHardwareCommand', [SESSION_ID, field('territoryID', GUID), field('command', INT)], q('BaseResult')),
  resultPolicy: 'baseResult',
  paging: 'none',
} satisfies Declaration);
