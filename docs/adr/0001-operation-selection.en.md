# 0001 — Select operations by name and tags

[Русский](0001-operation-selection.ru.md)

## Context

The SDK exposes operations with different effects and data. A single access tier cannot describe every useful subset, and a list of exact names alone makes selecting related operations cumbersome.

## Decision

The instance user selects operations by name and by `domain`, `risk`, and `data` tags. Allow rules are combined, then matching deny rules remove operations. The default SDK selection is empty; discovery and calls use the same effective set. An allow rule without a `name` condition, including `all`, requires `expect-selection`. A supplied pin is always checked; a missing required pin or mismatch prevents startup. Review the offline preview before approving a new pin.

## Consequences

The pin covers the catalog, tag revision, selected names and, if configured, the event destination prefix list. It does not pin schemas, code or transport policy. Operation tags do not filter returned data. No update may silently accept a changed selection for the user.

## Status

Accepted and implemented for 1.0.0. The selection mechanism is separate from [ParsecNET authorization](0002-independent-authorization.en.md).
