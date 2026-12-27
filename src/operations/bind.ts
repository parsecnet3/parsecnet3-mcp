// Привязка деклараций операций к ядру v2.
// Экспорты: WSDL_CODECS, bindOperation.
// Потребляет: kernel/operation.ts (defineOperation), kernel/types.ts (compileTypes), kernel/wsdl-types.ts (WSDL_TYPES). Реестр сюда не импортируется: диапазоны WSDL приходят аргументом.
// WSDL_CODECS — ЕДИНАЯ таблица кодеков процесса: привязка деклараций приватна для таблицы, поэтому операции, внутренние Open/Close сеанса (kernel/bootstrap-internal.ts) и сеанс обязаны
// использовать одну и ту же таблицу. Сборка чистая: ввода-вывода нет; ошибка декларации — TypeError при импорте реестра (а не при вызове инструмента).

import { defineOperation } from '../kernel/operation.ts';
import { compileTypes } from '../kernel/types.ts';
import { WSDL_TYPES } from '../kernel/wsdl-types.ts';

export const WSDL_CODECS = compileTypes(WSDL_TYPES);

/** Декларация (данные модуля операции) + диапазоны WSDL записи реестра → готовая замороженная операция `Operation`. */
export function bindOperation(declaration, wsdl) {
  return defineOperation({ ...declaration, wsdl, codecs: WSDL_CODECS });
}
