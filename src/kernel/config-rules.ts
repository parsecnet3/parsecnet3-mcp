// Вспомогательный файл модуля config: синтаксис и сопоставление правил выбора.
// Экспорты: AXES, parseRuleSyntax, ruleHasName, ruleMatches.
// Потребляет: ничего (чистые функции, без ввода-вывода). Правило — `all` либо оси через `;`: `domain:a,b;risk:read;data:x;name:Foo`.
// Семантика: И между осями правила, ИЛИ внутри оси (запятая) и между allow-правилами; `data` — совпадение по ЛЮБОЙ метке строки.
// Значения осей здесь проверяются только по форме; известность значений проверяет compilePolicy по редакции и реестру.

import type { RevisionRow } from '../../contracts/kernel.d.mts';

export type Axis = 'name' | 'domain' | 'risk' | 'data';
/** Одна ось правила и её допустимые значения. */
export interface RuleTerm { readonly axis: Axis; readonly values: readonly string[] }
/** Разобранное правило: `all` либо список осей (И между осями, ИЛИ внутри оси). */
export type Rule = 'all' | readonly RuleTerm[];

export const AXES: readonly Axis[] = Object.freeze(['name', 'domain', 'risk', 'data']);
const VALUE_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]*$/;

/** Синтаксис правила: `null` (форма неверна) либо `'all'`, либо список `{axis, values}` без повторов осей и значений. */
export function parseRuleSyntax(text: unknown): Rule | null {
  if (typeof text !== 'string' || text.length === 0 || text.length > 4096) return null;
  if (text === 'all') return 'all';
  const seen = new Set<Axis>();
  const axes: RuleTerm[] = [];
  for (const part of text.split(';')) {
    const colon = part.indexOf(':');
    if (colon < 0) return null;
    const axis = part.slice(0, colon) as Axis;   // `as`: имя оси проверяется на следующей строке (`AXES.includes`); иное — `null`
    const values = part.slice(colon + 1).split(',');
    if (!AXES.includes(axis) || seen.has(axis)) return null;
    if (values.length === 0 || new Set(values).size !== values.length || !values.every((value) => VALUE_RE.test(value))) return null;
    seen.add(axis);
    axes.push(Object.freeze({ axis, values: Object.freeze(values) }));
  }
  return Object.freeze(axes);
}

/** Правило называет конкретные имена (есть ось `name`) — «явное имя» для отказа `missing_adapter` и узкий выбор для пина. */
export function ruleHasName(rule: Rule): boolean {
  return rule !== 'all' && rule.some(({ axis }) => axis === 'name');
}

/** Совпадение строки `{name, domain, risk, data[]}` с разобранным правилом; `meta` может отсутствовать (тогда совпадает только `all` и `name`). */
export function ruleMatches(rule: Rule, name: string, meta: RevisionRow | undefined): boolean {
  if (rule === 'all') return true;
  return rule.every(({ axis, values }) => {
    if (axis === 'name') return values.includes(name);
    if (meta === undefined) return false;
    if (axis === 'data') return meta.data.some((label) => values.includes(label));
    return values.includes(meta[axis]);
  });
}
