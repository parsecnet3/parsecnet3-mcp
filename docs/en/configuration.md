# Configuration

[Contents](index.md) · [Русский](../ru/configuration.md)

The only startup arguments are `--config=<path>` (once), `--preview`, and `--help`. Preview writes a JSON line without starting MCP; help does not read the file. The server does not search for a default file or merge settings with CLI options. Without a file the selection is empty and no local tool is published. Legacy `PN3_MCP_*` environment variables are rejected, even with help.

Use an ordinary local file up to 1 MiB, with a strict UTF-8 JSON object at depth at most 64. Unknown or duplicate keys, including escaped equivalents, are rejected. On Windows, UNC paths, device paths/names and alternate data streams are rejected. The server does not check file ACLs: keep the file and its parent directories under trusted control. Changes take effect only after a restart.

| Key | Accepted value and default |
|---|---|
| `catalog` | Only `"2026.09"`; the default |
| `allow-rule`, `deny-rule` | String arrays, each up to 512 rules of 1–4096 UTF-16 code units; `[]` |
| `local` | `"matrix_status"` or omit; the local tool is outside the SDK rules |
| `internal-session` | `"allow"` or `"deny"` (default); whether supported S1 tools may sign in internally |
| `endpoint` | One ASCII integration URL (12–512 characters), ending in `.asmx`; no default; required at startup for a nonempty SDK selection |
| `soap` | `"1.1"` (default) or `"1.2"` |
| `allow-insecure-http`, `allow-remote-http` | JSON booleans; `false` |
| `tls-ca-file` | PEM file path up to 4096 UTF-16 code units; optional, relative paths resolve from the settings file |
| `username`, `password` | Both or neither; 1–1024 UTF-16 code units each, without control characters or U+FFFE/U+FFFF; whitespace is not trimmed |
| `domain` | Internal sign-in domain; up to 256 UTF-16 code units, no U+0000–U+001F or U+007F; omitted and empty are distinct |
| `service-messages` | `"show"` (default) or `"hide"` for the root `ErrorMessage`; hiding preserves the receipt code |
| `credential-reflection` | `"exact"` (default), `"substring"` or `"off"`; see [security](security.md) |
| `expect-selection` | 64 lowercase hex digits; see [pins](operation-selection.md) |
| `event-url-allow` | Nonempty list of literal prefixes, each up to 2048 code points; only with `EventsSubscribe` selected |
| `previous-selection` | Up to 4096 distinct names from the registry; optional comparison baseline |
| `budgets` | An object containing only the keys below |

Use HTTPS, with both HTTP flags omitted or `false`. The endpoint must not include credentials, a query, a fragment, percent-encoding, backslashes, or dot segments. HTTP to `127.0.0.1` or `[::1]` needs `allow-insecure-http: true`; other HTTP addresses need both flags set to `true`. `allow-remote-http` without `allow-insecure-http` is invalid even with no endpoint.

For private CAs, `tls-ca-file` adds trust for this instance without disabling certificate or hostname checks. Prefer a relative path such as `certs/ca.pem`. Windows drive-qualified local paths are accepted; paths beginning with `/` or `\` are rejected, including POSIX absolute paths. Supply an ordinary local PEM file, at most 1 MiB, containing 1–64 X.509 `CERTIFICATE` blocks and no private keys or unrelated text. Preview also reads this file. HTTPS refuses `NODE_TLS_REJECT_UNAUTHORIZED=0`.

The account pair is required if the selection includes a session opener such as `OpenSession`, or an S1 operation with internal login support and `internal-session: "allow"`. If nothing in the selection uses the pair under the configured policy, startup rejects it. Preview checks file syntax and policy compatibility but does not check whether the selection has the endpoint or credentials it would need at startup.

## Budgets

Use JSON integers under `budgets`, except for the three-integer `timeout-ms` array. The implementation’s table is in [`limits.mjs`](../../src/kernel/limits.mjs).

| Key | Default | Range |
|---|---:|---:|
| `rate-limit-login` (internal logins/minute) | 12 | 0–3,600 |
| `rate-limit` (starts/minute) | 120 | 0–3,600 |
| `timeout-ms` (login, operation, close) | `[15000,60000,10000]` | 1–300,000 each |
| `max-input-bytes` | 1,048,576 | 1,024–16,777,216 |
| `max-frame-bytes` | 200,000 | 4,096–4,194,304 |
| `max-soap-request` | 4,194,304 | 1,024–33,554,432 |
| `max-soap-response` | 8,388,608 | 1,024–33,554,432 |
| `xml-max-depth` | 64 | 8–128 |
| `xml-max-nodes` | 100,000 | 16–500,000 |
| `snapshot-bytes` | 16,777,216 | 0–67,108,864 |
| `snapshot-ttl` (seconds) | 300 | 1–3,600 |
| `max-refs` | 4,096 | 1–16,384 |
| `max-refs-report`, `max-refs-person-edit`, `max-refs-org-unit-edit` | unset | 1–`max-refs` |
| `ref-ttl` (seconds) | 1,800 | 1–86,400 |
| `max-service-message-bytes` | 4,096 | 1–65,536 |

Zero disables the corresponding rate limit or snapshot storage, not the one-active-call restriction. Explicit `OpenSession` and `OpenSessionWithInLocale` calls do not use the internal-login counter. The total reference limit still applies without per-kind limits. The frame limit covers the complete UTF-8 response plus LF, including both representations of tool output.
