// Вспомогательный файл модуля bootstrap: сборка исполнения v2 ИЗ НАСТОЯЩИХ модулей ядра (XML/SOAP/кодеки типов, исполнитель операций, запуск/транспорт/RPC; без двойников): один набор лимитов, часов, транспорта, RefStore, Pager,
// сеанса и исполнителя на экземпляр; инструменты операций (toRpcTool над исполнителем) и локальный `matrix_status` в одном сервере.
// Экспорты: createRuntime, createMatrixStatusTool.
// Потребляет: KernelConfig, FrozenSelection, Registry (contracts/kernel.d.mts); limits, refs, pagination, session, operation, transport, rpc-tools, ../rpc.ts (createServer с профилем v2).
// Часы: ОДНИ монотонные — `performance.now()` (миллисекунды); `deadlineMs` абсолютен на тех же часах (транспорт по умолчанию использует их же). Сеть при сборке не используется:
// createTransport не соединяется; первое обращение — только вызов инструмента.

import { randomFillSync } from 'node:crypto';
import type { Binding, Budgets, Credentials, ExecutorDeps, FrozenSelection, KernelConfig, Operation, RefKind, RefStore, Registry, RegistryEntry, RpcTool, SoapVersion } from '../../contracts/kernel.d.mts';
import { createServer } from '../rpc.ts';
import type { LocalTool, Server, ServerIdentity } from '../rpc.ts';
import { SERVER_VERSION } from '../meta.ts';
import { createAdmission, resolveBudgets } from './limits.ts';
import { createExecutor } from './operation.ts';
import { createPager } from './pagination.ts';
import { createRefStore } from './refs.ts';
import { toRpcTool } from './rpc-tools.ts';
import { createSessionEngine } from './session.ts';
import { REF_LIMIT_FLAGS } from './shared.ts';
import { createTransport } from './transport.ts';
import { buildInternalOps, WSDL_CODECS } from './bootstrap-internal.ts';

const NS = 'http://parsec.ru/Parsec3IntergationService';
const now = () => performance.now();
const random = (bytes: number): Uint8Array => randomFillSync(new Uint8Array(bytes));

/** Привязка операции к версии SOAP: SOAPAction — из метаданных `wsdl.actions`, QName обёрток — из проверенных деклараций запроса и ответа. */
const bindingFor = (version: SoapVersion) => (op: Operation): Binding => ({ version, action: op.wsdl.actions[version], requestQName: op.request.name ?? { uri: NS, local: op.name }, responseQName: op.response.name ?? { uri: NS, local: `${op.name}Response` } });

/** Параметры `createRuntime`: сведения о сервере без версии (её подставляет сборка), `logger` и необязательное отключение проверки листинга (только тесты кадра). */
export interface RuntimeParams {
  readonly config: KernelConfig;
  readonly selection: FrozenSelection;
  readonly registry: Registry;
  readonly identity: Omit<ServerIdentity, 'version'>;
  readonly logger?: ((message: string) => void) | undefined;
  readonly preflightToolList?: boolean | undefined;
}

/** Локальный инструмент `matrix_status`: выбор без сети и реквизитов. Форма — объект и handler. */
export function createMatrixStatusTool(config: Pick<KernelConfig, 'catalog' | 'internal-session'>, selection: Pick<FrozenSelection, 'selected' | 'hash'>): LocalTool {
  const operations = [...selection.selected];
  return Object.freeze<LocalTool>({
    name: 'matrix_status', title: 'Статистика выбора', description: 'Выбранные операции SDK (список имён). Без сетевого вызова.',
    annotations: { readOnlyHint: true, openWorldHint: false },
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    handler: () => ({ catalog: config.catalog, selection: selection.hash, operations, internalSession: config['internal-session'], count: operations.length }),
  });
}

function makeRefs(budgets: Budgets): RefStore {
  // `as`: ключи — виды ссылок из REF_LIMIT_FLAGS (всё, кроме `session`), значения без `undefined` — такие пары отфильтрованы выше.
  const maxRefsByKind = Object.fromEntries(Object.entries(REF_LIMIT_FLAGS)
    .filter(([, flag]) => budgets[flag] !== undefined).map(([kind, flag]): [string, number | undefined] => [kind, budgets[flag]])) as Partial<Record<Exclude<RefKind, 'session'>, number>>;
  return createRefStore({ maxRefs: budgets['max-refs'], maxRefsByKind, ttlMs: budgets['ref-ttl'] * 1000, now, random });
}

/** Сборка зависимостей исполнителя; список экземпляра не передаётся сеансу или транспорту. */
export function buildExecutorDeps(config: KernelConfig, registry: Registry, budgets: Budgets, refs: RefStore): ExecutorDeps {
  // `tlsCa` — только сертификаты файла tls-ca-file этого экземпляра (без ключа поля нет и транспорт использует корни процесса); доверие другому экземпляру не передаётся.
  // `!`: операции с сетью выбраны только при заданном адресе (`assertLaunchFit`); `as Credentials`: режим `serve` задаёт пару либо `null`.
  const post = createTransport({ endpoint: config.endpoint!, soap: config.soap, 'allow-insecure-http': config['allow-insecure-http'], 'allow-remote-http': config['allow-remote-http'],
    ...(config.tlsCa === undefined ? {} : { tlsCa: config.tlsCa }),
    budgets: { 'max-soap-request': budgets['max-soap-request'], 'max-soap-response': budgets['max-soap-response'], 'timeout-ms': budgets['timeout-ms'] } });
  const pager = createPager({ maxBytes: budgets['snapshot-bytes'], ttlMs: budgets['snapshot-ttl'] * 1000, now, random });
  const admission = createAdmission({ budgets, now });
  const session = createSessionEngine({ post, codecs: WSDL_CODECS, refs, budgets, credentials: config.credentials as Credentials, domain: config.domain, now, bindingFor: bindingFor(config.soap),
    internalSession: config['internal-session'], internalOps: buildInternalOps(registry) });
  return { session, refs, pager, admission, budgets, serviceMessages: config['service-messages'], credentialReflection: config['credential-reflection'], credentials: config.credentials as Credentials,
    ...(config['event-url-allow'] === undefined ? {} : { eventUrlAllow: config['event-url-allow'] }) };
}

/** Сервер MCP по замороженному выбору: RpcTool поверх одного исполнителя. Порядок: операции по имени, затем `matrix_status`. */
export function createRuntime({ config, selection, registry, identity, logger, preflightToolList }: RuntimeParams): Readonly<{ server: Server; tools: readonly (RpcTool | LocalTool)[]; budgets: Budgets }> {
  const budgets = resolveBudgets(config.budgets);
  const names = selection.selected;
  const entries = new Map(registry.map((entry): [string, RegistryEntry] => [entry.name, entry]));
  const tools: (RpcTool | LocalTool)[] = [];
  if (names.length > 0) {
    const refs = makeRefs(budgets);     // одно хранилище ссылок на процесс
    const execute = createExecutor(buildExecutorDeps(config, registry, budgets, refs));
    // `!`: выбраны только готовые операции реестра (запись и `operation` есть).
    for (const name of names) tools.push(toRpcTool(entries.get(name)!.operation!, execute));
  }
  if (config.local === 'matrix_status') tools.push(createMatrixStatusTool(config, selection));
  const server = createServer({ registry: tools, policy: { enabled: tools.map((tool) => tool.name) }, ctx: {}, identity: { ...identity, version: SERVER_VERSION }, logger, profile: { maxFrameBytes: budgets['max-frame-bytes'], preflightToolList } });
  return Object.freeze({ server, tools, budgets });
}
