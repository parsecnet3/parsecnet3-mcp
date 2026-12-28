// SDK operation CreateVehicle: session S1, risk write, domain vehicle.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements CreateVehicle and CreateVehicleResponse, types BaseObject, BasePerson, Person, GuidResult, BaseResult, guid; reference docs/en/reference/CreateVehicle.md and docs/ru/reference/CreateVehicle.md.

import { type Declaration, S1_WRITE, SESSION_ID, field, q, wire } from './declare.ts';

export const declaration = Object.freeze({
  name: 'CreateVehicle',
  titleStem: 'Создание карточки автомобиля',
  description: 'Создаёт карточку автомобиля. Вход: sessionRef?, person? (Person или PersonWithPhoto). Выход: Result, ErrorMessage?, Value (GUID карточки по квитанции службы). Изменяет данные; назначения прав и привязки пропусков нет в пути вызова MCP. Сведения карточки и фото могут остаться в истории чата и журналах хоста. PDF описывает SUBJECT_TYPE только для чтения.',
  domain: 'vehicle',
  data: Object.freeze(['vehicle']),
  ...S1_WRITE,
  ...wire('CreateVehicle', [SESSION_ID, field('person', q('Person'), { min: 0 })], q('GuidResult')),
  resultPolicy: 'baseResult',
  paging: 'none',
} satisfies Declaration);
