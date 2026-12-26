# GetAnyData

## Overview

Passes an optional string to the service and returns a list of strings. The operation has no documented business purpose.

This card is generated from the operation declaration, the pinned selector revision and the data files of the repository (`scripts/gen-reference.mjs`). Names, types and obligations of arguments are those of the declaration.

## Metadata

| Field | Value |
|---|---|
| SDK operation | `GetAnyData` |
| Selector risk label | `write` — a label of the selector; it does not state what the call does, see the effect below |
| Domain | `unknown` |
| Data labels | `unknown` |
| Effect | `write` — declared as a write as a precaution; changing business data is not established |
| Session class | `S1` — `sessionRef` is optional; without it the server can sign in internally and close the session after the call when the settings allow it |
| Changes business data | not established |
| Receipt | `value`: data without a receipt code; `array`: an array |
| Paging | `local` — local: a large result is delivered in pages from memory with `mcpCursor`, without another request to the service |
| SOAP action | `http://parsec.ru/Parsec3IntergationService/GetAnyData` (SOAP 1.1 and 1.2) |
| Tool annotations | `readOnlyHint: false`, `idempotentHint: false`, `destructiveHint: false`, `openWorldHint: true` |
| References | `sessionRef` (`session`) |
| Internal session steps | `OpenSession`, `CloseSession` |
| Reference lifecycle | — |

## Parameters

| Argument | Type | Required | Notes |
|---|---|---|---|
| `data` | string | no |  |
| `sessionRef` | string | no | Optional. An opaque session reference from `OpenSession`, `OpenSessionWithInLocale`. Without it an internal sign-in is used only when the settings allow it (`"internal-session": "allow"`). A supplied but invalid reference is not replaced by a sign-in. |
| `mcpCursor` | string | no | Continuation cursor of a result delivered in pages. Use it alone, without other arguments; it is valid for this process only. |

## Result

The operation returns data without a `Result` receipt, but it is not declared as a read.

A missing result element is not a success: the answer has `isError: true`, `mcp.dataState: "absent"`, `mcp.outcome: "unknown"`, the warning `receipt_absent` and no `data`. Check the state on the service before repeating the call.

The data of the answer is an array.

A repeated, unreadable or inconsistent result is an error in `structuredContent.error` (code `bad_receipt` or `xml_invalid`) without `data`. Its `error.outcome` is `"unknown"` (the request may have arrived) or `"executed_unreadable"` (a success receipt that could not be decoded or delivered).

When the answer does not fit the frame limit, it is delivered in pages: repeat the call with `mcpCursor`.

Outcomes of a call are named in `mcp.outcome` and `error.outcome`: `not_sent` (the target request did not go out), `rejected` (a receipt confirms refusal), `unknown` (the request might have arrived, no reliable receipt) and `executed_unreadable` (a success receipt that could not be decoded or delivered). See [errors](../errors.md).

## Risk and effects

- The operation is declared with the effect `write` as a precaution, but it is not established that it changes business data. Treat a call as a possible write: a receipt confirms the answer of the service, not the resulting state.
- Whether the operation changes business data is not established.
- This server does not repeat a call automatically. If the outcome is unknown (`mcp.outcome: "unknown"` or `error.outcome: "unknown"`), check the state on the service before deciding to repeat.
- The rights of the operator account are assigned by the ParsecNET administrator independently of this server, which neither checks nor widens them.

Notes on this operation:

- Omitting data is distinct from sending an empty string. Individual response entries may be null.
- If the service omits the result, MCP reports an unknown outcome rather than an empty list.
- Not verified: the expected input format, the meaning of returned strings, and whether the operation has side effects.

## Verification

Status: `not_called`.

The operation was not called in the laboratory run.

Reason: Not called on either SOAP version.

A status describes the laboratory run, not other installations, arguments, permissions or controller states; see [what was verified](../verification.md).

## How to enable

Nothing is selected by default. To make this operation available, name it in the settings file:

```json
{
  "allow-rule": ["name:GetAnyData"]
}
```

- Review the selection with `--preview`. If it reports `requiresPin: true`, set `expect-selection` to the printed `hash` ([operation selection](../operation-selection.md)).
- Set `endpoint` and the other settings of the instance ([configuration](../configuration.md)).
- For an internal sign-in set `"internal-session": "allow"` and the operator account pair; otherwise pass `sessionRef` from an opened session.
- The rights of the operator account are assigned by the ParsecNET administrator; enabling the name does not grant them.
