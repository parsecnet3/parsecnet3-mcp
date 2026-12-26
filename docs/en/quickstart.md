# Quickstart

[Contents](index.md) · [Русский](../ru/quickstart.md)

Run these commands from the project directory with Node.js 26.14.0 on `PATH`. No package install is needed. If you have multiple runtimes, use the absolute path to the right executable.

## 1. Preview offline

PowerShell:

```powershell
node --version
node src/server.mjs --config=examples/offline.json --preview
```

Other systems:

```sh
node --version
node src/server.mjs --config=examples/offline.json --preview
```

Expect `v26.14.0`, then one JSON line with `selected: []`, `rows: []`, `requiresPin: false`, and `delta: null`. This is a preview of SDK operations, not a list of tools: the example’s local `matrix_status` is not shown.

## 2. Check stdio without an endpoint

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

Other systems:

```sh
node src/server.mjs --config=examples/offline.json <<'MCP'
{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-11-25","capabilities":{},"clientInfo":{"name":"offline-smoke","version":"1"}}}
{"jsonrpc":"2.0","method":"notifications/initialized"}
{"jsonrpc":"2.0","id":2,"method":"tools/list"}
{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"matrix_status","arguments":{}}}
MCP
```

Expect three JSON responses, no response to the notification, and exit code `0` after EOF. The list contains only `matrix_status`. Its `structuredContent` includes `catalog`, `selection` (the active pin hash), `operations: []`, `internalSession`, and `count: 0`.

## 3. Optional: connect for reads

For a first read without credentials, create a private settings file with this shape. Replace the illustrative address with your service’s HTTPS integration endpoint; do not send requests to the example address.

```json
{
  "allow-rule": ["name:GetVersion"],
  "endpoint": "https://parsec.example.test/IntegrationService/IntegrationService.asmx"
}
```

For authenticated reads instead, copy [the HTTPS template](../../examples/https-read.template.json) outside the repository. Replace the example endpoint (`parsec.example.test`, reserved: the preview works with it as it is, a working run does not) with your own, and set the account and any required [CA file](configuration.md); restrict access to the settings file. Preview the actual file (substitute its path):

PowerShell:

```powershell
node src/server.mjs '--config=C:\path\to\settings.json' --preview
```

Other systems:

```sh
node src/server.mjs --config=/path/to/settings.json --preview
```

The exact-name example selects only `GetVersion` and needs no pin. With the HTTPS template, review the three selected names (`GetOrgUnit`, `GetOrgUnitsHierarhy`, `GetRootOrgUnit`) and replace the placeholder `expect-selection` with the full `hash`. Preview does not validate the pin or connect. Once reviewed, use [MCP host setup](clients.md) and follow all pages of the tool list.
