// Закреплённая редакция селекторов.
// Экспорты: REVISION.
// Потребляет: Revision, RevisionRow (contracts/kernel.d.mts); ../v2/inventory.mjs (базовая таблица меток — единственный источник области, риска и вида данных, её байты не меняются).
// База — неизменяемая таблица меток v2/inventory.mjs; дельты — в RISK_DELTAS ниже.
// Хеш редакции — sha256 канонического JSON строк [name, domain, risk, data[]] в порядке реестра; он входит в хеш выбора, поэтому изменение любой строки меняет пин.
// Не runtime-авторизация: права оператора назначает администратор ParsecNET; не читает function-risk.json и сеть.

import { createHash } from 'node:crypto';
import { SDK_OPERATIONS } from '../v2/inventory.mjs';

/** Дельты редакции относительно базовой таблицы меток: имя → новый класс риска. */
export const RISK_DELTAS = Object.freeze({
  ActivateVisitorRequest: 'security',
  CloseVisitorRequest: 'security',
  CloseAllActiveVisitorRequests: 'security',
  CreateStockIdentifier: 'security',
  EventsSubscribe: 'security', // служба отправляет события заданному получателю.
  EventsUnsubscribe: 'destructive',
  EventsUnsubscribeUrl: 'destructive',
  LicenseRegisterFeatureObject: 'security',
  LicenseRegisterServer: 'security',
});

const DATA_DELTAS = Object.freeze({
  LicenseRegisterFeatureObject: Object.freeze(['license']),
});

const rows = new Map(SDK_OPERATIONS.map(({ name, domain, risk, data }) => [name, Object.freeze({ domain, risk: RISK_DELTAS[name] ?? risk, data: DATA_DELTAS[name] ?? Object.freeze([data]) })]));
const order = Object.freeze([...rows.keys()]);
const sha256 = createHash('sha256').update(JSON.stringify(order.map((name) => { const row = rows.get(name); return [name, row.domain, row.risk, [...row.data]]; }))).digest('hex');

export const REVISION = Object.freeze({
  catalog: '2026.09',
  sha256,
  rowFor(name) { return rows.get(name); },
  names() { return order; },
});
