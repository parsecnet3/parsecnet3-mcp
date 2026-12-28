// SDK operation GetVersion: session S0, risk read, domain service.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements GetVersion and GetVersionResponse; reference docs/en/reference/GetVersion.md and docs/ru/reference/GetVersion.md.

import { type Declaration, S0_READ, STRING, wire } from './declare.ts';

export const declaration = Object.freeze({
  name: 'GetVersion',
  titleStem: 'Версия службы интеграции',
  description: 'Возвращает версию службы интеграции. Вход: без аргументов. Выход: строка WSDL без преобразования; длинная строка может выдаваться страницами. Только чтение, сеанс не открывается.',
  domain: 'service',
  data: Object.freeze(['metadata']),
  ...S0_READ,
  ...wire('GetVersion', [], STRING),
  resultPolicy: 'value',
  paging: 'local',
} satisfies Declaration);
