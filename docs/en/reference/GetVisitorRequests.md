# GetVisitorRequests

## Overview

Lists visitor requests for an organizational unit, filtered by a starting date and selected statuses.

This card is generated from the operation declaration, the pinned selector revision and the data files of the repository (`scripts/gen-reference.mjs`). Names, types and obligations of arguments are those of the declaration.

## Metadata

| Field | Value |
|---|---|
| SDK operation | `GetVisitorRequests` |
| Selector risk label | `read` — reads data |
| Domain | `visitor` |
| Data labels | `visitor-request` |
| Effect | `read` — reads |
| Session class | `S1` — `sessionRef` is optional; without it the server can sign in internally and close the session after the call when the settings allow it |
| Changes business data | no |
| Receipt | `value`: data without a receipt code; `array`: an array |
| Paging | `local` — local: a large result is delivered in pages from memory with `mcpCursor`, without another request to the service |
| SOAP action | `http://parsec.ru/Parsec3IntergationService/GetVisitorRequests` (SOAP 1.1 and 1.2) |
| Tool annotations | `readOnlyHint: true`, `idempotentHint: true`, `destructiveHint: false`, `openWorldHint: true` |
| References | `sessionRef` (`session`) |
| Internal session steps | `OpenSession`, `CloseSession` |
| Reference lifecycle | — |

## Parameters

| Argument | Type | Required | Notes |
|---|---|---|---|
| `orgUnitID` | GUID string | yes |  |
| `from` | string | yes |  |
| `issued` | boolean | yes |  |
| `accepted` | boolean | yes |  |
| `declined` | boolean | yes |  |
| `active` | boolean | yes |  |
| `completed` | boolean | yes |  |
| `sessionRef` | string | no | Optional. An opaque session reference from `OpenSession`, `OpenSessionWithInLocale`. Without it an internal sign-in is used only when the settings allow it (`"internal-session": "allow"`). A supplied but invalid reference is not replaced by a sign-in. |
| `mcpCursor` | string | no | Continuation cursor of a result delivered in pages. Use it alone, without other arguments; it is valid for this process only. |

## Result

The operation returns data without a `Result` receipt.

A missing result element is not an error: `data` is omitted and the answer is marked `mcp.dataState: "absent"`.

The data of the answer is an array.

A repeated, unreadable or inconsistent result is an error in `structuredContent.error` (code `bad_receipt` or `xml_invalid`) without `data`; once the request has gone out its `error.outcome` is `null`, because the operation is declared as a read.

When the answer does not fit the frame limit, it is delivered in pages: repeat the call with `mcpCursor`.

Outcomes of a call are named in `mcp.outcome` and `error.outcome`: `not_sent` (the target request did not go out), `rejected` (a receipt confirms refusal), `unknown` (the request might have arrived, no reliable receipt) and `executed_unreadable` (a success receipt that could not be decoded or delivered). See [errors](../errors.md).

## Risk and effects

- The operation is declared as a read. Returned values (names, identifiers, times) can remain in the chat history and in the logs of the MCP host; that depends on the host, not on this server.
- The rights of the operator account are assigned by the ParsecNET administrator independently of this server, which neither checks nor widens them.

Notes on this operation:

- Supply all five status flags: `issued`, `accepted`, `declined`, `active`, and `completed`. The service is documented to use only the date part of `from`.
- MCP keeps records that do not match the requested unit or statuses and adds `visitor_selection_mismatch`.
- Not verified: exact date boundaries and which requests are visible to a given operator.

## Verification

Status: `confirmed`.

The operation was exercised on the laboratory installation, on both SOAP versions, in the scenarios described in the verification report.

A status describes the laboratory run, not other installations, arguments, permissions or controller states; see [what was verified](../verification.md).

## How to enable

Nothing is selected by default. To make this operation available, name it in the settings file:

```json
{
  "allow-rule": ["name:GetVisitorRequests"]
}
```

- Review the selection with `--preview`. If it reports `requiresPin: true`, set `expect-selection` to the printed `hash` ([operation selection](../operation-selection.md)).
- Set `endpoint` and the other settings of the instance ([configuration](../configuration.md)).
- For an internal sign-in set `"internal-session": "allow"` and the operator account pair; otherwise pass `sessionRef` from an opened session.
- The rights of the operator account are assigned by the ParsecNET administrator; enabling the name does not grant them.
