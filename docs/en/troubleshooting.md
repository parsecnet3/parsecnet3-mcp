# Troubleshooting

[Contents](index.md) · [Русский](../ru/troubleshooting.md)

| Symptom | What to check |
|---|---|
| Startup exits before the handshake | Read stderr for the [reason code](errors.md). Use the pinned Node version, an ordinary UTF-8 settings file and an absolute path in the host. Check for inherited `PN3_MCP_*` variables. |
| Host reports invalid protocol output | Launch Node directly without `--preview`; stdout must contain only protocol messages. Keep logging on stderr. |
| Preview passes but the process refuses to serve | Preview does not enforce the pin, startup endpoint/credential requirements, or list frame preflight. |
| No tools, or only `matrix_status` | Empty SDK selection is the default. Review `selected` with the same configuration the host passes, and restart after changes. |
| Expected tools are missing from the list | Follow every `nextCursor`. Check deny rules and preview rows. |
| `pin_mismatch` after an upgrade | Compare the name delta, the revision and the event prefix policy. Review schemas separately; only then set the new pin. |
| HTTPS connection fails | Check the endpoint, certificate chain, hostname, and CA file. Keep certificate verification enabled. |
| `internal_session_denied`, `ref_invalid`, `ref_expired` | Check the operation’s session class, explicit reference, and whether S1 internal login is allowed. A stale reference is not replaced by a login. |
| `cursor_expired`, `cursor_invalid` | Check cursor type, tool, process and snapshot lifetime. Starting again without a result cursor is a fresh call, not a local resume. |
| `busy`, `rate_limited`, `login_rate_limited` | Avoid overlapping calls and review [the budgets](configuration.md#budgets); do not automatically repeat writes. |
| `frame_limit` or a SOAP/XML size error | Identify which limit failed. Narrow the request where the operation allows it, or review the relevant budget. Raising the frame limit alone cannot fix an upstream response or XML limit. |

For help, reproduce with the offline example when possible. Share the operating system, Node version, exit or error code, and sanitized reproduction steps. Remove addresses, credentials, references, and real argument or result values.
