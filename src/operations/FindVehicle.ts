// SDK operation FindVehicle: session S1, risk read, domain vehicle.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements FindVehicle and FindVehicleResponse, types BaseObject, BasePerson, Person, ArrayOfPerson, guid; reference docs/en/reference/FindVehicle.md and docs/ru/reference/FindVehicle.md.
// Несмотря на имя метода, WSDL объявляет ArrayOfPerson.

import { type Declaration, S1_READ, SESSION_ID, STRING, field, q, wire } from './declare.ts';

export const declaration = Object.freeze({
  name: 'FindVehicle',
  titleStem: 'Поиск автомобилей',
  description: 'Ищет автомобили. Вход: sessionRef?, number?, model?, color?. PDF ожидает хотя бы один критерий; MCP передаёт поля по WSDL. Выход: массив Person. Данные об автомобилях могут сохраниться в истории чата и журналах хоста.',
  domain: 'vehicle',
  data: Object.freeze(['vehicle']),
  ...S1_READ,
  ...wire('FindVehicle', [SESSION_ID, field('number', STRING, { min: 0 }), field('model', STRING, { min: 0 }),
    field('color', STRING, { min: 0 })], q('ArrayOfPerson')),
  resultPolicy: 'value',
  paging: 'local',
} satisfies Declaration);
