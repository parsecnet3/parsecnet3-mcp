# ChangePersonIdentifier

## Overview

Updates the settings of an identifier already assigned to an access subject.

This card is generated from the operation declaration, the pinned selector revision and the data files of the repository (`scripts/gen-reference.mjs`). Names, types and obligations of arguments are those of the declaration.

## Metadata

| Field | Value |
|---|---|
| SDK operation | `ChangePersonIdentifier` |
| Selector risk label | `security` — affects access control, identifiers or where data is sent |
| Domain | `identifier` |
| Data labels | `identifier` |
| Effect | `security_write` — writes access-related data |
| Session class | `S3` — a reference to an editing resource opened earlier is required: `personEditRef` |
| Changes business data | yes |
| Receipt | `baseResult`: a `BaseResult` receipt: `Result` and `ErrorMessage`; `record`: a record |
| Paging | `none` — none: the whole result is returned in one answer |
| SOAP action | `http://parsec.ru/Parsec3IntergationService/ChangePersonIdentifier` (SOAP 1.1 and 1.2) |
| Tool annotations | `readOnlyHint: false`, `idempotentHint: false`, `destructiveHint: false`, `openWorldHint: true` |
| References | `personEditRef` (`personEdit`) |
| Internal session steps | — |
| Reference lifecycle | — |

## Parameters

| Argument | Type | Required | Notes |
|---|---|---|---|
| `identifier` | object `BaseIdentifier` or a derived type (with `$type`) | no | Structure as declared by the SDK type; the exact schema is in `tools/list`. |
| `personEditRef` | string | yes | Required. An opaque reference returned by `OpenPersonEditingSession`; it belongs to the session that opened it. |

## Result

The service answers with a `BaseResult` or a type derived from it. `Result` equal to `0` is a success receipt; any other value is a rejection by the service, returned with `isError: true` and `mcp.outcome: "rejected"`. `ErrorMessage` is shown according to `service-messages` of the settings.

A missing result element is not a success: the answer has `isError: true`, `mcp.dataState: "absent"`, `mcp.outcome: "unknown"`, the warning `receipt_absent` and no `data`. Check the state on the service before repeating the call.

The data of the answer is a record.

A damaged receipt (a repeated or unreadable `Result`, or a wrapper that does not fit) is an error in `structuredContent.error` (code `bad_receipt`, `error.outcome: "unknown"`) without `data`. A confirmed receipt (`Result` equal to `0`) that is lost afterwards is also an error without `data`, with `error.outcome: "executed_unreadable"`; the code tells where it was lost. Decoding: `xml_invalid` when the rest of the answer cannot be decoded. Delivery of a decoded answer: `frame_limit` when it does not fit `max-frame-bytes`, `unsafe_output` when the protection finds that it would show a service key or an operator credential. A service key is always checked; an operator credential is found only as far as the `credential-reflection` setting allows (`exact` by default, `substring`, or `off` for no check; see [security](../security.md)), so this is not a guarantee that no credential is returned. A readable refusal is not lost when the rest of the answer is damaged: the answer keeps `isError: true` and `mcp.outcome: "rejected"`, `data` holds only `Result` and, as far as `service-messages` allows, `ErrorMessage`, and the warning `service_result_omitted` is added. An `ErrorMessage` that is unsafe, too long or does not fit `max-frame-bytes` is left out and the warning `service_message_omitted` is added; `Result` and the outcome stay. A refusal that does not fit `max-frame-bytes` even without `ErrorMessage` is an error (code `frame_limit`, `error.outcome: "rejected"`) without `data`. A refusal whose remaining data would show a service key is an error (code `unsafe_output`, `error.outcome: "rejected"`) without `data`.

Outcomes of a call are named in `mcp.outcome` and `error.outcome`: `not_sent` (the target request did not go out), `rejected` (a receipt confirms refusal), `unknown` (the request might have arrived, no reliable receipt) and `executed_unreadable` (a success receipt that could not be decoded or delivered). See [errors](../errors.md).

## Risk and effects

- The operation affects access control, identifiers, or the place where data is sent. A wrong call can grant or deny passage to people or send data to an unintended recipient. Review it before enabling.
- The declaration marks this operation as changing business data.
- This server does not repeat a call automatically. If the outcome is unknown (`mcp.outcome: "unknown"` or `error.outcome: "unknown"`), check the state on the service before deciding to repeat.
- The rights of the operator account are assigned by the ParsecNET administrator independently of this server, which neither checks nor widens them.

Notes on this operation:

- Requires `personEditRef` from `OpenPersonEditingSession`; MCP keeps the reference after success.
- The service ignores `PRIVILEGE_MASK` in this call.
- Not verified: which fields the service uses to locate an identifier and what happens if it cannot find one.

## Verification

Status: `confirmed`.

The operation was exercised on the laboratory installation, on both SOAP versions, in the scenarios described in the verification report.

A status describes the laboratory run, not other installations, arguments, permissions or controller states; see [what was verified](../verification.md).

## How to enable

Nothing is selected by default. To make this operation available, name it in the settings file:

```json
{
  "allow-rule": ["name:ChangePersonIdentifier"]
}
```

- Review the selection with `--preview`. If it reports `requiresPin: true`, set `expect-selection` to the printed `hash` ([operation selection](../operation-selection.md)).
- Set `endpoint` and the other settings of the instance ([configuration](../configuration.md)).
- The rights of the operator account are assigned by the ParsecNET administrator; enabling the name does not grant them.
