# 0006 — Separate public checks from local SDK verification

[Русский](0006-verification-tracks.ru.md)

## Context

The public snapshot omits the vendor's WSDL, SDK and documentation. Synthetic tests can verify MCP behavior but cannot by themselves show that the catalog matches a particular vendor SDK release.

## Decision

Keep two tracks. The public track checks the server, published interface facts, and documentation using synthetic data and local mocks, including loopback SOAP/TLS. It requires no SDK or ParsecNET installation. The local track compares interface facts with trusted files from the corresponding local SDK release, including operation names, types and applicable source checksums. Investigate discrepancies before changing any checksum. Do not upload SDK materials or run that track in public CI.

## Consequences

A passing public run neither verifies the original SDK bytes nor proves behavior at a deployed system. The local SDK comparison is also not a live service test. The scope of separate laboratory work is recorded in [verification](../en/verification.md).

## Status

Accepted as the verification split for 1.0.0. Neither track substitutes for the other.
