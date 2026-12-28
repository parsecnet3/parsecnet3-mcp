// SDK operation GetAnyData: session S1, risk write, domain unknown.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements GetAnyData and GetAnyDataResponse, types ArrayOfString, guid; reference docs/en/reference/GetAnyData.md and docs/ru/reference/GetAnyData.md.
// data — необязательная xs:string (пропуск, "" и пробелы различаются); результат — массив строк БЕЗ поля Result (resultPolicy value), элементы могут быть nil. Назначение, формат и побочные эффекты производитель не описал; изменение данных службы документацией не установлено, поэтому отсутствие результата — исход неизвестен.

import { type Declaration, S1_WRITE, SESSION_ID, STRING, field, q, wire } from './declare.ts';

export const declaration = Object.freeze({
  name: 'GetAnyData',
  titleStem: 'Произвольные данные, назначение не описано',
  description: 'Передаёт службе строку data и возвращает массив строк. Назначение и формат производитель не описал; это имя есть только в WSDL. Вход: sessionRef?, data (необязательна). Выход: массив строк, элементы могут быть nil. Последствия неизвестны, класс write выбран осторожно. Ответ может сохраниться в истории чата и журналах хоста.',
  domain: 'unknown',
  data: Object.freeze(['unknown']),
  ...S1_WRITE,
  changesData: null,
  ...wire('GetAnyData', [SESSION_ID, field('data', STRING, { min: 0 })], q('ArrayOfString')),
  resultPolicy: 'value',
  paging: 'local',
} satisfies Declaration);
