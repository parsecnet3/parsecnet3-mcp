// Вспомогательный модуль types.mjs: ошибки кодеков. Не экспортируется из index.mjs.
// Экспорты: invalidArguments, invalidResponse, limitError.
// Потребляет: KernelError (errors.mjs). Сообщения фиксированы кодом: ни значения клиента, ни ключи объектов, ни данные ответа в ошибки не попадают.

import { KernelError } from './errors.mjs';

/** Недопустимый вход клиента: до отправки (`not_sent`). `reason` — только фиксированный `omit_field`. */
export function invalidArguments(reason) {
  const init = { code: 'invalid_arguments', phase: 'validate', outcome: 'not_sent', closeState: 'not_attempted' };
  return new KernelError(reason === undefined ? init : { ...init, reason });
}

/** Ответ не соответствует объявленному типу. */
export function invalidResponse() {
  return new KernelError({ code: 'xml_invalid', phase: 'method', outcome: null, closeState: 'not_attempted' });
}

/** Исчерпание настроенного предела исходящего XML: `max` — настроенное значение (не остаток), `actual` — первое значение за пределом. */
export function limitError(code, name, max, actual) {
  return new KernelError({ code, phase: 'validate', outcome: 'not_sent', closeState: 'not_attempted', limit: { name, max, actual, atLeast: true } });
}
