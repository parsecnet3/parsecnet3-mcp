// Вспомогательный файл модуля bootstrap: проверенные декларации ВНУТРЕННИХ Open/Close сеанса (`SessionDeps.internalOps`) и общая таблица кодеков WSDL.
// Экспорты: WSDL_CODECS, buildInternalOps.
// Потребляет: operation.ts (defineOperation), ../operations/bind.ts (WSDL_CODECS — единая таблица кодеков процесса, общая с операциями реестра); метаданные `wsdl` (диапазоны строк и SOAPAction) берутся из записей реестра.
// Форма деклараций — по закреплённому WSDL (OpenSession: domain/userName/password → OpenSessionResult:SessionResult; CloseSession: sessionID:guid → пустой ответ). В публичном наборе эти имена
// не регистрируются: это шаги S1 (внутренний вход и закрытие), реквизиты подставляет сеанс как управляемые слоты, ключ сеанса в выдачу не попадает.

import type { FieldDecl, OperationSpec, QName, RecordType, RegistryEntry, WsdlSpec } from '../../contracts/kernel.d.mts';
import { defineOperation } from './operation.ts';
import { WSDL_CODECS } from '../operations/bind.ts';

/** Часть декларации, которую задаёт каждый внутренний шаг сам: остальное (`name`, `description`, `risk`, `domain`, `data`, `paging`, `changesData`, `wsdl`, `codecs`) подставляет `base`. */
type StepSpec = Omit<OperationSpec, 'name' | 'description' | 'risk' | 'domain' | 'data' | 'paging' | 'changesData' | 'wsdl' | 'codecs'>;

/** Единая таблица кодеков WSDL: операции (реестр) и сеанс обязаны связываться с ОДНОЙ таблицей (привязка деклараций приватна для таблицы); таблица определена в operations/bind.ts. */
export { WSDL_CODECS };

const NS = 'http://parsec.ru/Parsec3IntergationService';
const XS = 'http://www.w3.org/2001/XMLSchema';
const MS = 'http://microsoft.com/wsdl/types/';
const q = (local: string, uri: string = NS): QName => ({ uri, local });
const field = (name: string, type: QName, min = 1): FieldDecl => ({ name: q(name), type, min, max: 1, nillable: false });
const record = (local: string, fields: readonly FieldDecl[]): RecordType => ({ kind: 'record', name: q(local), base: null, fields });
const string = q('string', XS);
const guid = q('guid', MS);

function base(name: string, wsdl: WsdlSpec, extra: StepSpec): OperationSpec {
  return { name, description: `Внутренний шаг сеанса ${name}: не публикуется, ключ сеанса не выдаётся.`, risk: 'session', domain: 'session', data: ['session'], paging: 'none', changesData: false, wsdl, codecs: WSDL_CODECS, ...extra };
}

/** Внутренние Open/Close по записям реестра (`entries`): их метаданные `wsdl` обязаны быть, иначе TypeError (внутренняя ошибка запуска). */
export function buildInternalOps(entries: readonly Pick<RegistryEntry, 'name' | 'wsdl'>[]) {
  const wsdlOf = (name: string): WsdlSpec => {
    const entry = entries.find((item) => item.name === name);
    if (entry === undefined) throw new TypeError('buildInternalOps: нет записи реестра');
    return entry.wsdl;
  };
  const sessionRef = { arg: 'sessionRef', wire: 'sessionID', kind: 'session' } as const;
  const open = defineOperation(base('OpenSession', wsdlOf('OpenSession'), {
    titleStem: 'Открыть сеанс', sessionClass: 'S0', effect: 'resource_open', refs: [], internalDeps: [], resultPolicy: 'baseResult',
    request: record('OpenSession', [field('domain', string, 0), field('userName', string, 0), field('password', string, 0)]),
    response: record('OpenSessionResponse', [field('OpenSessionResult', q('SessionResult'), 0)]),
    projection: { result: 'OpenSessionResult', replace: [{ from: '/Value/SessionID', to: '/Value/sessionRef' }] },
    lifecycle: { action: 'open', kind: 'session', receiptPath: '/Value/SessionID' },
  }));
  const close = defineOperation(base('CloseSession', wsdlOf('CloseSession'), {
    titleStem: 'Закрыть сеанс', sessionClass: 'S2', effect: 'resource_close', refs: [sessionRef], internalDeps: [], resultPolicy: 'emptyReceipt',
    request: record('CloseSession', [field('sessionID', guid)]),
    response: record('CloseSessionResponse', []),
    projection: { result: null, replace: [] },
    lifecycle: { action: 'close', kind: 'session' },
  }));
  return Object.freeze({ open, close });
}
