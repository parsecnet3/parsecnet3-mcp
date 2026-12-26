# Security policy / Политика безопасности

[Русский](#русский)

## Supported versions

Security reports are accepted for 1.0.x, the current release line. If you found an issue on another revision, identify it in the report and say whether you have confirmed it on the current line.

## Reporting a vulnerability

The primary channel is **GitHub private vulnerability reporting**: [open a private report](https://github.com/parsecnet3/parsecnet3-mcp/security/advisories/new) (the **Report a vulnerability** button in the repository's **Security** tab). Only you and the maintainers can see it. If the form is unavailable, use a private contact method listed on the [maintainer's GitHub profile](https://github.com/Kravenrus), without details of the vulnerability in the first message. Do not report vulnerabilities in public issues, discussions or pull requests.

We aim to acknowledge reports within **7 calendar days** and provide an initial assessment or a status update within **30 calendar days**. These are targets, not a guarantee of a fix or disclosure date. Please coordinate disclosure in the private report.

Include the affected release or revision, Node.js version and OS, the expected and observed behavior, impact, and the smallest reproduction using synthetic inputs and a local mock. Include only sanitized errors and excerpts. Do not submit real endpoints, credentials, session keys or references, license keys, personal data, or raw logs or captures from a deployed system.

## Scope and trust boundaries

The local MCP server is in scope: selection and pin enforcement, stdio handling, SOAP transport and certificate validation, session-reference handling, and unsafe disclosure from MCP responses. The instance user selects operations; ParsecNET independently enforces the operator account's permissions. ParsecNET itself, its access rules and operator roles, and host-side retention or logging outside MCP are not covered by this policy. Operation tags do not filter returned records or fields. MCP response protections do not replace access controls or redaction in the MCP host.

## Русский

### Поддерживаемые версии

Принимаются сообщения об уязвимостях в 1.0.x — текущей ветке релиза. Если проблема обнаружена в другой ревизии, укажите её и сообщите, подтверждается ли проблема в текущей ветке.

### Как сообщить об уязвимости

Основной канал — **GitHub private vulnerability reporting**: [откройте приватное сообщение](https://github.com/parsecnet3/parsecnet3-mcp/security/advisories/new) (кнопка **Report a vulnerability** на вкладке **Security** репозитория). Его видите только вы и мейнтейнеры. Если формы нет, воспользуйтесь приватным способом связи, указанным в [профиле мейнтейнера на GitHub](https://github.com/Kravenrus), не описывая уязвимость в первом сообщении. Не сообщайте об уязвимостях в публичных issue, обсуждениях и PR.

Целевые сроки: подтвердить получение в течение **7 календарных дней**, дать первичную оценку или сообщить о состоянии работы в течение **30 календарных дней**. Это ориентиры, а не гарантии исправления или даты раскрытия. Согласуйте раскрытие в приватном сообщении.

Укажите выпуск или ревизию, версию Node.js и ОС, ожидаемое и фактическое поведение, последствия и минимальное воспроизведение на синтетических данных и локальном макете. Прикладывайте только очищенные сообщения об ошибках и фрагменты. Не передавайте реальные адреса служб, реквизиты, ключи или ссылки сеансов, лицензионные ключи, персональные данные, необработанные журналы и перехваты с действующего объекта.

### Область действия и границы доверия

В область входит локальный MCP-сервер: применение выбора и пина, обмен по stdio, транспорт SOAP и проверка сертификатов, обработка ссылок на сеансы и небезопасное раскрытие через ответы MCP. Пользователь экземпляра выбирает операции; права учётной записи независимо проверяет ParsecNET. Сама ParsecNET, её правила доступа и роли операторов, а также хранение данных и журналы хоста вне MCP не охватываются этой политикой. Метки операций не фильтруют возвращаемые записи или поля. Защита ответов MCP не заменяет контроль доступа и очистку данных на стороне хоста MCP.
