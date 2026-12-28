// SDK operation ValidateExtraFieldValue: session S1, risk read, domain unknown.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements ValidateExtraFieldValue and ValidateExtraFieldValueResponse, types BaseObject, BaseResult, ExtraFieldValue, guid; reference docs/en/reference/ValidateExtraFieldValue.md and docs/ru/reference/ValidateExtraFieldValue.md.

import { type Declaration, S1_READ, SESSION_ID, field, q, wire } from './declare.ts';

export const declaration = Object.freeze({
  name: 'ValidateExtraFieldValue',
  titleStem: 'Проверка значения дополнительного поля',
  description: 'Проверяет значение дополнительного поля. Вход: sessionRef?, value? (ExtraFieldValue с TEMPLATE_ID и необязательным VALUE). Выход: BaseResult. Значение поля может содержать персональные данные и сохраниться в истории чата и журналах хоста.',
  domain: 'unknown',
  data: Object.freeze(['field-value']),
  ...S1_READ,
  ...wire('ValidateExtraFieldValue', [SESSION_ID, field('value', q('ExtraFieldValue'), { min: 0 })], q('BaseResult')),
  resultPolicy: 'baseResult',
  paging: 'none',
} satisfies Declaration);
