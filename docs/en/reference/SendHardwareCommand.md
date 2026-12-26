# SendHardwareCommand

## Overview

Requests an action from access-control equipment associated with a territory.

This card is generated from the operation declaration, the pinned selector revision and the data files of the repository (`scripts/gen-reference.mjs`). Names, types and obligations of arguments are those of the declaration.

## Metadata

| Field | Value |
|---|---|
| SDK operation | `SendHardwareCommand` |
| Selector risk label | `hardware` — sends a command to equipment |
| Domain | `hardware` |
| Data labels | `hardware-command` |
| Effect | `hardware` — sends a command to equipment |
| Session class | `S1` — `sessionRef` is optional; without it the server can sign in internally and close the session after the call when the settings allow it |
| Changes business data | yes |
| Receipt | `baseResult`: a `BaseResult` receipt: `Result` and `ErrorMessage`; `record`: a record |
| Paging | `none` — none: the whole result is returned in one answer |
| SOAP action | `http://parsec.ru/Parsec3IntergationService/SendHardwareCommand` (SOAP 1.1 and 1.2) |
| Tool annotations | `readOnlyHint: false`, `idempotentHint: false`, `destructiveHint: true`, `openWorldHint: true` |
| References | `sessionRef` (`session`) |
| Internal session steps | `OpenSession`, `CloseSession` |
| Reference lifecycle | — |

## Parameters

| Argument | Type | Required | Notes |
|---|---|---|---|
| `territoryID` | GUID string | yes |  |
| `command` | integer | yes |  |
| `sessionRef` | string | no | Optional. An opaque session reference from `OpenSession`, `OpenSessionWithInLocale`. Without it an internal sign-in is used only when the settings allow it (`"internal-session": "allow"`). A supplied but invalid reference is not replaced by a sign-in. |

## Result

The service answers with a `BaseResult` or a type derived from it. `Result` equal to `0` is a success receipt; any other value is a rejection by the service, returned with `isError: true` and `mcp.outcome: "rejected"`. `ErrorMessage` is shown according to `service-messages` of the settings.

A missing result element is not a success: the answer has `isError: true`, `mcp.dataState: "absent"`, `mcp.outcome: "unknown"`, the warning `receipt_absent` and no `data`. Check the state on the service before repeating the call.

The data of the answer is a record.

A damaged receipt (a repeated or unreadable `Result`, or a wrapper that does not fit) is an error in `structuredContent.error` (code `bad_receipt`, `error.outcome: "unknown"`) without `data`. A confirmed receipt (`Result` equal to `0`) that is lost afterwards is also an error without `data`, with `error.outcome: "executed_unreadable"`; the code tells where it was lost. Decoding: `xml_invalid` when the rest of the answer cannot be decoded. Delivery of a decoded answer: `frame_limit` when it does not fit `max-frame-bytes`, `unsafe_output` when the protection finds that it would show a service key or an operator credential. A service key is always checked; an operator credential is found only as far as the `credential-reflection` setting allows (`exact` by default, `substring`, or `off` for no check; see [security](../security.md)), so this is not a guarantee that no credential is returned. A readable refusal is not lost when the rest of the answer is damaged: the answer keeps `isError: true` and `mcp.outcome: "rejected"`, `data` holds only `Result` and, as far as `service-messages` allows, `ErrorMessage`, and the warning `service_result_omitted` is added. An `ErrorMessage` that is unsafe, too long or does not fit `max-frame-bytes` is left out and the warning `service_message_omitted` is added; `Result` and the outcome stay. A refusal that does not fit `max-frame-bytes` even without `ErrorMessage` is an error (code `frame_limit`, `error.outcome: "rejected"`) without `data`. A refusal whose remaining data would show a service key is an error (code `unsafe_output`, `error.outcome: "rejected"`) without `data`.

Outcomes of a call are named in `mcp.outcome` and `error.outcome`: `not_sent` (the target request did not go out), `rejected` (a receipt confirms refusal), `unknown` (the request might have arrived, no reliable receipt) and `executed_unreadable` (a success receipt that could not be decoded or delivered). See [errors](../errors.md).

## Risk and effects

- The operation sends a command to equipment. Its physical effect can be immediate, and a receipt does not prove that the device executed the command. The server asks for no extra confirmation and does not check the state before or after.
- The declaration marks this operation as changing business data.
- This server does not repeat a call automatically. If the outcome is unknown (`mcp.outcome: "unknown"` or `error.outcome: "unknown"`), check the state on the service before deciding to repeat.
- The rights of the operator account are assigned by the ParsecNET administrator independently of this server, which neither checks nor widens them.

Notes on this operation:

- The response contains one `BaseResult` receipt, not a device state report.
- Not verified: whether `Result=0` means service acceptance or actual device execution.

## Verification

Status: `conditional`.

The operation was exercised only partly; the reason is below.

Reason: A successful service receipt was obtained; physical execution was not confirmed independently by software. Command variants other than the open commands, including `8`, `16`, `32` and `64`, were not run; the behavior of those variants is unverified.

A status describes the laboratory run, not other installations, arguments, permissions or controller states; see [what was verified](../verification.md).

## How to enable

Nothing is selected by default. To make this operation available, name it in the settings file:

```json
{
  "allow-rule": ["name:SendHardwareCommand"]
}
```

- Review the selection with `--preview`. If it reports `requiresPin: true`, set `expect-selection` to the printed `hash` ([operation selection](../operation-selection.md)).
- Set `endpoint` and the other settings of the instance ([configuration](../configuration.md)).
- For an internal sign-in set `"internal-session": "allow"` and the operator account pair; otherwise pass `sessionRef` from an opened session.
- The rights of the operator account are assigned by the ParsecNET administrator; enabling the name does not grant them.
