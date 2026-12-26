# Быстрый старт

[Оглавление](index.md) · [English](../en/quickstart.md)

Запускайте команды из каталога проекта. В `PATH` нужна версия Node.js 26.14.0; пакеты устанавливать не требуется. Если версий несколько, укажите абсолютный путь к нужному исполняемому файлу.

## 1. Предпросмотр офлайн

PowerShell:

```powershell
node --version
node src/server.mjs --config=examples/offline.json --preview
```

Другие системы:

```sh
node --version
node src/server.mjs --config=examples/offline.json --preview
```

Ожидается `v26.14.0`, затем одна строка JSON с `selected: []`, `rows: []`, `requiresPin: false` и `delta: null`. Это предпросмотр операций SDK, а не список инструментов: локальный `matrix_status` из примера здесь не виден.

## 2. Проверка stdio без адреса службы

PowerShell:

```powershell
$requests = @(
  '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-11-25","capabilities":{},"clientInfo":{"name":"offline-smoke","version":"1"}}}'
  '{"jsonrpc":"2.0","method":"notifications/initialized"}'
  '{"jsonrpc":"2.0","id":2,"method":"tools/list"}'
  '{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"matrix_status","arguments":{}}}'
)
$requests | node src/server.mjs --config=examples/offline.json
```

Другие системы:

```sh
node src/server.mjs --config=examples/offline.json <<'MCP'
{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-11-25","capabilities":{},"clientInfo":{"name":"offline-smoke","version":"1"}}}
{"jsonrpc":"2.0","method":"notifications/initialized"}
{"jsonrpc":"2.0","id":2,"method":"tools/list"}
{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"matrix_status","arguments":{}}}
MCP
```

Ожидаются три ответа JSON, отсутствие ответа на уведомление и код `0` после EOF. В списке только `matrix_status`. Его `structuredContent` содержит `catalog`, `selection` (хеш действующего выбора), `operations: []`, `internalSession` и `count: 0`.

## 3. По необходимости: подключение для чтения

Для первого чтения без реквизитов создайте закрытый файл настроек такого вида. Замените условный адрес на HTTPS-адрес своей интеграционной службы; не отправляйте запросы на адрес из примера.

```json
{
  "allow-rule": ["name:GetVersion"],
  "endpoint": "https://parsec.example.test/IntegrationService/IntegrationService.asmx"
}
```

Если нужно чтение с авторизацией, скопируйте [шаблон HTTPS](../../examples/https-read.template.json) за пределы репозитория. Замените адрес-пример (`parsec.example.test` зарезервирован: предпросмотр работает с ним как есть, рабочий запуск — нет) на свой, укажите реквизиты и, если нужен, [файл CA](configuration.md); ограничьте доступ к файлу настроек. Запустите предпросмотр, подставив путь к своему файлу:

PowerShell:

```powershell
node src/server.mjs '--config=C:\path\to\settings.json' --preview
```

Другие системы:

```sh
node src/server.mjs --config=/path/to/settings.json --preview
```

Правило по точному имени выбирает только `GetVersion` и не требует пина. Для шаблона HTTPS проверьте три выбранных имени (`GetOrgUnit`, `GetOrgUnitsHierarhy`, `GetRootOrgUnit`) и замените заполнитель `expect-selection` полным `hash`. Предпросмотр не проверяет совпадение пина и не подключается к службе. После проверки [настройте MCP-хост](clients.md) и дочитайте список инструментов до конца.
