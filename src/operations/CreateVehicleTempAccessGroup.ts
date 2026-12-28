// SDK operation CreateVehicleTempAccessGroup: session S1, risk write, domain access-group.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements CreateVehicleTempAccessGroup and CreateVehicleTempAccessGroupResponse, types GuidResult, BaseResult, ArrayOfGuid, guid; reference docs/en/reference/CreateVehicleTempAccessGroup.md and docs/ru/reference/CreateVehicleTempAccessGroup.md.
// Поля — как у CreateTempAccessGroup. Value обязателен по WSDL и выдаётся как данные; Result≠0 — отказ службы; без квитанции исход неизвестен.

import { type Declaration, GUID, S1_WRITE, SESSION_ID, field, q, wire } from './declare.ts';

export const declaration = Object.freeze({
  name: 'CreateVehicleTempAccessGroup',
  titleStem: 'Создание временной группы типа автомобильного номера',
  description: 'Заводит временную группу доступа для автомобильных номеров с расписанием и территориями; пока группа не привязана к идентификатору, она не действует. Вход: sessionRef?, scheduleID, territories?. Выход: Result, ErrorMessage, Value (GUID). Запись меняет данные службы; срок жизни PDF не описывает. MCP не откатывает вызов.',
  domain: 'access-group',
  data: Object.freeze(['access-policy']),
  ...S1_WRITE,
  ...wire('CreateVehicleTempAccessGroup', [SESSION_ID, field('scheduleID', GUID), field('territories', q('ArrayOfGuid'), { min: 0 })], q('GuidResult')),
  resultPolicy: 'baseResult',
  paging: 'none',
} satisfies Declaration);
