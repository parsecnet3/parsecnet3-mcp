# FAQ

[Contents](index.md) · [Русский](../ru/faq.md)

**Is this an official Parsec product?** No. It is an independent connector to the ParsecNET 3 integration service.

**Can I try it without an account or endpoint?** Yes. The [offline example](quickstart.md) enables the local `matrix_status` tool only. Successful discovery does not prove that the configured service can be reached.

**Does exposing a read tool grant read permission?** No. The service account needs the administrator-assigned rights; the MCP rule only controls exposure.

**Does a `data` label restrict what leaves the service?** No. It describes the operation. It does not filter records, fields or territories.

**Does the pin verify an upgrade or authorize a write?** No. It confirms the selected names, the catalog and label revision, and the optional event-prefix policy. Review code, schemas, endpoint, credentials and call effects separately.

**Can I enable a tool by asking the host in chat?** The running server uses the fixed selection. Change the private configuration, review the preview and restart.

**Is a successful receipt proof of a physical action?** No. It is a response from the service. Check the [verification scope](limitations.md) and [outcome](errors.md) before relying on it.
