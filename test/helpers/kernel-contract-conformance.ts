// Compile-time conformance of the typed kernel modules to contracts/kernel.d.mts. Nothing here runs: `npm run typecheck` is the check, and a module that drifts from the
// contract (an export of another type, a changed signature, a missing member) fails there with the exact difference. A module joins this file when its typing slice removes
// it from typing-backlog.txt (slice K: shared, errors, limits, annotations; slice W: xml, soap, types, schema, wsdl-types; slice E: operation, refs, session, pagination).
import type * as Contract from '../../contracts/kernel.d.mts';
import type * as Annotations from '../../src/kernel/annotations.ts';
import type * as Errors from '../../src/kernel/errors.ts';
import type * as Limits from '../../src/kernel/limits.ts';
import type * as Schema from '../../src/kernel/schema.ts';
import type * as Operation from '../../src/kernel/operation.ts';
import type * as Pagination from '../../src/kernel/pagination.ts';
import type * as Refs from '../../src/kernel/refs.ts';
import type * as Session from '../../src/kernel/session.ts';
import type * as Shared from '../../src/kernel/shared.ts';
import type * as Soap from '../../src/kernel/soap.ts';
import type * as Types from '../../src/kernel/types.ts';
import type { EncodeOptions } from '../../src/kernel/types-encode.ts';
import type { Sink } from '../../src/kernel/types-sink.ts';
import type * as WsdlTypes from '../../src/kernel/wsdl-types.ts';
import type * as Xml from '../../src/kernel/xml.ts';

/** `Implementation` must be assignable to `Declared`; the error of a violation names the member that differs. */
export type Conforms<Implementation extends Declared, Declared> = Implementation;
/** Exact type equality (not mere assignability). */
export type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false;
export type MustBeTrue<T extends true> = T;

export type SharedConforms = Conforms<typeof Shared, Pick<typeof Contract,
  'ABSENT' | 'isAbsent' | 'managedSlot' | 'isManagedSlot' | 'REF_LIMIT_FLAGS' | 'REF_LIMIT_NAMES' | 'overTotalRefLimit' | 'createFrameContext' | 'frameSlack'
  | 'isSignificantOutcome' | 'outcomeBeforeSend' | 'createKeyProof' | 'openKeyProof' | 'sealOmission' | 'openOmission'>>;

export type LimitsConforms = Conforms<typeof Limits, Pick<typeof Contract, 'BUDGET_SPECS' | 'resolveBudgets' | 'createAdmission'>>;

export type AnnotationsConforms = Conforms<typeof Annotations, Pick<typeof Contract, 'deriveAnnotations'>>;

// Slice W. The contract was widened where the code is wider than the old text: `typeModelOf(value: unknown)`, `validateJson(..., omittableNullIssues?)` and `decl?: SimpleTypeDecl | undefined`
// in the model entries of the simple and any types (the built-in entries carry the key `decl` with the value `undefined`).
export type XmlConforms = Conforms<typeof Xml, Pick<typeof Contract, 'parseXml' | 'resolveQName'>>;
export type SoapConforms = Conforms<typeof Soap, Pick<typeof Contract, 'encodeSoap' | 'decodeSoap'>>;
export type TypesConforms = Conforms<typeof Types, Pick<typeof Contract, 'encodeFields' | 'decodeRecord' | 'typeModelOf'>>;
export type SchemaConforms = Conforms<typeof Schema, Pick<typeof Contract, 'schemaFor' | 'assertSchema' | 'validateJson'>>;
export type WsdlTypesConforms = Conforms<typeof WsdlTypes, Pick<typeof Contract, 'WSDL_TYPES' | 'KEY_FIELD_RULES'>>;

// `CodecTable.bind` of the contract has overloads by the kind of the declaration: the bound copy holds only the fields of the declaration of its `kind` (a field of a subtype is dropped),
// so a call returns the canonical declaration of the kind, never an arbitrary subtype `T`. The compiler compares overloads loosely against a generic signature, so assignability proves
// nothing here: the probes below pin what a CALL through the PUBLIC type returns (restoring `bind<T extends XsdTypeDecl>(decl: T): T` in the contract makes the first probe fail).
export type CompileTypesConforms = Conforms<ReturnType<typeof Types.compileTypes>, Contract.CodecTable>;
export type CompileTypesReturnsThePublicTable = MustBeTrue<Equal<ReturnType<typeof Types.compileTypes>, Contract.CodecTable>>;
type Extends<A, B> = [A] extends [B] ? true : false;

/** A declaration with a field its `kind` does not know: the bound copy must not claim to carry it. */
type ExtendedSimple = Contract.SimpleTypeDecl & { readonly extra: 1 };
export function bindProbe(table: Contract.CodecTable, simple: ExtendedSimple, record: Contract.RecordType, array: Contract.ArrayTypeDecl, any: Contract.XsdTypeDecl) {
  return [table.bind(simple), table.bind(record), table.bind(array), table.bind(any)] as const;
}
export type BindReturnsCanonicalDeclaration = MustBeTrue<Equal<ReturnType<typeof bindProbe>,
  readonly [Contract.SimpleTypeDecl, Contract.RecordType, Contract.ArrayTypeDecl, Contract.XsdTypeDecl]>>;

