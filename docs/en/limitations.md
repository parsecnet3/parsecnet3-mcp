# Limitations

[Contents](index.md) · [Русский](../ru/limitations.md)

## What release verification establishes

Adapters are implemented for the full SDK 2026.09 catalog. Of 156 names, across both SOAP forms, **147 were confirmed, 7 were conditional, and 2 were not called** (`GetAnyData`, `SendVerificationCommand`). See [verification](verification.md) for the classification and scope of the checks. The results are not a guarantee of other deployments, permissions, datasets, or physical effects.

![Verification summary for both SOAP versions: 147 confirmed, 7 conditional, 2 not called](../../assets/verification.svg)

- QR generation does not establish that the generated content is read by a physical scanner. Scanner verification was not performed.
- Positive license branches were not verified.
- HTTPS support is implemented and checked on local fixtures; HTTPS on the actual service was not verified. Windows is the primary verified environment; do not infer a full platform or MCP-host compatibility matrix.

## Operational limits

- The process exposes stdio, not a remotely hosted MCP HTTP endpoint. Tool selection and settings are fixed at launch.
- Tool discovery is paged under the response frame limit. A host that reads only the first page will miss tools.
- Result pagination is available only for tools that declare it. It reads a finite, expiring local snapshot, not an upstream page; it cannot salvage a SOAP response that already exceeded its request, response, or XML budget.
- References, snapshots, request concurrency, rates, input/output sizes and timeouts are bounded by [MCP configuration](configuration.md#budgets); ParsecNET and the host may impose their own limits.
- No automatic retry of writes, independent confirmation of physical effects, or rollback.
