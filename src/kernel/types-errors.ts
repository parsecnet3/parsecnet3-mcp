// Вспомогательный модуль types.ts: ошибки кодеков. Не экспортируется из index.ts.
// Экспорты: invalidArguments, invalidResponse, limitError.
// Потребляет: KernelError (errors.ts); KernelErrorCode, KernelErrorInit, KernelReason (contracts/kernel.d.mts, типы). Сообщения фиксированы кодом: ни значения клиента, ни ключи объектов, ни данные ответа в ошибки не попадают.

import type { KernelErrorCode, KernelErrorInit, KernelReason } from '../../contracts/kernel.d.mts';
import { KernelError } from './errors.ts';

/** Недопустимый вход клиента: до отправки (`not_sent`). `reason` — только фиксированный `omit_field`. */
export function invalidArguments(reason?: KernelReason): KernelError {
  const init: KernelErrorInit = { code: 'invalid_arguments', phase: 'validate', outcome: 'not_sent', closeState: 'not_attempted' };
  return new KernelError(reason === undefined ? init : { ...init, reason });
}

/** Ответ не соответствует объявленному типу. */
export function invalidResponse(): KernelError {
  return new KernelError({ code: 'xml_invalid', phase: 'method', outcome: null, closeState: 'not_attempted' });
}

/** Исчерпание настроенного предела исходящего XML: `max` — настроенное значение (не остаток), `actual` — первое значение за пределом. */
export function limitError(code: KernelErrorCode, name: string, max: number, actual: number): KernelError {
  return new KernelError({ code, phase: 'validate', outcome: 'not_sent', closeState: 'not_attempted', limit: { name, max, actual, atLeast: true } });
}
