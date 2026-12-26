# ContinueSession

## Overview

Keeps an existing operator session open using its `sessionRef`.

This card is generated from the operation declaration, the pinned selector revision and the data files of the repository (`scripts/gen-reference.mjs`). Names, types and obligations of arguments are those of the declaration.

## Metadata

| Field | Value |
|---|---|
| SDK operation | `ContinueSession` |
| Selector risk label | `session` — session and reference management |
| Domain | `session` |
| Data labels | `session` |
| Effect | `session_touch` — extends the operator session |
| Session class | `S2` — explicit references are required: `sessionRef` |
| Changes business data | no |
| Receipt | `continueCode`: a numeric code of the continue call; `scalar`: a scalar value |
| Paging | `none` — none: the whole result is returned in one answer |
| SOAP action | `http://parsec.ru/Parsec3IntergationService/ContinueSession` (SOAP 1.1 and 1.2) |
| Tool annotations | `readOnlyHint: false`, `idempotentHint: false`, `destructiveHint: false`, `openWorldHint: true` |
| References | `sessionRef` (`session`) |
| Internal session steps | — |
| Reference lifecycle | extends a `session` reference |

## Parameters

| Argument | Type | Required | Notes |
|---|---|---|---|
| `sessionRef` | string | yes | Required. An opaque session reference from `OpenSession`, `OpenSessionWithInLocale`. |

## Result

The service answers with a numeric code. Code `0` is a confirmation; code `-1` is a rejection (`isError: true`, `mcp.outcome: "rejected"`). Any other integer is not a documented receipt: the answer is `isError: true` with `mcp.outcome: "unknown"` and the code in `data`, not a rejection. A missing result, a value that is not an integer or a damaged wrapper is an error (`structuredContent.error`, code `bad_receipt`, `error.outcome: "unknown"`) without `data`.

The data of the answer is a scalar value.

Outcomes of a call are named in `mcp.outcome` and `error.outcome`: `not_sent` (the target request did not go out), `rejected` (a receipt confirms refusal), `unknown` (the request might have arrived, no reliable receipt) and `executed_unreadable` (a success receipt that could not be decoded or delivered). See [errors](../errors.md).

## Risk and effects

- The operation works with the operator session or with references held by this process. An unclosed session can remain on the service: check the close state in the result (`mcp.close`).
- It extends the operator session on the service.
- The declaration marks this operation as not changing business data.
- This server does not repeat a call automatically. If the outcome is unknown (`mcp.outcome: "unknown"` or `error.outcome: "unknown"`), check the state on the service before deciding to repeat.
- The rights of the operator account are assigned by the ParsecNET administrator independently of this server, which neither checks nor widens them.

Notes on this operation:

- The service returns a single integer: `0` confirms success and `-1` indicates rejection. MCP treats other codes as an unknown outcome.
- A confirmed `0` renews the local MCP reference only if it has not already expired.
- Not verified: how much time the service adds on success.

## Verification

Status: `confirmed`.

The operation was exercised on the laboratory installation, on both SOAP versions, in the scenarios described in the verification report.

A status describes the laboratory run, not other installations, arguments, permissions or controller states; see [what was verified](../verification.md).

## How to enable

Nothing is selected by default. To make this operation available, name it in the settings file:

```json
{
  "allow-rule": ["name:ContinueSession"]
}
```

- Review the selection with `--preview`. If it reports `requiresPin: true`, set `expect-selection` to the printed `hash` ([operation selection](../operation-selection.md)).
- Set `endpoint` and the other settings of the instance ([configuration](../configuration.md)).
- The rights of the operator account are assigned by the ParsecNET administrator; enabling the name does not grant them.
