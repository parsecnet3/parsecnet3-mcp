// Compile-time conformance of the typed kernel modules to contracts/kernel.d.mts. Nothing here runs: `npm run typecheck` is the check, and a module that drifts from the
// contract (an export of another type, a changed signature, a missing member) fails there with the exact difference. A module joins this file when its typing slice removes
// it from typing-backlog.txt (slice K: shared, errors, limits, annotations; slice E: operation, refs, session, pagination).
import type * as Contract from '../../contracts/kernel.d.mts';
import type * as Annotations from '../../src/kernel/annotations.ts';
import type * as Errors from '../../src/kernel/errors.ts';
import type * as Limits from '../../src/kernel/limits.ts';
import type * as Operation from '../../src/kernel/operation.ts';
import type * as Pagination from '../../src/kernel/pagination.ts';
import type * as Refs from '../../src/kernel/refs.ts';
import type * as Session from '../../src/kernel/session.ts';
import type * as Shared from '../../src/kernel/shared.ts';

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
