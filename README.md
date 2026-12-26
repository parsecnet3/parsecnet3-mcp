<div align="center">

<img src="assets/banner.svg" alt="ParsecNET 3 MCP — independent local connector for ParsecNET 3" width="100%">

**A local MCP server for the ParsecNET 3 integration SDK. Choose the tools before the host can call them.**

[![License: Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-0969da?style=flat-square)](LICENSE)
[![Node 26.14.0](https://img.shields.io/badge/Node-26.14.0-43853d?style=flat-square)](docs/en/quickstart.md)
[![MCP stdio](https://img.shields.io/badge/MCP-stdio-6554c0?style=flat-square)](docs/en/protocol.md)
[![SDK 2026.09](https://img.shields.io/badge/SDK-2026.09-0e7490?style=flat-square)](docs/en/catalog.md)
[![156 operations](https://img.shields.io/badge/operations-156-0e7490?style=flat-square)](docs/en/implementation-matrix.md)
[![Status 1.0.1](https://img.shields.io/badge/status-1.0.1-3178c6?style=flat-square)](CHANGELOG.md)
[![CI](https://github.com/parsecnet3/parsecnet3-mcp/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/parsecnet3/parsecnet3-mcp/actions/workflows/ci.yml)

<a href="docs/en/index.md"><img src="https://img.shields.io/badge/Documentation-read-0969da?style=for-the-badge" alt="Documentation" height="34"></a>
<a href="docs/en/quickstart.md"><img src="https://img.shields.io/badge/Quickstart-offline-0e7490?style=for-the-badge" alt="Offline quickstart" height="34"></a>
<a href="docs/en/security.md"><img src="https://img.shields.io/badge/Security-read%20first-b45309?style=for-the-badge" alt="Security" height="34"></a>
<a href="README.ru.md"><img src="https://img.shields.io/badge/README-%D0%A0%D1%83%D1%81%D1%81%D0%BA%D0%B8%D0%B9-475569?style=for-the-badge" alt="README in Russian" height="34"></a>

</div>

> [!NOTE]
> **Independent project, not affiliated with or endorsed by Parsec.** Parsec and ParsecNET are trademarks of their owners.

> [!WARNING]
> ParsecNET 3 manages physical access. Depending on the tools you select and the account’s rights, calls can change or delete records, alter access rights, or issue commands to equipment. Start offline and enable only the names you need.

## Why

An MCP host does not need access to the entire access-control SDK to look up a version or inspect an organizational hierarchy. ParsecNET 3 MCP lets you review the exact operation names a local process will expose, then use them through an MCP host without giving the model a general-purpose SOAP interface.

<p align="center">
  <img src="assets/architecture.svg" alt="MCP host over stdio, local connector, and ParsecNET 3 IntegrationService over SOAP" width="100%"><br>
  <em>Architecture: the host talks stdio to the local connector; the connector talks SOAP to ParsecNET 3.</em>
</p>

<p align="center">
  <img src="assets/operations-map.svg" alt="SDK operations grouped by domain and risk class" width="100%"><br>
  <em>Operation map: 156 SDK names, grouped by domain and risk class. None are exposed by default.</em>
</p>

## Highlights

<table>
<tr>
<td width="50%" valign="top">

### 🎛️ Empty by default

Choose SDK operations by exact name or by label. Deny rules override allow rules.

</td>
<td width="50%" valign="top">

### 📌 Reviewable selection

Preview offline. Broad allow rules require a pin for the reviewed selection.

</td>
</tr>
<tr>
<td valign="top">

### 🔌 Works with ParsecNET 3

Adapters cover all 156 names in integration SDK 2026.09, over SOAP 1.1 and 1.2. See [verification](docs/en/verification.md) for what was actually tested.

</td>
<td valign="top">

### 🧱 Independent service permissions

The local configuration exposes tools; the ParsecNET administrator independently assigns the service account’s rights and visibility.

</td>
</tr>
<tr>
<td valign="top">

### 📄 Two kinds of pagination

The host can page through tool discovery. Pageable SDK results use a local snapshot, so continuing a result does not send another SOAP request.

</td>
<td valign="top">

### 🧾 Outcomes, not guesses

A confirmed rejection and an unknown outcome are different. A positive service receipt is not evidence that a door or controller carried out an action.

</td>
</tr>
</table>

<details>
<summary><b>Browse operations by domain</b></summary>

The [catalog](docs/en/catalog.md) lists operation names and labels by domain. The [implementation matrix](docs/en/implementation-matrix.md) links to individual references for arguments, results, and session requirements.

</details>

## Typical flow

<img src="assets/flow.svg" alt="From offline selection and pin review to an MCP tool call over SOAP" width="100%">

**1. Start with an empty SDK selection.** Use the bundled [offline configuration](examples/offline.json):

```json
{
  "catalog": "2026.09",
  "local": "matrix_status"
}
```

From the project directory, preview it with Node.js 26.14.0.

<details>
<summary><b>Preview commands for PowerShell and sh</b></summary>

PowerShell:

```powershell
node src/server.mjs --config=examples/offline.json --preview
```

Other systems:

```sh
node src/server.mjs --config=examples/offline.json --preview
```

</details>

Expect `selected: []`, `rows: []`, and `requiresPin: false`. Preview shows SDK selections only; the local `matrix_status` tool appears in the [stdio smoke test](docs/en/quickstart.md).

**2. Choose one read by name.** Create a private `settings.json` outside the repository. This example uses a synthetic address; replace it with your integration service URL before any call. `GetVersion` does not need credentials.

```json
{
  "allow-rule": ["name:GetVersion"],
  "endpoint": "https://parsec.example.test/IntegrationService/IntegrationService.asmx"
}
```

**3. Review the working selection.** Preview the new settings file. Expect `selected: ["GetVersion"]` and `requiresPin: false`. If you use the [HTTPS read template](examples/https-read.template.json) for authenticated reads instead, review its selected names and copy the full `hash` into `expect-selection`. The template carries the reserved example address `parsec.example.test`, so its preview runs as it is; replace the address with your own endpoint before a working run. Preview makes no network call and does not check the pin.

**4. Attach the MCP host.** Pass the reviewed file to the [local stdio server](docs/en/clients.md) and check the full tool list, following `nextCursor` when present.

**5. Make the first read.** With the exact-name example, call `GetVersion` with `{}` in the host. A successful response with a result carries the version string in `structuredContent.data`; offline checks alone do not prove connectivity.

## Requirements & compatibility

| Component | Requirement or verified scope |
|---|---|
| Runtime | **Node.js 26.14.0**, ESM, no third-party packages to install. Windows is the primary verified environment. |
| MCP host | Local subprocess over **stdio**. See [host setup](docs/en/clients.md). |
| ParsecNET 3 | Integration SDK **2026.09**, with adapters for all catalog names. Verification covered a **ParsecNET 3.14.202.x** laboratory installation with SDK **3.14.202.x**; it does not establish compatibility with other installations or versions. |
| SOAP and transport | **SOAP 1.1** (default) or **1.2**. Prefer HTTPS with certificate checks enabled. HTTP requires `allow-insecure-http`; outside loopback it also requires `allow-remote-http`. |

## Safety model in one screen

| Layer | What it controls |
|---|---|
| **1. MCP operator selection** | Allow/deny rules determine which tool names the process lists and accepts. Deny wins; the default is empty. |
| **2. Selection pin** | Broad allow rules require `expect-selection`. The pin guards the reviewed selection, not the account, endpoint, code or schemas, and does not approve an individual call. |
| **3. ParsecNET permissions** | The ParsecNET administrator independently assigns the account’s rights and visibility. Publishing a tool confers no privileges. |

Startup, preview, and tool discovery do not contact ParsecNET. There is no general-purpose tool for arbitrary URL requests, raw XML, or shell commands. The connector does not automatically retry, verify, or roll back writes. See [security](docs/en/security.md) and [error outcomes](docs/en/errors.md).

<details>
<summary><b>Risk classes: meanings and examples</b></summary>

These are selection labels, not permissions or guarantees about everything an operation does.

| Label | What it describes | Example |
|---|---|---|
| `read` | A read, such as querying service metadata | `GetVersion` |
| `write` | A change, such as creating or updating a record | `CreateOrgUnit` |
| `destructive` | Removal of data or configuration | `DeleteOrgUnit` |
| `security` | An operation that affects security, such as changing someone’s access | `BlockPerson` |
| `hardware` | A command directed to equipment | `SendHardwareCommand` |
| `session` | An operator-session lifecycle action | `CloseSession` |

</details>

## What is verified

<img src="assets/verification.svg" alt="Verification on both SOAP versions: 147 confirmed, 7 conditional, 2 not called" width="100%">

- On the laboratory installation with test data and controllers, the result for each SOAP version (1.1 and 1.2) was **147 confirmed, 7 conditional, and 2 not called** out of 156 names.
- For writes on dedicated test objects: **read → change → read → restore → read**.
- `SendHardwareCommand`: the service returned a success receipt; physical execution was not confirmed independently. Command variants other than the open commands, including `8`, `16`, `32` and `64`, were not run, and their behavior is unverified.
- The results apply to the scenarios tested, not all arguments, permissions, or physical effects. See [verification](docs/en/verification.md) for the breakdown.

## Documentation

| Start here | Go deeper |
|---|---|
| [Documentation index](docs/en/index.md) · [MCP hosts](docs/en/clients.md) | [Configuration](docs/en/configuration.md) · [Operation selection](docs/en/operation-selection.md) |
| [Security](docs/en/security.md) · [Troubleshooting](docs/en/troubleshooting.md) | [Protocol](docs/en/protocol.md) · [Errors](docs/en/errors.md) |
| [Catalog](docs/en/catalog.md) · [Verification](docs/en/verification.md) | [Limitations](docs/en/limitations.md) · [Development](docs/en/development.md) |

## Project status & roadmap

**1.0.1** covers the full SDK 2026.09 catalog. Adapter coverage and verified behavior are separate: see [limitations](docs/en/limitations.md) for what has not been verified. See the [release notes](CHANGELOG.md) for changes and the [roadmap](docs/en/roadmap.md) for possible next steps, not release commitments.

## Contributing, security & license

| | Where to go |
|---|---|
| **Contributing** | [Contribution guide](CONTRIBUTING.md) · [Development](docs/en/development.md) |
| **Security** | [Report a vulnerability privately](SECURITY.md) · [Operator security guide](docs/en/security.md) |
| **License** | [Apache-2.0](LICENSE) · [Notices](NOTICE) |
