# What was verified

[Русский](../ru/verification.md)

## Laboratory environment

The integration was exercised on a **ParsecNET 3.14.202.x** laboratory installation with test data and controllers, using integration SDK **2026.09** (**3.14.202.x**). The results describe that environment and do not establish compatibility with other versions or installations.

## Method and results

Checks went through MCP `tools/call`. For writes, the standard sequence on dedicated test objects was: **read → change → read → restore → read**.

| SOAP version | Confirmed in tested scenarios | Conditional | Not called | Catalog total |
|---|---:|---:|---:|---:|
| 1.1 | 147 | 7 | 2 | 156 |
| 1.2 | 147 | 7 | 2 | 156 |

**Confirmed** means the tested scenario met its expected result. **Conditional** means a call was made, but verification was limited as described below. **Not called** means the operation was not exercised on either SOAP version.

The seven conditional results on each version were:

- `GenerateParsecQRCode` and `GenerateAdvancedParsecQRCode`: both returned a response; a reader did not verify the QR contents.
- `LicenseGetComponent`, `LicenseGetComponentInfo`, `LicenseRegisterServer`, and `LicenseRegisterFeatureObject`: only the negative branch was exercised. The positive branches were not verified.
- `SendHardwareCommand`: a successful service receipt was obtained; physical execution was not confirmed independently by software. Command variants other than the open commands, including `8`, `16`, `32` and `64`, were not run; the behavior of those variants is unverified.

The two operations **not called** on either version were:

- `GetAnyData`: its purpose and data format are not documented in the SDK.
- `SendVerificationCommand`: the command requires a controller configured for software-based access verification; that scenario was outside the checks.

## Limits

- Certificate validation and per-instance CA trust were checked with local mocks only.
- The checks did not independently verify every returned value or the behavior of credential-reflection protections on live traffic, nor did they audit MCP-host or service logs.
- Successful write scenarios do not establish that all side effects were undone. A service acknowledgement does not prove physical execution. Confirmation applies to the scenario tested, not all arguments, branches, permissions, side effects, or controller states.

## Offline checks

Offline checks use local mocks and synthetic data and do not require a ParsecNET installation.

Last full run: **3096** offline tests of the main contour, **241** acceptance tests on loopback, and **17** documentation checks, all passing. The second contour, a comparison with the SDK files you hold a licence for, adds **10** tests and is run separately; the check for copied excerpts, run separately against your own local notes, adds another **13** tests (one of them skips itself when the launcher runs the suite, because it starts the launcher; see [Development](development.md)).

See the [contribution guide](../../CONTRIBUTING.md) for the public commands and the [verification decision](../adr/0006-verification-tracks.en.md) for the distinction between public mock-based checks and local SDK comparison.
