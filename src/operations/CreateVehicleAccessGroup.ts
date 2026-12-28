// SDK operation CreateVehicleAccessGroup: session S1, risk write, domain access-group.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements CreateVehicleAccessGroup and CreateVehicleAccessGroupResponse, types GuidResult, BaseResult, ArrayOfGuid, guid; reference docs/en/reference/CreateVehicleAccessGroup.md and docs/ru/reference/CreateVehicleAccessGroup.md.
// Поля — как у CreateAccessGroup (тип группы определяется именем операции, не параметром). Value обязателен по WSDL и выдаётся как данные; Result≠0 — отказ службы; без квитанции исход неизвестен.

import { type Declaration, GUID, S1_WRITE, SESSION_ID, STRING, field, q, wire } from './declare.ts';

export const declaration = Object.freeze({
  name: 'CreateVehicleAccessGroup',
  titleStem: 'Создание группы доступа типа автомобильного номера',
  description: 'Заводит группу доступа для автомобильных номеров: уникальное имя, расписание и набор территорий. Вход: sessionRef?, groupName?, scheduleID, territories?. Выход: Result, ErrorMessage, Value (GUID группы). Запись меняет данные службы; группа даёт права проходов тем, кому её назначат. MCP не откатывает вызов.',
  domain: 'access-group',
  data: Object.freeze(['access-policy']),
  ...S1_WRITE,
  ...wire('CreateVehicleAccessGroup', [SESSION_ID, field('groupName', STRING, { min: 0 }), field('scheduleID', GUID), field('territories', q('ArrayOfGuid'), { min: 0 })], q('GuidResult')),
  resultPolicy: 'baseResult',
  paging: 'none',
} satisfies Declaration);
