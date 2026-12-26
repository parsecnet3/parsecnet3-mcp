// Историческая редакция селекторов для пинов состава операций, принятого до добавления операций подписок на события (EventsSubscribe и родственных).
import { compilePolicy } from '../../src/kernel/config.mjs';
import { SDK_OPERATIONS } from '../../src/v2/inventory.mjs';

const RISK_DELTAS = Object.freeze({
  ActivateVisitorRequest: 'security',
  CloseAllActiveVisitorRequests: 'security',
  CloseVisitorRequest: 'security',
  CreateStockIdentifier: 'security',
  EventsUnsubscribe: 'destructive',
  EventsUnsubscribeUrl: 'destructive',
});
const rows = new Map(SDK_OPERATIONS.map(({ name, domain, risk, data }) => [
  name, Object.freeze({ domain, risk: RISK_DELTAS[name] ?? risk, data: Object.freeze([data]) }),
]));

export const REVISION_BEFORE_SUBSCRIPTIONS = Object.freeze({
  catalog: '2026.09',
  sha256: '6658368447dca924796fc9be61afac42bb63abb80009a9da16c2eec7d385dfd3',
  rowFor: (name) => rows.get(name),
  names: () => [...rows.keys()],
});

export const compileBeforeSubscriptions = (config, registry) => compilePolicy(config, registry, REVISION_BEFORE_SUBSCRIPTIONS);
