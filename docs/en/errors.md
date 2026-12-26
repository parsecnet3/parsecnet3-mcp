# Errors and outcomes

[Contents](index.md) · [Русский](../ru/errors.md)

## Process exit

| Exit code | Meaning |
|---:|---|
| `0` | Normal exit, successful preview or help |
| `1` | Internal error |
| `2` | Startup refused: configuration, selection, or tool-list preflight |
| `4` | Stdio failure |

For exit `2` look for the stable code in stderr, usually in `Ошибка запуска [<code>]: …`. The exception is the legacy environment check, `Ошибка матрицы: legacy_env_unsupported`.

| Common codes | Check |
|---|---|
| `unknown_flag`, `duplicate_flag`, `missing_value` | Startup arguments |
| `config_unreadable`, `config_too_large`, `config_invalid_encoding`, `config_invalid_json`, `config_duplicate_key`, `config_unknown_key`, `config_secret_key` | Configuration file and schema |
| `config_invalid_value`, `invalid_value`, `event_url_invalid` | Key value, rule syntax, known labels/names, or event prefixes |
| `flag_conflict`, `endpoint_required`, `invalid_endpoint`, `insecure_http_denied`, `remote_http_denied`, `tls_verification_disabled` | Endpoint and transport policy |
| `credentials_required`, `unexpected_credentials` | Whether the selected tools and policy need the account pair |
| `pin_required`, `pin_mismatch` | Review preview before setting a pin |
| `frame_limit` | Tool-list preflight: stderr states the minimum frame size in bytes for `id: 0` |

## RPC and tool calls

A valid call to an unpublished name returns JSON-RPC `-32602` (`Unknown tool`) without contacting ParsecNET. A service rejection or execution-layer failure instead returns `isError: true`. With a rejected receipt, look at `mcp.outcome: "rejected"`; an execution-layer error has `structuredContent.error` with `code`, `phase` and `outcome`. `Result: 0` is a success receipt for operations that use that convention; other operations can use different receipt shapes.

| Outcome | Meaning |
|---|---|
| `not_sent` | The target request did not go out; an internal login may have been attempted |
| `rejected` | A receipt confirms refusal |
| `unknown` | The target request might have arrived, but there is no reliable receipt |
| `executed_unreadable` | There is a success receipt, but the result could not be decoded or delivered |

Some errors have `outcome: null`. For a write with an uncertain or unreadable result, do not blindly repeat it. Investigate the service state separately. The connector does not verify or reverse writes.

Treat any of these three independent signals as “the internal session may still be open”: `mcp.close: "unconfirmed"`, `error.closeState: "unconfirmed"`, or `error.reason: "internal_session_may_remain"`. The last can accompany `closeState: "not_attempted"` if a login was sent but no usable key arrived. Closure and method outcomes are separate.
