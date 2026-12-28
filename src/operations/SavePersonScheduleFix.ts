// SDK operation SavePersonScheduleFix: session S1, risk write, domain schedule.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements SavePersonScheduleFix and SavePersonScheduleFixResponse, types BaseObject, BaseResult, PersonScheduleFix, guid; reference docs/en/reference/SavePersonScheduleFix.md and docs/ru/reference/SavePersonScheduleFix.md.

import { type Declaration, S1_WRITE, SESSION_ID, field, q, wire } from './declare.ts';

export const declaration = Object.freeze({
  name: 'SavePersonScheduleFix',
  titleStem: 'Изменение персональной поправки рабочего времени',
  description: 'Изменяет существующую поправку рабочего времени. Вход: sessionRef?, fix? (PersonScheduleFix). Выход: Result, ErrorMessage? и поля фактического типа квитанции. Запись меняет табель; MCP не повторяет и не откатывает вызов. Комментарий может сохраниться в истории чата и журналах хоста.',
  domain: 'schedule',
  data: Object.freeze(['worktime']),
  ...S1_WRITE,
  ...wire('SavePersonScheduleFix', [SESSION_ID, field('fix', q('PersonScheduleFix'), { min: 0 })], q('BaseResult')),
  resultPolicy: 'baseResult',
  paging: 'none',
} satisfies Declaration);
