# Security

[Contents](index.md) · [Русский](../ru/security.md) · [Report a vulnerability](../../SECURITY.md)

> [!WARNING]
> A local tool can act on a physical access-control system. A pin is not approval for individual calls. Keep state-changing tools disabled unless they are needed; require separate human approval and a recovery plan for consequential changes.

**Two independent decisions.** The MCP configuration controls which names the process publishes and accepts. The ParsecNET administrator controls the account’s rights and visibility; adding a tool does not add privileges. Labels are for selection, not for filtering returned fields, people, or territories. Use exact names and a least-privilege account.

**Transport.** Use HTTPS and a trusted CA. Explicit HTTP options permit unencrypted traffic with no server authentication. The server does not connect on startup, preview, or listing; successful local checks are not proof of connectivity or rights.

**Credentials and data.** Put credentials only in a private local settings file, not in command lines, chat, logs, or the repository. Restrict its file access and run only a trusted host under the intended account. Diagnostics and preview do not print settings values such as credentials, endpoint, or CA path. The default reflection check (`exact`) checks whole values; `substring` also checks occurrences inside values; `off` disables the general credential-pair check. Session-key checks still apply, and session openers have a separate unconditional check for credentials. These checks do not make returned data safe to share. Host logs and conversation history can retain arguments and output; `componentKey` on license tools is an ordinary argument, not covered by a dedicated reflection check.

**Results and physical effects.** A positive service receipt is not evidence that a controller or door carried out an action. MCP does not retry, independently verify, or roll back writes. Check [outcomes and session closure](errors.md) before considering any follow-up.

**Event delivery.** A selected `EventsSubscribe` can instruct ParsecNET to send event data, including information about people, to a destination. Review [the destination policy](operation-selection.md#event-destination-policy); it checks literal prefixes, not recipient ownership.
