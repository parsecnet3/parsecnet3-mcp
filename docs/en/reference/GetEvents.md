# GetEvents

## Overview

Reads historical events for a territory and an employee or department over a specified period.

This card is generated from the operation declaration, the pinned selector revision and the data files of the repository (`scripts/gen-reference.mjs`). Names, types and obligations of arguments are those of the declaration.

## Metadata

| Field | Value |
|---|---|
| SDK operation | `GetEvents` |
| Selector risk label | `read` — reads data |
| Domain | `events` |
| Data labels | `event-history` |
| Effect | `read` — reads |
| Session class | `S1` — `sessionRef` is optional; without it the server can sign in internally and close the session after the call when the settings allow it |
| Changes business data | no |
| Receipt | `baseResult`: a `BaseResult` receipt: `Result` and `ErrorMessage`; `record`: a record |
| Paging | `local` — local: a large result is delivered in pages from memory with `mcpCursor`, without another request to the service |
| SOAP action | `http://parsec.ru/Parsec3IntergationService/GetEvents` (SOAP 1.1 and 1.2) |
| Tool annotations | `readOnlyHint: true`, `idempotentHint: true`, `destructiveHint: false`, `openWorldHint: true` |
| References | `sessionRef` (`session`) |
| Internal session steps | `OpenSession`, `CloseSession` |
| Reference lifecycle | — |

## Parameters

| Argument | Type | Required | Notes |
|---|---|---|---|
| `TerritoryID` | GUID string | yes |  |
| `PersNodeID` | GUID string | yes |  |
| `dtFrom` | string | yes |  |
| `dtTo` | string | yes |  |
| `sessionRef` | string | no | Optional. An opaque session reference from `OpenSession`, `OpenSessionWithInLocale`. Without it an internal sign-in is used only when the settings allow it (`"internal-session": "allow"`). A supplied but invalid reference is not replaced by a sign-in. |
| `mcpCursor` | string | no | Continuation cursor of a result delivered in pages. Use it alone, without other arguments; it is valid for this process only. |

## Result

The service answers with a `BaseResult` or a type derived from it. `Result` equal to `0` is a success receipt; any other value is a rejection by the service, returned with `isError: true` and `mcp.outcome: "rejected"`. `ErrorMessage` is shown according to `service-messages` of the settings.

A missing result element is not an error: `data` is omitted and the answer is marked `mcp.dataState: "absent"`.

The data of the answer is a record.

A damaged receipt (a repeated or unreadable `Result`, or a wrapper that does not fit) is an error in `structuredContent.error` (code `bad_receipt`) without `data`. A confirmed receipt (`Result` equal to `0`) that is lost afterwards is also an error without `data`; the code tells where it was lost. Decoding: `xml_invalid` when the rest of the answer cannot be decoded. Delivery of a decoded answer: `frame_limit` when it does not fit `max-frame-bytes`, `unsafe_output` when the protection finds that it would show a service key or an operator credential. A service key is always checked; an operator credential is found only as far as the `credential-reflection` setting allows (`exact` by default, `substring`, or `off` for no check; see [security](../security.md)), so this is not a guarantee that no credential is returned. For all of them `error.outcome` is `null`, because the operation is declared as a read. A readable refusal is not lost when the rest of the answer is damaged: the answer keeps `isError: true` and `mcp.outcome: "rejected"`, `data` holds only `Result` and, as far as `service-messages` allows, `ErrorMessage`, and the warning `service_result_omitted` is added. An `ErrorMessage` that is unsafe, too long or does not fit `max-frame-bytes` is left out and the warning `service_message_omitted` is added; `Result` and the outcome stay. A refusal that does not fit `max-frame-bytes` even without `ErrorMessage` is cut down to its receipt: `data` holds `Result` (and `ErrorMessage` when it fits) and the warning `frame_limit` is added. A refusal whose remaining data would show a service key is an error (code `unsafe_output`, `error.outcome: "rejected"`) without `data`.

When the answer does not fit the frame limit, it is delivered in pages: repeat the call with `mcpCursor`.

Outcomes of a call are named in `mcp.outcome` and `error.outcome`: `not_sent` (the target request did not go out), `rejected` (a receipt confirms refusal), `unknown` (the request might have arrived, no reliable receipt) and `executed_unreadable` (a success receipt that could not be decoded or delivered). See [errors](../errors.md).

## Risk and effects

- The operation is declared as a read. Returned values (names, identifiers, times) can remain in the chat history and in the logs of the MCP host; that depends on the host, not on this server.
- The rights of the operator account are assigned by the ParsecNET administrator independently of this server, which neither checks nor widens them.

Notes on this operation:

- This is the legacy API. For new integrations, use OpenEventHistorySession and its report-reading operations.
- Value contains EventsHistory. EventPersonIndex and EventTerritoryIndex are returned as indexes; MCP does not replace them with person or territory records.
- A large response can be delivered in local pages.

## Verification

Status: `confirmed`.

The operation was exercised on the laboratory installation, on both SOAP versions, in the scenarios described in the verification report.

A status describes the laboratory run, not other installations, arguments, permissions or controller states; see [what was verified](../verification.md).

## How to enable

Nothing is selected by default. To make this operation available, name it in the settings file:

```json
{
  "allow-rule": ["name:GetEvents"]
}
```

- Review the selection with `--preview`. If it reports `requiresPin: true`, set `expect-selection` to the printed `hash` ([operation selection](../operation-selection.md)).
- Set `endpoint` and the other settings of the instance ([configuration](../configuration.md)).
- For an internal sign-in set `"internal-session": "allow"` and the operator account pair; otherwise pass `sessionRef` from an opened session.
- The rights of the operator account are assigned by the ParsecNET administrator; enabling the name does not grant them.
