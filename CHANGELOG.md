# Changelog / Журнал изменений

All notable changes are documented here. The format follows [Keep a Changelog 1.1.0](https://keepachangelog.com/en/1.1.0/), and the project follows [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

Здесь перечислены значимые изменения. Формат — Keep a Changelog 1.1.0, версии — по SemVer.

## [Unreleased]

## [2.0.0] - 2026-12-29

The major version is because the launch path in the host configuration changes. The protocol, the tool list (156 operations), the schemas, the command line options, the JSON settings and the selection pins are the same as in 1.0.1. / Основная версия повышена, потому что меняется путь запуска в настройках хоста. Протокол, список инструментов (156 операций), схемы, параметры командной строки, JSON настроек и закрепления выбора те же, что в 1.0.1.

### Changed

- All own code, tests, scripts and fixtures are TypeScript under the strict compiler settings (`npm run typecheck` is the plain `tsc --noEmit`); a permanent check refuses to loosen the configuration or to bring back an untyped file. Development tooling only: the server still has no runtime dependencies and needs no installation or build. / Весь собственный код, тесты, скрипты и фикстуры написаны на TypeScript со строгими настройками компилятора (`npm run typecheck` — это просто `tsc --noEmit`); постоянная проверка не даёт ослабить настройки или вернуть нетипизированный файл. Это касается только разработки: у сервера по-прежнему нет runtime-зависимостей, установка и сборка не нужны.
- The DCO check of pull requests is a TypeScript script (`scripts/check-dco.ts`) with the same exit codes. / Проверка DCO для pull request — скрипт на TypeScript (`scripts/check-dco.ts`) с теми же кодами выхода.

- The server is now TypeScript run directly by the pinned Node.js 26.14.0 (erased types, no build). **The launch path changes from `src/server.mjs` to `src/server.ts`**: update the `args` of the MCP host configuration. Command-line options, the JSON settings, the protocol, the tool list and schemas, and the selection pins are unchanged. / Сервер теперь написан на TypeScript и исполняется закреплённым Node.js 26.14.0 напрямую (типы стираются, сборки нет). **Путь запуска меняется с `src/server.mjs` на `src/server.ts`**: обновите `args` в настройках MCP-хоста. Параметры командной строки, JSON настроек, протокол, список инструментов и схемы, закрепления выбора не меняются.

## [1.0.1] - 2026-12-26

### Fixed

- Tests for the `tls-ca-file` path rules assumed Windows path semantics and failed on Linux; they now assert the documented behavior per platform. No change to the server code or its behavior; the only change visible to a client is the reported server version. / Тесты правил пути `tls-ca-file` исходили из семантики Windows и падали на Linux; теперь они проверяют документированное поведение для каждой платформы. Код сервера и его поведение не менялись; клиент видит только новое значение версии сервера.

## [1.0.0] - 2026-12-24

First public release. / Первый публичный релиз.

### Added

- An independent local MCP server over stdio with a catalog of 156 operations from the ParsecNET 3 integration SDK 2026.09. / Независимый локальный MCP-сервер со связью по stdio и каталогом 156 операций интеграционного SDK ParsecNET 3 выпуска 2026.09.
- Instance selection by exact name or tags, an offline preview, and a selection pin required for broad allow rules. The default SDK selection is empty. / Выбор операций по точным именам или меткам, офлайн-предпросмотр и обязательный пин для широких разрешающих правил. По умолчанию выбор SDK пуст.
- SOAP 1.1 and 1.2, technical budgets, opaque `sessionRef` handles, and response safeguards for session keys, credential reflection, and service messages. / SOAP 1.1 и 1.2, технические бюджеты, непрозрачные ссылки `sessionRef` и защита ответов при выдаче ключей сеанса, отражении реквизитов и обработке сообщений службы.
- Laboratory evidence for each SOAP version: 147 confirmed in tested scenarios, 7 conditional, 2 not called, out of 156. See [verification](docs/en/verification.md) for what the counts mean. / Для каждой версии SOAP на лабораторной установке: 147 из 156 подтверждены в проверенных сценариях, 7 — условно, 2 не вызывались. См. [границы проверки](docs/ru/verification.md).
