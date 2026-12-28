// SDK operation GetDomains: session S0, risk read, domain service.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements GetDomains and GetDomainsResponse, types BaseObject, ArrayOfDomain, Domain; reference docs/en/reference/GetDomains.md and docs/ru/reference/GetDomains.md.

import { type Declaration, S0_READ, q, wire } from './declare.ts';

export const declaration = Object.freeze({
  name: 'GetDomains',
  titleStem: 'Организации службы интеграции',
  description: 'Возвращает список организаций службы интеграции. Вход: без аргументов. Выход: массив Domain с именами полей WSDL, большой список выдаётся страницами. Только чтение, сеанс не открывается.',
  domain: 'service',
  data: Object.freeze(['metadata']),
  ...S0_READ,
  ...wire('GetDomains', [], q('ArrayOfDomain')),
  resultPolicy: 'value',
  paging: 'local',
} satisfies Declaration);
