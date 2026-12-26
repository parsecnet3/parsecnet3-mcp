# GetEventHistoryResult

## Overview

Reads a batch of events from an open history report, with the values of the requested fields.

This card is generated from the operation declaration, the pinned selector revision and the data files of the repository (`scripts/gen-reference.mjs`). Names, types and obligations of arguments are those of the declaration.

## Metadata

| Field | Value |
|---|---|
| SDK operation | `GetEventHistoryResult` |
| Selector risk label | `read` — reads data |
| Domain | `events` |
| Data labels | `event-history` |
| Effect | `read` — reads |
| Session class | `S2` — explicit references are required: `sessionRef`, `reportRef` |
| Changes business data | no |
| Receipt | `value`: data without a receipt code; `array`: an array |
| Paging | `native` — native: paging is done by arguments of the SDK operation |
| SOAP action | `http://parsec.ru/Parsec3IntergationService/GetEventHistoryResult` (SOAP 1.1 and 1.2) |
| Tool annotations | `readOnlyHint: true`, `idempotentHint: true`, `destructiveHint: false`, `openWorldHint: true` |
| References | `sessionRef` (`session`), `reportRef` (`report`) |
| Internal session steps | — |
| Reference lifecycle | — |

## Parameters

| Argument | Type | Required | Notes |
|---|---|---|---|
| `fields` | array of GUID string | no | Structure as declared by the SDK type; the exact schema is in `tools/list`. |
| `offset` | integer | yes |  |
| `count` | integer | yes |  |
| `sessionRef` | string | yes | Required. An opaque session reference from `OpenSession`, `OpenSessionWithInLocale`. |
| `reportRef` | string | yes | Required. An opaque reference returned by `OpenEventHistorySession`; it belongs to the session that opened it. |

## Result

The operation returns data without a `Result` receipt.

A missing result element is not an error: `data` is omitted and the answer is marked `mcp.dataState: "absent"`.

The data of the answer is an array.

A repeated, unreadable or inconsistent result is an error in `structuredContent.error` (code `bad_receipt` or `xml_invalid`) without `data`; once the request has gone out its `error.outcome` is `null`, because the operation is declared as a read.

Outcomes of a call are named in `mcp.outcome` and `error.outcome`: `not_sent` (the target request did not go out), `rejected` (a receipt confirms refusal), `unknown` (the request might have arrived, no reliable receipt) and `executed_unreadable` (a success receipt that could not be decoded or delivered). See [errors](../errors.md).

## Risk and effects

- The operation is declared as a read. Returned values (names, identifiers, times) can remain in the chat history and in the logs of the MCP host; that depends on the host, not on this server.
- The rights of the operator account are assigned by the ParsecNET administrator independently of this server, which neither checks nor widens them.

Notes on this operation:

- Pass the sessionRef and its reportRef from OpenEventHistorySession.
- The service applies offset and count. MCP does not issue a local continuation cursor or fetch the next batch automatically.
- Values[i] corresponds to fields[i]; send the field GUIDs in the order you want to read them.
- Not verified: the maximum count and how the service handles missing or empty fields and out-of-range pagination parameters.

## Verification

Status: `confirmed`.

The operation was exercised on the laboratory installation, on both SOAP versions, in the scenarios described in the verification report.

A status describes the laboratory run, not other installations, arguments, permissions or controller states; see [what was verified](../verification.md).

## How to enable

Nothing is selected by default. To make this operation available, name it in the settings file:

```json
{
  "allow-rule": ["name:GetEventHistoryResult"]
}
```

- Review the selection with `--preview`. If it reports `requiresPin: true`, set `expect-selection` to the printed `hash` ([operation selection](../operation-selection.md)).
- Set `endpoint` and the other settings of the instance ([configuration](../configuration.md)).
- The rights of the operator account are assigned by the ParsecNET administrator; enabling the name does not grant them.
