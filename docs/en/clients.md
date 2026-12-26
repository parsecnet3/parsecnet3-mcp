# Connecting an MCP host

[Contents](index.md) · [Русский](../ru/clients.md)

Use a host that can launch a **local stdio** MCP server. The configuration location, enclosing keys, and reload procedure vary by host; check its documentation. The shape below describes the child process, not a complete host configuration. Replace the illustrative paths:

```json
{
  "command": "C:\\path\\to\\node.exe",
  "args": [
    "C:\\path\\to\\parsecnet3-mcp\\src\\server.mjs",
    "--config=C:\\path\\to\\settings.json"
  ]
}
```

On other systems, use the corresponding absolute paths, for example `/path/to/node` and `/path/to/parsecnet3-mcp/src/server.mjs`. Each argument is one array item, even if a path contains spaces; do not add shell quoting inside an item. Point the host at the program, not at a wrapper that writes banners or logs to stdout. Do not pass `--preview` to the host or put credentials in the command or arguments.

1. Start with `examples/offline.json` and confirm `matrix_status` appears.
2. Verify the host follows `tools/list` cursors before relying on its displayed tool list.
3. If you change settings, restart the child process through the host. A new process does not recognize old cursors or references.
4. If the process fails, inspect stderr and the [exit code](errors.md). Do not share unredacted host logs or conversation history.

The supplied service address is the SOAP endpoint, not an MCP URL. See [protocol](protocol.md) for wire details and [security](security.md) before publishing tools that can change state.