/** Without `sink` the encoder returns the nodes (also with limits only or `null`); with `sink` it returns nothing; a value of the union type gets the union of the results. */
export function encodeProbe(encode: typeof Types.encodeFields, type: Contract.RecordType, fields: readonly Contract.ResolvedField[], sink: Sink, options: EncodeOptions) {
  return [encode(type, fields), encode(type, fields, null), encode(type, fields, { sink }), encode(type, fields, options)] as const;
}
export type EncodeFieldsReturnsByMode = MustBeTrue<Equal<ReturnType<typeof encodeProbe>,
  readonly [readonly Contract.WireNode[], readonly Contract.WireNode[], undefined, readonly Contract.WireNode[] | undefined]>>;

/** Built-in simple and any entries carry the key `decl` with the value `undefined`; `decl` must be readable as possibly undefined. */
export type BuiltInAnyEntryIsAllowed = MustBeTrue<Extends<{ readonly kind: 'any'; readonly name: Contract.QName; readonly decl: undefined }, Contract.TypeModelEntry>>;
export type TypeModelOfTakesAnyValue = MustBeTrue<Equal<Parameters<typeof Contract.typeModelOf>, [value: unknown]>>;
export type ValidateJsonTakesOmittableNullIssues = MustBeTrue<Equal<Parameters<typeof Contract.validateJson>[3], WeakSet<Contract.Issue> | undefined>>;

// Slice E.
export type OperationConforms = Conforms<typeof Operation, Pick<typeof Contract, 'defineOperation' | 'createExecutor'>>;
export type RefsConforms = Conforms<typeof Refs, Pick<typeof Contract, 'createRefStore'>>;
export type SessionConforms = Conforms<typeof Session, Pick<typeof Contract, 'createSessionEngine'>>;
export type PaginationConforms = Conforms<typeof Pagination, Pick<typeof Contract, 'createPager'>>;

export type KernelErrorConforms = Conforms<typeof Errors.KernelError, typeof Contract.KernelError>;
export type TransportFailureConforms = Conforms<typeof Errors.TransportFailure, typeof Contract.TransportFailure>;
export type ErrorsConforms = Conforms<typeof Errors, Pick<typeof Contract, 'LAUNCH_REFUSAL_CODES' | 'toToolFailure'>>;

// The constructors take a REQUIRED `init`: the optional `= {}` of the implementation signature (the legacy runtime default) must never be visible, so `new KernelError()` does not typecheck.
// `ConstructorParameters` reads the last overload, i.e. the public signature.
export type KernelErrorInitIsRequired = MustBeTrue<Equal<ConstructorParameters<typeof Errors.KernelError>, [init: Contract.KernelErrorInit]>>;
export type TransportFailureInitIsRequired = MustBeTrue<Equal<ConstructorParameters<typeof Errors.TransportFailure>, [init: Contract.KernelErrorInit & { readonly delivery: 'not_sent' | 'possibly_sent' }]>>;
export type LaunchRefusalInitIsRequired = MustBeTrue<Equal<ConstructorParameters<typeof Errors.LaunchRefusal>, [init: { readonly code: Contract.LaunchRefusalCode; readonly flag?: string; readonly hint?: Errors.LaunchRefusalHintUsed }]>>;

// FINDING (contract not changed): the code throws `LaunchRefusal` with the hint `path_shape` (config-file.ts, config-help.ts), but `LaunchRefusalHint` of the contract lacks it.
// The class is checked against the contract for every member but the hint; the hint is pinned by the DIFFERENCE of the types: what the code uses beyond the contract must be exactly `'path_shape'`
// (a union with a value the contract already holds would hide the change, so the types are not compared as one union). When the contract gains `'path_shape'` the difference becomes `never`, the line
// below fails, and `LaunchRefusalHintUsed` in src/kernel/errors.ts, the `hint` exclusion of `LaunchRefusalConforms` and this block are removed.
export type LaunchRefusalConforms = Conforms<Omit<Errors.LaunchRefusal, 'hint'>, Omit<Contract.LaunchRefusal, 'hint'>>;
export type LaunchRefusalConstructorConforms = Conforms<typeof Errors.LaunchRefusal, new (init: ConstructorParameters<typeof Contract.LaunchRefusal>[0]) => Errors.LaunchRefusal>;
export type RemoveLaunchRefusalHintUsedWhenContractHasPathShape = MustBeTrue<Equal<Exclude<Errors.LaunchRefusalHintUsed, Contract.LaunchRefusalHint>, 'path_shape'>>;
export type LaunchRefusalHintFieldUsesIt = MustBeTrue<Equal<Errors.LaunchRefusal['hint'], Errors.LaunchRefusalHintUsed | undefined>>;
