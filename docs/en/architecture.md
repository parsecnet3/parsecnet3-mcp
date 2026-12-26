# Architecture

[Contents](index.md) · [Русский](../ru/architecture.md)

![MCP host, local selection and execution kernel, and the ParsecNET 3 integration service](../../assets/architecture.svg)

| Layer | Responsibility |
|---|---|
| [`src/server.mjs`](../../src/server.mjs) and [`bootstrap.mjs`](../../src/kernel/bootstrap.mjs) | Parse startup settings; serve help or preview, or validate the selection and start stdio |
| [`src/rpc.mjs`](../../src/rpc.mjs) | MCP lifecycle, tool listing and dispatch; one fixed set of exposed names |
| [`src/registry.mjs`](../../src/registry.mjs) and [`src/operations/`](../../src/operations/) | Bind WSDL names to declarative schemas, session and risk metadata, and operation contracts |
| [`src/kernel/`](../../src/kernel/) | Validate arguments, resolve references, enforce budgets, manage the session workflow, interpret receipts, and page results |
| SOAP transport | Send typed requests to the configured endpoint and decode bounded responses |

`matrix_status`, discovery, and pagination over a result already held in memory stay local. The runtime keeps references and snapshots in the process, not in a durable store. The SOAP endpoint is a startup setting, not a per-call input, and the server is not a generic XML proxy. Permission checks on the SOAP side remain with ParsecNET.

![Map of SDK operations and the local selection](../../assets/operations-map.svg)

See the [catalog](catalog.md) for the labels and [implementation matrix](implementation-matrix.md) for links to operation contracts.
