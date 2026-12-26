# Changelog / Журнал изменений

All notable changes are documented here. The format follows [Keep a Changelog 1.1.0](https://keepachangelog.com/en/1.1.0/), and the project follows [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

Здесь перечислены значимые изменения. Формат — Keep a Changelog 1.1.0, версии — по SemVer.

## [Unreleased]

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
