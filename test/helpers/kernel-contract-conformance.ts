// Compile-time conformance of the typed kernel modules to contracts/kernel.d.mts. Nothing here runs: `npm run typecheck` is the check, and a module that drifts from the
// contract (an export of another type, a changed signature, a missing member) fails there with the exact difference. A module joins this file when its typing slice removes
// it from typing-backlog.txt (slice K: shared, errors, limits, annotations; slice W: xml, soap, types, schema, wsdl-types; slice E: operation, refs, session, pagination; slice R: registry, revision, config, config-file, transport, rpc-tools, bootstrap).
import type * as Contract from '../../contracts/kernel.d.mts';
import type * as Annotations from '../../src/kernel/annotations.ts';
import type * as Bind from '../../src/operations/bind.ts';
import type * as Declare from '../../src/operations/declare.ts';
import type * as OperationsIndex from '../../src/operations/index.ts';
import type * as Bootstrap from '../../src/kernel/bootstrap.ts';
import type * as Config from '../../src/kernel/config.ts';
import type * as ConfigFile from '../../src/kernel/config-file.ts';
import type * as Errors from '../../src/kernel/errors.ts';
import type * as RevisionModule from '../../src/kernel/revision.ts';
import type * as RegistryModule from '../../src/registry.ts';
import type * as RpcTools from '../../src/kernel/rpc-tools.ts';
import type * as TransportModule from '../../src/kernel/transport.ts';
import type * as ConfigFlags from '../../src/kernel/config-flags.ts';
import type { LIMIT_PROBE } from '../../src/kernel/rpc-tools-frame.ts';
import type { LocalTool, ServerDeps, createServer } from '../../src/rpc.ts';
import type { serveStdio } from '../../src/transport.ts';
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
export type LaunchRefusalInitIsRequired = MustBeTrue<Equal<ConstructorParameters<typeof Errors.LaunchRefusal>, [init: { readonly code: Contract.LaunchRefusalCode; readonly flag?: string; readonly hint?: Contract.LaunchRefusalHint }]>>;

// The contract names every `hint` token the code throws, `'path_shape'` (config-file.ts, config-help.ts) included.
export type LaunchRefusalConforms = Conforms<Errors.LaunchRefusal, Contract.LaunchRefusal>;
export type LaunchRefusalConstructorConforms = Conforms<typeof Errors.LaunchRefusal, new (init: ConstructorParameters<typeof Contract.LaunchRefusal>[0]) => Errors.LaunchRefusal>;
export type LaunchRefusalHintFieldIsTheContractHint = MustBeTrue<Equal<Errors.LaunchRefusal['hint'], Contract.LaunchRefusalHint | undefined>>;
export type LaunchRefusalHintIsClosed = MustBeTrue<Equal<Contract.LaunchRefusalHint, 'internal_session_allow' | 'value_shape' | 'path_shape'>>;

// Slice R: registry, revision, configuration, transport, RPC tools and bootstrap. The line `Equal<…>` probes pin what a CALL through the PUBLIC type sees (a wider or narrower parameter, a lost optional flag).
export type RegistryModuleConforms = Conforms<typeof RegistryModule, Pick<typeof Contract, 'REGISTRY' | 'l0Accepted'>>;
export type RevisionConforms = Conforms<typeof RevisionModule, Pick<typeof Contract, 'REVISION' | 'RISK_DELTAS'>>;
export type ConfigConforms = Conforms<typeof Config, Pick<typeof Contract, 'parseLaunch' | 'compilePolicy'>>;
export type ConfigFileConforms = Conforms<typeof ConfigFile, Pick<typeof Contract, 'readConfigFile' | 'readCaFile'>>;
export type TransportModuleConforms = Conforms<typeof TransportModule, Pick<typeof Contract, 'createTransport'>>;
export type RpcToolsConforms = Conforms<typeof RpcTools, Pick<typeof Contract, 'toRpcTool'>>;
export type BootstrapConforms = Conforms<typeof Bootstrap, Pick<typeof Contract, 'bootstrap' | 'reportLaunchFailure'>>;

