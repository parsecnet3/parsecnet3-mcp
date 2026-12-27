// Ограниченный валидатор JSON Schema 2020-12 и схемы по декларациям XSD.
// Экспорты: schemaFor, assertSchema, validateJson.
// Потребляет: XsdTypeDecl, JsonSchema, ValidationBudget, Issue (contracts/kernel.d.mts, типы); types.ts (привязанные декларации — их модель читает schema-build.ts через узкую проекцию typeModelOf); листья errors.ts, shared.ts.
// Старый валидатор src/schema.ts для v2 не используется. Поддержано: oneOf, локальные $defs/$ref, const, enum, type, объекты, массивы, строки (pattern, длина), числа; без удалённых ссылок и неизвестных ключевых слов.
// Исчерпание ValidationBudget (проблемы, глубина, шаги; шаги общие для проб oneOf) — отказ: проблема `budget_*`, не пустой список. Путь проблемы строится по схеме, без клиентских ключей и значений.

// Осознанные ограничения валидатора (схемы v2 — внутренние доверенные артефакты, не параметр MCP): (б) доказательство дискриминатора oneOf не списывает шаги, переходы oneOf по одному месту данных не имеют отдельного предела глубины;
// (в) эвристика пользовательских pattern не доказывает линейность; (г) одиночный младший суррогат не учитывается в minLength/maxLength (считаются кодовые точки по старшим суррогатам и прочим единицам; одиночный старший суррогат считается за одну единицу). Формат base64 (ormat) проверяется линейно.

import type { Issue, JsonSchema, ValidationBudget, XsdTypeDecl } from '../../contracts/kernel.d.mts';
import { buildSchema } from './schema-build.ts';
import { type Schema, assertSchemaShape, validateAgainst } from './schema-validate.ts';

/** Проверенные ГЛУБОКО замороженные схемы: повторная проверка при каждом вызове validateJson не нужна (изменяемую схему перепроверяем всегда). */
const asserted = new WeakSet<object>();

function deeplyFrozen(value: unknown): boolean {
  if (value === null || typeof value !== 'object') return true;
  return Object.isFrozen(value) && Object.values(value).every(deeplyFrozen);
}

/** JSON Schema для привязанного типа: запись — объект в корне, `$defs` — достижимые именованные типы. */
export function schemaFor(type: XsdTypeDecl, direction: 'input' | 'output'): JsonSchema {
  const schema = buildSchema(type, direction);
  assertSchema(schema);
  return schema;
}

/** Отказывает (TypeError) для схем вне подмножества: неизвестные ключевые слова, удалённые и несуществующие ссылки, циклы без продвижения по данным. */
export function assertSchema(schema: JsonSchema): void {
  assertSchemaShape(schema);
  if (deeplyFrozen(schema)) asserted.add(schema);
}

/** Список проблем (`{path, code}`); пустой — значение допустимо. Нехватка бюджета — проблема `budget_issues|budget_depth|budget_steps`.
 *  Внутренний WeakSet для подсказки исполнителя операций: отмечает существующие Issue, не меняет их форму. */
export function validateJson(schema: JsonSchema, value: unknown, budget: ValidationBudget, omittableNullIssues?: WeakSet<Issue>): readonly Issue[] {
  if (!asserted.has(schema)) assertSchema(schema);
  return validateAgainst(schema as Schema, value, budget, omittableNullIssues);
}
