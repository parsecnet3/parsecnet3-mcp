// Compile-time conformance of the typed kernel modules to contracts/kernel.d.mts. Nothing here runs: `npm run typecheck` is the check, and a module that drifts from the
// contract (an export of another type, a changed signature, a missing member) fails there with the exact difference. A module joins this file when its typing slice removes
// it from typing-backlog.txt (slice K: shared, errors, limits, annotations).
import type * as Contract from '../../contracts/kernel.d.mts';
import type * as Annotations from '../../src/kernel/annotations.ts';
import type * as Errors from '../../src/kernel/errors.ts';
import type * as Limits from '../../src/kernel/limits.ts';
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

export type KernelErrorConforms = Conforms<typeof Errors.KernelError, typeof Contract.KernelError>;
export type TransportFailureConforms = Conforms<typeof Errors.TransportFailure, typeof Contract.TransportFailure>;
export type ErrorsConforms = Conforms<typeof Errors, Pick<typeof Contract, 'LAUNCH_REFUSAL_CODES' | 'toToolFailure'>>;

// FINDING (contract not changed): the code throws `LaunchRefusal` with the hint `path_shape` (config-file.ts, config-help.ts), but `LaunchRefusalHint` of the contract lacks it.
// The class is checked against the contract for every member but the hint, and the hint is pinned exactly; when the contract is corrected, the last line fails and is removed.
export type LaunchRefusalConforms = Conforms<Omit<Errors.LaunchRefusal, 'hint'>, Omit<Contract.LaunchRefusal, 'hint'>>;
export type LaunchRefusalConstructorConforms = Conforms<typeof Errors.LaunchRefusal, new (init: ConstructorParameters<typeof Contract.LaunchRefusal>[0]) => Errors.LaunchRefusal>;
export type LaunchRefusalHintDiffers = MustBeTrue<Equal<Errors.LaunchRefusal['hint'], Contract.LaunchRefusalHint | 'path_shape' | undefined>>;