/** The registry stays a frozen readonly list; the revision rows carry the closed risk class. */
export type RegistryIsTheContractRegistry = MustBeTrue<Equal<typeof RegistryModule.REGISTRY, Contract.Registry>>;
export type RevisionIsTheContractRevision = MustBeTrue<Equal<typeof RevisionModule.REVISION, Contract.Revision>>;
/** `l0Accepted` reads only the name and the presence of `operation`: a registry (and a name-only list) is accepted, an entry without a name is not. */
type L0Argument = NonNullable<Parameters<typeof RegistryModule.l0Accepted>[0]>;
export type L0AcceptsRegistry = MustBeTrue<Extends<Contract.Registry, L0Argument>>;
export type L0AcceptsNameOnlyEntries = MustBeTrue<Extends<readonly { readonly name: string }[], L0Argument>>;
export type L0RejectsEntryWithoutName = MustBeTrue<Equal<Extends<readonly { readonly operation: object }[], L0Argument>, false>>;
export type L0RejectsNonObjectOperation = MustBeTrue<Equal<Extends<readonly { readonly name: string; readonly operation: 1 }[], L0Argument>, false>>;

/** `parseLaunch`: argv is a readonly list of strings, the reader of the CA file is optional; a plain `string[]` of argv is accepted, a single string is not. */
type ParseLaunchParameters = Parameters<typeof Config.parseLaunch>;
export type ParseLaunchOptionalReader = MustBeTrue<Equal<ParseLaunchParameters, Parameters<typeof Contract.parseLaunch>>>;
export type ParseLaunchAcceptsMutableArgv = MustBeTrue<Extends<string[], ParseLaunchParameters[0]>>;
export type ParseLaunchRejectsStringArgv = MustBeTrue<Equal<Extends<string, ParseLaunchParameters[0]>, false>>;
export type ParseLaunchResolvesToLaunchResult = MustBeTrue<Equal<Awaited<ReturnType<typeof Config.parseLaunch>>, Contract.LaunchResult>>;
export type CompilePolicyRevisionIsOptional = MustBeTrue<Equal<Parameters<typeof Config.compilePolicy>, Parameters<typeof Contract.compilePolicy>>>;
export type CompilePolicyReturnsTheSelection = MustBeTrue<Equal<ReturnType<typeof Config.compilePolicy>, Contract.FrozenSelection>>;

/** The test doubles of the transport are all optional (the production call passes none); a made-up double is not a member. */
export type CreateTransportDoublesAreOptional = MustBeTrue<Equal<Parameters<typeof TransportModule.createTransport>, Parameters<typeof Contract.createTransport>>>;
export type CreateTransportReturnsPost = MustBeTrue<Equal<ReturnType<typeof TransportModule.createTransport>, Contract.Post>>;
export type TransportDoublesRejectUnknownDouble = MustBeTrue<Equal<keyof Contract.TransportDoubles, 'now' | 'httpRequest' | 'httpsRequest'>>;

/** `bootstrap`: the third parameter exists only for in-process tests, is optional and holds only `preflightToolList`; `reportLaunchFailure` answers with a closed pair of exit codes. */
export type BootstrapTestOptionsAreOptional = MustBeTrue<Equal<Parameters<typeof Bootstrap.bootstrap>, Parameters<typeof Contract.bootstrap>>>;
export type BootstrapTestOptionsHoldOnlyThePreflightSwitch = MustBeTrue<Equal<keyof Contract.BootstrapTestOptions, 'preflightToolList'>>;
export type BootstrapRejectsForeignOption = MustBeTrue<Equal<Extends<{ readonly preflightToolList: 1 }, Contract.BootstrapTestOptions>, false>>;
export type BootstrapResolvesToAnExitCode = MustBeTrue<Equal<Awaited<ReturnType<typeof Bootstrap.bootstrap>>, Contract.ExitCode>>;
export type ReportLaunchFailureCodes = MustBeTrue<Equal<ReturnType<typeof Bootstrap.reportLaunchFailure>, 1 | 2>>;

/** `serveStdio` (src/transport.ts, outside the kernel contract): the input needs only the stream surface of the host (`unref` is optional), the output is a writable stream. */
type StdioParams = Parameters<typeof serveStdio>[0];
export type ServeStdioTakesTheHostStreams = MustBeTrue<Extends<Pick<Contract.BootstrapHost, 'input' | 'output'>, Pick<StdioParams, 'input' | 'output'>>>;
export type ServeStdioHandlerTakesBytes = MustBeTrue<Equal<StdioParams['handleLine'], (line: Buffer) => Promise<string | null>>>;
export type ServeStdioResolvesToAnOutcome = MustBeTrue<Equal<Awaited<ReturnType<typeof serveStdio>>, { readonly ok: true } | { readonly ok: false; readonly reason: 'output_error' | 'output_closed' | 'input_error' | 'input_closed' }>>;

