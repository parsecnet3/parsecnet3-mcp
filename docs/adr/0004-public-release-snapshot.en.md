# 0004 — Publish a clean release snapshot

[Русский](0004-public-release-snapshot.ru.md)

## Context

Development and SDK verification use locally held materials that are not suitable for redistribution. Publishing the development history would make the release boundary harder to verify.

## Decision

Make 1.0.0 a clean snapshot in a single initial release commit, without importing earlier history. Keep development history, verification artifacts and local settings in the private archive. Do not distribute SDK files, original documentation, extracts, or logs. Record only interface facts needed for interoperability, such as operation names and argument or response shapes, without copying SDK materials.

## Consequences

The public history begins at 1.0.0. A reader can inspect the published contract and run public checks without access to internal history, lab data or SDK files. Historical evidence is summarized without exposing private artifacts.

## Status

Accepted as the release boundary for 1.0.0. This record specifies the snapshot policy; it is not evidence that the final commit has been published.
