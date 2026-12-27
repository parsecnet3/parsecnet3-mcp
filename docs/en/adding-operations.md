# Adding or changing an operation

[Contents](index.md) · [Русский](../ru/adding-operations.md)

All names in the bundled 2026.09 catalog already have adapters. Use this workflow for adapter changes or when extending the SDK contract in a future release.

1. **Check the contract.** Use the [operation reference](implementation-matrix.md) and check the WSDL for element order, types, cardinality, and `nillable`. Keep WSDL facts, documented product behavior, and unverified assumptions separate.
2. **Update the declaration.** Put operation metadata in `src/operations/<WSDLName>.ts`; use helpers from [`declare.ts`](../../src/operations/declare.ts). Write the data as `Object.freeze({ … } satisfies Declaration)` and import the type in the one import of `./declare.ts` (`import { type Declaration, … }`): `npm run typecheck` then refuses a missing or extra key, a session class that does not fit its references and internal steps, `emptyReceipt` without a void response, and `changesData` with the effect `read`. Register a new declaration in [`index.ts`](../../src/operations/index.ts) (sorted import and entry). Keep XML, transport, endpoint, and reference resolution in the shared code, not in operation declarations.
3. **Check labels and lifecycle.** Metadata must match the pinned catalog revision. Model the correct session class, reference lifecycle, result policy and paging. The revision hash and the instance pin are different: selection changes can affect the latter even with unchanged labels.
4. **Test both SOAP forms with synthetic inputs.** Check wire shape, valid/invalid arguments, receipts, output safety, and no retry of a write. Test the applicable session path, reference errors, and, for pageable results, frame boundaries and continuation without another POST.
5. **Update both language references and generated maps.** Follow the existing generation workflow in [`scripts/`](../../scripts/) and the [development checks](development.md). Explain any change in the names a broad rule would select and what the tests do not establish.
