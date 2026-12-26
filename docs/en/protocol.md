# Protocol

[Contents](index.md) · [Русский](../ru/protocol.md)

The local interface uses newline-delimited UTF-8 JSON-RPC 2.0 over stdio. Start with `initialize` (supported MCP version `2025-11-25`), then send `notifications/initialized`. In server mode stdin and stdout carry protocol messages; use stderr for process diagnostics. SOAP 1.1 and 1.2 are separate, upstream protocols: select one per process with `soap`.

## Listing tools

Start `tools/list` without a cursor. Append `result.tools` from each page, supplying `result.nextCursor` as `params.cursor` on the next request to the same process, until `nextCursor` is absent. Definitions are never split. Startup checks that the whole list can be paged with `id: 0`; a longer ID can still make a particular response too large. Listing does not use SOAP.

## Sessions and references

| Class | What to provide |
|---|---|
| S0 | No existing session. The operator session openers return `sessionRef`. |
| S1 | A valid `sessionRef`; or, where supported and explicitly allowed, omit it to use internal sign-in → method → close. An invalid supplied reference does not trigger internal sign-in. |
| S2 | An explicit `sessionRef` and, where specified, a child reference such as `reportRef`. |
| S3 | A `personEditRef` or `orgUnitEditRef` instead of `sessionRef`, as documented for the operation. |

Operator session lifecycle tools (`OpenSession`, `OpenSessionWithInLocale`, `ContinueSession`, `CloseSession`) are not added automatically. References are opaque and local to the process. Their configured lifetime is not a guarantee of upstream session validity. Check the [individual reference](implementation-matrix.md) for what opens, uses, and closes each resource.

## Results and paging

A normal SDK tool response includes `structuredContent: {operation,data,mcp}` and the same object encoded as JSON text in `content[0].text`. When `mcp.dataState` is `"absent"`, an allowed result element was omitted and there is no `data`; this differs from an empty string, empty array, or allowed `null`. The service’s raw SOAP is not returned.

For pageable results, give the **same tool and process** only `mcpCursor` in the next call’s `arguments`, using `mcp.page.cursor` from the last result. Collect chunks by `start` and stop at `complete: true`.

| Page format | How to join chunks |
|---|---|
| `items` | Array positions |
| `utf8` | Text with offsets in UTF-8 bytes |
| `base64` | Base64 text in groups of four characters |
| `json-bytes` | Base64-decode each page separately, concatenate bytes, then decode UTF-8 and parse JSON |

These pages read a local snapshot, not another SOAP response. Repeating a valid cursor does not call the service. An expired snapshot yields `cursor_expired` when the request reaches cursor validation; once that identifier is forgotten it yields `cursor_invalid`. Admission errors such as `busy` and `rate_limited` can take precedence. See [limits](configuration.md#budgets) and [errors](errors.md).