/** `createServer` (src/rpc.ts, outside the kernel contract) serves the kernel `RpcTool` and the local tool with a `handler`; an object with neither `invoke` nor `handler` is no tool. */
type ServedTool = ServerDeps['registry'][number];
export type ServerServesRpcTool = MustBeTrue<Extends<Contract.RpcTool, ServedTool>>;
export type ServerServesLocalTool = MustBeTrue<Extends<LocalTool, ServedTool>>;
export type ServerRejectsToolWithoutEntryPoint = MustBeTrue<Equal<Extends<{ readonly name: string; readonly description: string; readonly inputSchema: object }, ServedTool>, false>>;
export type ServerLoggerAndProfileAreOptional = MustBeTrue<Equal<Extends<Omit<ServerDeps, 'logger' | 'profile'>, Parameters<typeof createServer>[0]>, true>>;
export type ServerHandlesBytes = MustBeTrue<Equal<ReturnType<typeof createServer>['handleLine'], (buf: Buffer) => Promise<string | null>>>;

/** The frame-limit marker is a type of its own: not a `ToolResult` (its `content` is empty, a result holds exactly one item), accepted by `measure` only; `fits` and `fitsWorstCase` take results alone. */
export type LimitProbeIsTheMarkerType = MustBeTrue<Equal<typeof LIMIT_PROBE, Contract.FrameLimitProbe>>;
export type MarkerIsNotAToolResult = MustBeTrue<Equal<Extends<Contract.FrameLimitProbe, Contract.ToolResult>, false>>;
/** The content of the marker is exactly the empty tuple: a list type (eadonly never[]) would let a measurer with an inferred parameter read content[0].text unnoticed. */
export type MarkerContentIsTheEmptyTuple = MustBeTrue<Equal<Contract.FrameLimitProbe['content'], readonly []>>;
export type MarkerContentHasLengthZero = MustBeTrue<Equal<Contract.FrameLimitProbe['content']['length'], 0>>;
export type ListContentIsNotTheMarker = MustBeTrue<Equal<Extends<{ readonly content: readonly never[]; readonly structuredContent: object }, Contract.FrameLimitProbe>, false>>;
export type MeasureTakesResultOrMarker = MustBeTrue<Equal<Parameters<Contract.FrameContext['measure']>[0], Contract.ToolResult | Contract.FrameLimitProbe>>;
export type FitsTakesResultsOnly = MustBeTrue<Equal<Parameters<Contract.FrameContext['fits']>[0], Contract.ToolResult>>;
export type FitsWorstCaseTakesResultsOnly = MustBeTrue<Equal<Parameters<Contract.FrameContext['fitsWorstCase']>[0], Contract.ToolResult>>;
/** A measurer written for results only (it reads `content[0]`) is no longer a `FrameContext` measurer: the marker must be handled. */
export type ResultOnlyMeasurerIsRefused = MustBeTrue<Equal<Extends<(result: Contract.ToolResult) => { readonly actual: number; readonly max: number }, Contract.FrameContext['measure']>, false>>;

/** `canonicalEventUrls` promises no first element: an empty input gives an empty list, so the result is a plain readonly list, not a non-empty tuple. */
export type EventUrlsAreAPlainList = MustBeTrue<Equal<ReturnType<typeof ConfigFlags.canonicalEventUrls>, readonly string[]>>;
export type EventUrlsMayBeEmpty = MustBeTrue<Extends<readonly [], ReturnType<typeof ConfigFlags.canonicalEventUrls>>>;
export type EventUrlsAreNotANonEmptyTuple = MustBeTrue<Equal<Extends<ReturnType<typeof ConfigFlags.canonicalEventUrls>, readonly [string, ...string[]]>, false>>;

/** Measurers with an INFERRED parameter that tell the marker apart compile: by the length of `content` (narrows the union of tuples) and by the identity of the constant. The unguarded read
 *  `r.content[0].text` is refused by the compiler; that is proved by a run of the compiler in test/kernel-frame-limit-probe.test.ts. */
export const measureByLength: Contract.FrameContext['measure'] = (r) => ({ actual: r.content.length === 0 ? 0 : r.content[0].text.length, max: 1 });

// Slice O0: the operation declarations (declare, bind, index). The contract gained `OperationDeclaration` (an `OperationSpec` without `wsdl` and `codecs`) and the exports of bind.ts and index.ts
// (`WSDL_CODECS`, `bindOperation`, `DECLARATIONS`). The strict form that a declaration module is written against (`Declaration` of declare.ts) is narrower than the contract by class of session, effect and
// result policy; it must stay assignable to the contract, and the helpers must return what the contract holds. What the compiler refuses is proved by test/operations-declaration-types.test.ts.
export type BindConforms = Conforms<typeof Bind, Pick<typeof Contract, 'WSDL_CODECS' | 'bindOperation'>>;
export type StrictDeclarationIsContractDeclaration = Conforms<Declare.Declaration, Contract.OperationDeclaration>;
export type BindOperationTakesTheContractDeclaration = MustBeTrue<Equal<Parameters<typeof Bind.bindOperation>, [declaration: Contract.OperationDeclaration, wsdl: Contract.WsdlSpec]>>;
export type BindOperationReturnsTheOperation = MustBeTrue<Equal<ReturnType<typeof Bind.bindOperation>, Readonly<Contract.Operation>>>;

