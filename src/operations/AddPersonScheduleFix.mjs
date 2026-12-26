// SDK operation AddPersonScheduleFix: session S1, risk write, domain schedule.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.mjs).
// Consumes: operations/declare.mjs. Contract: WSDL elements AddPersonScheduleFix and AddPersonScheduleFixResponse, types BaseObject, GuidResult, BaseResult, PersonScheduleFix, guid; reference docs/en/reference/AddPersonScheduleFix.md and docs/ru/reference/AddPersonScheduleFix.md.

import { S1_WRITE, SESSION_ID, field, q, wire } from './declare.mjs';

export const declaration = Object.freeze({
  name: 'AddPersonScheduleFix',
  titleStem: 'Добавление персональной поправки рабочего времени',
  description: 'Создаёт для сотрудника поправку к рабочему времени. Вход: sessionRef?, fix? (PersonScheduleFix). Выход: Result, ErrorMessage? и Value (GUID). Изменяет табель; после потери подтверждения вызов не повторяется. Комментарий может содержать сведения о здоровье и сохраниться в истории чата и журналах хоста.',
  domain: 'schedule',
  data: Object.freeze(['worktime']),
  ...S1_WRITE,
  ...wire('AddPersonScheduleFix', [SESSION_ID, field('fix', q('PersonScheduleFix'), { min: 0 })], q('GuidResult')),
  resultPolicy: 'baseResult',
  paging: 'none',
});
