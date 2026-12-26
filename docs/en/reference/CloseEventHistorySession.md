# CloseEventHistorySession

## Overview

Closes the service-side session for an event history report.

This card is generated from the operation declaration, the pinned selector revision and the data files of the repository (`scripts/gen-reference.mjs`). Names, types and obligations of arguments are those of the declaration.

## Metadata

| Field | Value |
|---|---|
| SDK operation | `CloseEventHistorySession` |
| Selector risk label | `read` — a label of the selector; it does not state what the call does, see the effect below |
| Domain | `events` |
| Data labels | `event-history` |
| Effect | `resource_close` — closes a service resource |
| Session class | `S2` — explicit references are required: `sessionRef`, `reportRef` |
| Changes business data | no |
| Receipt | `emptyReceipt`: an empty wrapper without a receipt code; no data |
| Paging | `none` — none: the whole result is returned in one answer |
| SOAP action | `http://parsec.ru/Parsec3IntergationService/CloseEventHistorySession` (SOAP 1.1 and 1.2) |
| Tool annotations | `readOnlyHint: false`, `idempotentHint: false`, `destructiveHint: false`, `openWorldHint: true` |
| References | `sessionRef` (`session`), `reportRef` (`report`) |
| Internal session steps | — |
| Reference lifecycle | closes a `report` reference |

## Parameters

| Argument | Type | Required | Notes |
|---|---|---|---|
| `sessionRef` | string | yes | Required. An opaque session reference from `OpenSession`, `OpenSessionWithInLocale`. |
| `reportRef` | string | yes | Required. An opaque reference returned by `OpenEventHistorySession`; it belongs to the session that opened it. |

## Result

The service answers with an empty wrapper. There is no receipt code and no result element: a confirmed call returns no `data` and is marked `mcp.dataState: "absent"`; success means only that the call did not fail, and the state of the data is not confirmed. A wrapper with any content is a damaged receipt: the answer is an error (`structuredContent.error`, code `bad_receipt`, `error.outcome: "unknown"`) without `data`.

Outcomes of a call are named in `mcp.outcome` and `error.outcome`: `not_sent` (the target request did not go out), `rejected` (a receipt confirms refusal), `unknown` (the request might have arrived, no reliable receipt) and `executed_unreadable` (a success receipt that could not be decoded or delivered). See [errors](../errors.md).

## Risk and effects

- The operation works with the operator session or with references held by this process. An unclosed session can remain on the service: check the close state in the result (`mcp.close`).
- It closes a resource on the service; the local reference stops being valid.
- The declaration marks this operation as not changing business data.
- This server does not repeat a call automatically. If the outcome is unknown (`mcp.outcome: "unknown"` or `error.outcome: "unknown"`), check the state on the service before deciding to repeat.
- The rights of the operator account are assigned by the ParsecNET administrator independently of this server, which neither checks nor widens them.

Notes on this operation:

- Requires both `sessionRef` and the `reportRef` issued for that session.
- A valid empty response confirms closure and invalidates `reportRef`; it contains no report data.
- Not verified: whether closing the operator session itself releases the report on the service.

## Verification

Status: `confirmed`.

The operation was exercised on the laboratory installation, on both SOAP versions, in the scenarios described in the verification report.

A status describes the laboratory run, not other installations, arguments, permissions or controller states; see [what was verified](../verification.md).

## How to enable

Nothing is selected by default. To make this operation available, name it in the settings file:

```json
{
  "allow-rule": ["name:CloseEventHistorySession"]
}
```

- Review the selection with `--preview`. If it reports `requiresPin: true`, set `expect-selection` to the printed `hash` ([operation selection](../operation-selection.md)).
- Set `endpoint` and the other settings of the instance ([configuration](../configuration.md)).
- The rights of the operator account are assigned by the ParsecNET administrator; enabling the name does not grant them.