// `index.ts` is not annotated (it may import nothing but the modules of the operations): its type is inferred from them. Until the declarations with `check` or `warnings` are typed (the callbacks of the
// untyped ones have narrower parameter types than the contract), these two keys are compared apart; this transition is removed with the last typed declaration (test/operations-declaration-types.test.ts).
type OmitEach<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
export type IndexConforms = Conforms<{ readonly DECLARATIONS: readonly OmitEach<(typeof OperationsIndex.DECLARATIONS)[number], 'check' | 'warnings'>[] }, { readonly DECLARATIONS: readonly OmitEach<Contract.OperationDeclaration, 'check' | 'warnings'>[] }>;

// The helpers return the declarations of the contract, not wider or other types: a field and a record are what the codecs take, a name is a `QName`.
export type QReturnsQName = MustBeTrue<Equal<ReturnType<typeof Declare.q>, Contract.QName>>;
export type FieldReturnsFieldDecl = MustBeTrue<Equal<ReturnType<typeof Declare.field>, Contract.FieldDecl>>;
export type FieldTakesAQNameAndOptions = MustBeTrue<Equal<Parameters<typeof Declare.field>, [name: string, type: Contract.QName, options?: Declare.FieldOptions | undefined]>>;
export type RecordReturnsRecordType = MustBeTrue<Equal<ReturnType<typeof Declare.record>, Contract.RecordType>>;
export type WireReturnsTheWrappers = MustBeTrue<Equal<ReturnType<typeof Declare.wire>, Declare.Wire>>;
export type WireConforms = Conforms<Declare.Wire, Pick<Contract.OperationDeclaration, 'request' | 'response' | 'projection'>>;
export type ConsumeEditIsTheConsumeLifecycle = MustBeTrue<Equal<ReturnType<typeof Declare.consumeEdit>, Extract<Contract.Lifecycle, { readonly action: 'consume' }>>>;
export type SessionOpenReturnsItsProfile = MustBeTrue<Equal<ReturnType<typeof Declare.sessionOpen>, Declare.SessionOpen>>;
export type SessionOpenConforms = Conforms<Declare.SessionOpen, Omit<Contract.OperationDeclaration, 'name' | 'titleStem' | 'description' | 'domain' | 'data'>>;
export type SessionOpenWithLabelsIsStrict = Conforms<Declare.SessionOpen & Pick<Declare.Declaration, 'name' | 'titleStem' | 'description' | 'domain' | 'data'>, Declare.Declaration>;

