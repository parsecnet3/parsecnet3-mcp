# 0003 — Do not retry writes or commands automatically

[Русский](0003-no-automatic-retries.ru.md)

## Context

A request can reach the service even if its response is lost or cannot be interpreted. For a write or equipment command, repeat delivery could cause an additional effect.

## Decision

Distinguish `not_sent`, `rejected`, `unknown` and `executed_unreadable`. Never automatically retry a write or command. An unknown outcome is not a rejection. MCP does not issue an automatic read-back or rollback. The service's acceptance of an equipment command does not prove physical execution.

## Consequences

After an unknown outcome, the operator must assess the state independently before deciding what to do next. `not_sent` concerns the target request and does not imply that an internal sign-in never reached the service. An unconfirmed internal session close is reported separately.

## Status

Accepted and implemented for 1.0.0. The [verification record](../en/verification.md) distinguishes service acceptance from observed effects.
