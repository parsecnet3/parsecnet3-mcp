// Историческая редакция селекторов для пинов состава операций, принятого до добавления операций подписок на события (EventsSubscribe и родственных).
import type { KernelConfig, Registry, Revision, RevisionRow, Risk } from '../../contracts/kernel.d.mts';
import { compilePolicy } from '../../src/kernel/config.ts';
import { SDK_OPERATIONS } from '../../src/v2/inventory.ts';

const RISK_DELTAS: Readonly<Record<string, Risk>> = Object.freeze({
  ActivateVisitorRequest: 'security',
  CloseAllActiveVisitorRequests: 'security',
  CloseVisitorRequest: 'security',
  CreateStockIdentifier: 'security',
  EventsUnsubscribe: 'destructive',
  EventsUnsubscribeUrl: 'destructive',
});
/** Строка перечня SDK: имя, область, класс риска и вид данных. */
type SdkOperation = { readonly name: string; readonly domain: string; readonly risk: Risk; readonly data: string };
// `as`: перечень собран из строк-массивов, поэтому его выведенный тип слабее (поля `string | undefined`); по смыслу каждая строка — четыре заданных поля.
const rows = new Map<string, RevisionRow>((SDK_OPERATIONS as readonly SdkOperation[]).map(({ name, domain, risk, data }): [string, RevisionRow] => [
  name, Object.freeze({ domain, risk: RISK_DELTAS[name] ?? risk, data: Object.freeze([data]) }),
]));

export const REVISION_BEFORE_SUBSCRIPTIONS = Object.freeze({
  catalog: '2026.09',
  sha256: '6658368447dca924796fc9be61afac42bb63abb80009a9da16c2eec7d385dfd3',
  rowFor: (name: string) => rows.get(name),
  names: () => [...rows.keys()],
} satisfies Revision);

export const compileBeforeSubscriptions = (config: KernelConfig, registry: Registry) => compilePolicy(config, registry, REVISION_BEFORE_SUBSCRIPTIONS);