/** The labels that a profile constant carries: risk, class, effect and whether it changes data (a profile that lacks one of them leaves it to the operation). */
type Labels<Profile> = Pick<Profile, Extract<keyof Profile, 'risk' | 'sessionClass' | 'effect' | 'changesData'>>;
export type S1ReadLabels = MustBeTrue<Equal<Labels<typeof Declare.S1_READ>, { readonly risk: 'read'; readonly sessionClass: 'S1'; readonly effect: 'read'; readonly changesData: false }>>;
export type S1WriteLabels = MustBeTrue<Equal<Labels<typeof Declare.S1_WRITE>, { readonly risk: 'write'; readonly sessionClass: 'S1'; readonly effect: 'write'; readonly changesData: true }>>;
export type S1DestructiveLabels = MustBeTrue<Equal<Labels<typeof Declare.S1_DESTRUCTIVE>, { readonly risk: 'destructive'; readonly sessionClass: 'S1'; readonly effect: 'destructive'; readonly changesData: true }>>;
export type S1SecurityLabels = MustBeTrue<Equal<Labels<typeof Declare.S1_SECURITY>, { readonly risk: 'security'; readonly sessionClass: 'S1'; readonly effect: 'security_write'; readonly changesData: true }>>;
export type S1CredentialLabels = MustBeTrue<Equal<Labels<typeof Declare.S1_CREDENTIAL>, { readonly risk: 'security'; readonly sessionClass: 'S1'; readonly effect: 'credential_issue'; readonly changesData: null }>>;
export type S1HardwareLabels = MustBeTrue<Equal<Labels<typeof Declare.S1_HARDWARE>, { readonly risk: 'hardware'; readonly sessionClass: 'S1'; readonly effect: 'hardware'; readonly changesData: true }>>;
export type S0ReadLabels = MustBeTrue<Equal<Labels<typeof Declare.S0_READ>, { readonly risk: 'read'; readonly sessionClass: 'S0'; readonly effect: 'read'; readonly changesData: false }>>;
export type S2SessionLabels = MustBeTrue<Equal<Labels<typeof Declare.S2_SESSION>, { readonly risk: 'session'; readonly sessionClass: 'S2'; readonly changesData: false }>>;
export type S2ReadLabels = MustBeTrue<Equal<Labels<typeof Declare.S2_READ>, { readonly risk: 'read'; readonly sessionClass: 'S2'; readonly effect: 'read'; readonly changesData: false }>>;
export type S2SecurityLabels = MustBeTrue<Equal<Labels<typeof Declare.S2_SECURITY>, { readonly risk: 'security'; readonly sessionClass: 'S2'; readonly effect: 'security_write'; readonly changesData: true }>>;
export type S2DestructiveLabels = MustBeTrue<Equal<Labels<typeof Declare.S2_DESTRUCTIVE>, { readonly risk: 'destructive'; readonly sessionClass: 'S2'; readonly effect: 'destructive'; readonly changesData: true }>>;
export type S2OpenEditLabels = MustBeTrue<Equal<Labels<typeof Declare.S2_OPEN_EDIT>, { readonly risk: 'write'; readonly sessionClass: 'S2'; readonly effect: 'resource_open'; readonly changesData: false }>>;
export type S2OpenReportLabels = MustBeTrue<Equal<Labels<typeof Declare.S2_OPEN_REPORT>, { readonly risk: 'read'; readonly sessionClass: 'S2'; readonly effect: 'resource_open'; readonly changesData: false }>>;
export type S3WriteLabels = MustBeTrue<Equal<Labels<typeof Declare.S3_WRITE>, { readonly risk: 'write'; readonly sessionClass: 'S3'; readonly effect: 'write'; readonly changesData: true }>>;
export type S3SecurityLabels = MustBeTrue<Equal<Labels<typeof Declare.S3_SECURITY>, { readonly risk: 'security'; readonly sessionClass: 'S3'; readonly effect: 'security_write'; readonly changesData: true }>>;
export type S3CloseLabels = MustBeTrue<Equal<Labels<typeof Declare.S3_CLOSE>, { readonly risk: 'write'; readonly sessionClass: 'S3'; readonly effect: 'resource_close'; readonly changesData: false }>>;

// The class of a profile fixes its references and internal steps; the profiles of S3 take the key of the operation (`PERSON_EDIT_REF`, `ORG_UNIT_EDIT_REF`) and bring no references of their own.
type ClassOf<Class extends Declare.ClassProfile['sessionClass']> = Extract<Declare.ClassProfile, { readonly sessionClass: Class }>;
export type S0ProfilesFitTheirClass = Conforms<typeof Declare.S0_READ, ClassOf<'S0'>>;
export type S1ProfilesFitTheirClass = Conforms<typeof Declare.S1_READ | typeof Declare.S1_WRITE | typeof Declare.S1_DESTRUCTIVE | typeof Declare.S1_SECURITY | typeof Declare.S1_CREDENTIAL | typeof Declare.S1_HARDWARE, ClassOf<'S1'>>;
export type S2ProfilesFitTheirClass = Conforms<typeof Declare.S2_SESSION | typeof Declare.S2_READ | typeof Declare.S2_SECURITY | typeof Declare.S2_DESTRUCTIVE | typeof Declare.S2_OPEN_EDIT | typeof Declare.S2_OPEN_REPORT, ClassOf<'S2'>>;
export type S3ProfilesFitTheirClass = Conforms<(typeof Declare.S3_WRITE | typeof Declare.S3_SECURITY | typeof Declare.S3_CLOSE) & { readonly refs: typeof Declare.PERSON_EDIT_REF }, ClassOf<'S3'>>;
export type EditKeysAreEditRefs = Conforms<typeof Declare.PERSON_EDIT_REF | typeof Declare.ORG_UNIT_EDIT_REF, ClassOf<'S3'>['refs']>;
export type ReportRefIsAChildOfTheSession = Conforms<readonly [...typeof Declare.S2_READ.refs, typeof Declare.REPORT_REF], ClassOf<'S2'>['refs']>;

/** A declaration is a union by the class of session, the effect and the result policy: 4 × 2 × 2 arms, of which the arms of the profile are not empty. */
export type DeclarationArms = MustBeTrue<Equal<Declare.Declaration['sessionClass'], 'S0' | 'S1' | 'S2' | 'S3'>>;

