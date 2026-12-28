// SDK operation OpenSessionWithInLocale: session S0, risk session, domain session.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements OpenSessionWithInLocale and OpenSessionWithInLocaleResponse, types BaseResult, Session, SessionResult, guid; reference docs/en/reference/OpenSessionWithInLocale.md and docs/ru/reference/OpenSessionWithInLocale.md.
// `domain` и `locale` — аргументы вызова (пропуск и "" различаются; список языков MCP не ведёт); `userName`/`password` — только из настроек запуска. Ключ `Value.SessionID` заменяется ссылкой `Value.sessionRef`.

import { type Declaration, STRING, field, sessionOpen } from './declare.ts';

export const declaration = Object.freeze({
  name: 'OpenSessionWithInLocale',
  titleStem: 'Открытие операторского сеанса с языком',
  description: 'Открывает операторский сеанс с языком интерфейса и возвращает непрозрачную sessionRef вместо ключа. Вход: domain?, locale? (PDF: «ru-RU», «en-US», «es-ES»; MCP значение не проверяет); имя и пароль берутся из настроек запуска. Выход: Result, ErrorMessage, Value (sessionRef, RootOrgUnitID, RootTerritoryID). Вход фиксируется в аудите службы.',
  domain: 'session',
  data: Object.freeze(['credentials']),
  ...sessionOpen('OpenSessionWithInLocale', [field('domain', STRING, { min: 0 }), field('userName', STRING, { min: 0 }), field('password', STRING, { min: 0 }), field('locale', STRING, { min: 0 })]),
} satisfies Declaration);
