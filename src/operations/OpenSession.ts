// SDK operation OpenSession: session S0, risk session, domain session.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements OpenSession and OpenSessionResponse, types BaseResult, Session, SessionResult, guid; reference docs/en/reference/OpenSession.md and docs/ru/reference/OpenSession.md.
// `domain` — аргумент вызова (пропуск и "" различаются); `userName`/`password` берутся только из настроек запуска. Ключ `Value.SessionID` заменяется ссылкой `Value.sessionRef`; корневые GUID выдаются.

import { type Declaration, STRING, field, sessionOpen } from './declare.ts';

export const declaration = Object.freeze({
  name: 'OpenSession',
  titleStem: 'Открытие операторского сеанса',
  description: 'Открывает операторский сеанс и возвращает непрозрачную sessionRef вместо ключа. Вход: domain?; имя и пароль оператора MCP берёт из настроек запуска, не из аргументов. Выход: Result, ErrorMessage, Value (sessionRef, RootOrgUnitID, RootTerritoryID). Вход фиксируется в аудите службы; права оператора задаёт администратор ParsecNET.',
  domain: 'session',
  data: Object.freeze(['credentials']),
  ...sessionOpen('OpenSession', [field('domain', STRING, { min: 0 }), field('userName', STRING, { min: 0 }), field('password', STRING, { min: 0 })]),
} satisfies Declaration);
