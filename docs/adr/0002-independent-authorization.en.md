# 0002 — Keep MCP selection and ParsecNET authorization independent

[Русский](0002-independent-authorization.ru.md)

## Context

Tool selection determines what a local MCP instance exposes. It cannot grant an operator access to records, areas or functions in ParsecNET.

## Decision

The instance user chooses operations, the endpoint and any required credentials. The ParsecNET administrator assigns the operator account's permissions and visibility independently. The MCP developer implements configuration and explains risks, but does not choose operations or assign ParsecNET permissions for the user.

## Consequences

An unselected operation is blocked by MCP before dispatch; a selected operation can still be denied by ParsecNET. Listing a tool, opening a session or matching a tag does not prove that the configured operator can complete the operation or access particular data. MCP does not filter fields or records by tag.

## Status

Accepted and implemented as separate enforcement boundaries for 1.0.0.
