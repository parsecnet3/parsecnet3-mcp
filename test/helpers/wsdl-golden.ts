// Оснастка golden-запросов: буквальные поимённые golden-запросы из закреплённого WSDL для ОБЕИХ привязок SOAP (1.1 и 1.2), 156 операций.
// Независимо от кода ядра: разбор схемы WSDL — построчный, значения — детерминированные синтетические, XML — построитель expected-xml.ts.
// Для каждой операции строится полный запрос: все поля WSDL в порядке последовательности (включая необязательные; ограничение глубины — для
// необязательных), базовые типы раньше собственных полей, массивы — два элемента (второй `nil` у nillable) на верхних уровнях, дальше один.
//
// Фикстура test/fixtures/wsdl-golden-requests.json хранит ДВА РАЗНЫХ представления одного запроса:
//   • lexicalPairs — лексические пары для построителя XML: дерево [[имя, значение]], скаляры — строки (как они стоят в XML), null — xsi:nil,
//     вложенные записи и массивы — массивы пар; повторяющиеся элементы — повтор имени. Это НЕ вход кодеков;
//   • typedInput — ТИПИЗИРОВАННЫЙ JSON-вход кодеков типов (то, что получает encodeFields/encodeSoap после подстановки): числа — числами (xs:int/short/
//     unsignedByte/unsignedInt), небезопасные xs:long/xs:unsignedLong и decimal — десятичными строками, boolean — boolean, null — только nil,
//     записи — объекты, повторяющиеся элементы и ArrayOf… — массивы, xs:anyType без xsi:type — {lexical}.
//   • bodies — буквальные тела запроса для 1.1 и 1.2. Тест кодека сверяет encodeSoap(typedInput) с bodies побайтно (Buffer); тест самих golden-запросов сверяет, что
//     typedInput и lexicalPairs — два согласованных представления (typedToLexical) и что тела строятся из lexicalPairs.
import { createHash } from 'node:crypto';
import { request } from './expected-xml.ts';

/** Поле записи схемы WSDL: `type` — `префикс:имя` либо `null` (anyType), `max` — `Infinity` для unbounded. */
export type SchemaField = { name: string; type: string | null; min: number; max: number; nillable: boolean };
/** Объявление верхнего уровня схемы WSDL: элемент, complexType или simpleType. */
export type SchemaDecl = { kind: 'element' | 'complexType' | 'simpleType'; name: string; base: string | null; fields: SchemaField[]; enumeration: string[]; simpleBase: string | null };
export type Schema = { element: Map<string, SchemaDecl>; complexType: Map<string, SchemaDecl>; simpleType: Map<string, SchemaDecl> };
/** Лексическое значение: строка, `null` (xsi:nil) или вложенные пары «имя — значение». */
export type Lexical = string | null | readonly LexicalPair[];
export type LexicalPair = readonly [name: string, value: Lexical];
/** Результат разбора одной операции и тела запроса для обеих привязок SOAP. */
export type GoldenEntry = { lexicalPairs: LexicalPair[]; typedInput: Record<string, unknown>; bodies: { '1.1': string; '1.2': string } };

export const FORMAT = 'wsdl-golden-requests/2';
const TYPES_END = '</wsdl:types>';
const GUID = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const SAFE = (lex: string): boolean => /^-?\d+$/.test(lex) && Number.isSafeInteger(Number(lex));

/** Разбор схемы WSDL построчно: верхний уровень (отступ 6) — element / complexType / simpleType. */
export function parseSchema(wsdlText: string): Schema {
  const lines = wsdlText.split(/\r?\n/);
  const end = lines.findIndex((l) => l.includes(TYPES_END));
  const decl: Schema = { element: new Map(), complexType: new Map(), simpleType: new Map() };
  let current: SchemaDecl | null = null;
  for (let i = 0; i < end; i++) {
    const line = lines[i]!;   // `!`: i < end <= lines.length
    const open = /^ {6}<s:(element|complexType|simpleType) name="([^"]+)"(.*)$/.exec(line);
    if (open) {
      // `as`/`!`: регулярное выражение допускает ровно три слова вида и всегда задаёт имя и остаток строки.
      current = { kind: open[1] as SchemaDecl['kind'], name: open[2]!, base: null, fields: [], enumeration: [], simpleBase: null };
      decl[open[1] as SchemaDecl['kind']].set(open[2]!, current);
      if (/\/>\s*$/.test(open[3]!)) current = null;
      continue;
    }
    if (current === null) continue;
    if (new RegExp(`^ {6}</s:${current.kind}>`).test(line)) { current = null; continue; }
    const ext = /<s:extension base="(?:tns|s1|s):([^"]+)"/.exec(line);
    if (ext) { current.base = ext[1]!; continue; }   // `!`: группа обязательна в выражении
    const field = /^\s*<s:element ((?:\w+="[^"]*"\s*)+)\/>/.exec(line);
    if (field) {
      const attrs = Object.fromEntries([...field[1]!.matchAll(/(\w+)="([^"]*)"/g)].map((m): [string, string] => [m[1]!, m[2]!]));   // `!`: обе группы обязательны в выражении
      current.fields.push({ name: attrs.name!, type: attrs.type ?? null, min: Number(attrs.minOccurs ?? 1), max: attrs.maxOccurs === 'unbounded' ? Infinity : Number(attrs.maxOccurs ?? 1), nillable: attrs.nillable === 'true' });
      continue;
    }
    const en = /<s:enumeration value="([^"]*)"/.exec(line);
    if (en) { current.enumeration.push(en[1]!); continue; }
    const rs = /<s:restriction base="([^"]+)"/.exec(line);
    if (rs) current.simpleBase = rs[1]!;
  }
  return decl;
}

// лексическое значение; typed — типизированное представление по типу XSD
const SCALARS: Record<string, { lex: (name: string, flip: number) => string; typed?: (lex: string) => unknown }> = {
  's:string': { lex: (n) => `${n}&<Ё>` },
  's:boolean': { lex: (n, k) => (k % 2 ? 'false' : 'true'), typed: (lex) => lex === 'true' },
  's:int': { lex: () => '-2147483648', typed: Number }, 's:short': { lex: () => '-32768', typed: Number },
  's:long': { lex: () => '9007199254740993', typed: (lex) => (SAFE(lex) ? Number(lex) : lex) },
  's:unsignedByte': { lex: () => '255', typed: Number }, 's:unsignedInt': { lex: () => '4294967295', typed: Number },
  's:unsignedLong': { lex: () => '18446744073709551615', typed: (lex) => (SAFE(lex) ? Number(lex) : lex) },
  's:dateTime': { lex: () => '2026-12-04T10:20:30.123+03:00' }, 's:base64Binary': { lex: () => 'AQID' }, 's:decimal': { lex: () => '1.50' },
};

export const isWrapper = (t: SchemaDecl | undefined) => t && !t.base && t.fields.length === 1 && t.fields[0]!.max > 1;

/** Детерминированный генератор: счётчик GUID и чередование boolean общие для одной операции. Возвращает { lexicalPairs, typedInput }. */
export function sampleOperation(decl: Schema, operation: string, { guidStart = 0 }: { guidStart?: number } = {}): { lexicalPairs: LexicalPair[]; typedInput: Record<string, unknown> } {
  let guid = guidStart, flip = 0;
  const complexOf = (name: string) => decl.complexType.get(name);
  function fieldsOf(typeName: string): SchemaField[] {
    const t = complexOf(typeName);
    if (!t) throw new Error(`нет complexType ${typeName}`);
    return [...(t.base ? fieldsOf(t.base) : []), ...t.fields];
  }
  function scalar(field: SchemaField): { lex: string; typed: unknown } | null {
    const type = field.type;
    if (type === null) { const lex = `${field.name}-any`; return { lex, typed: { lexical: lex } }; }
    const [prefix, local] = type.split(':');
    if (prefix === 's1' && local === 'guid') { const lex = GUID(++guid); return { lex, typed: lex }; }
    if (prefix === 's') {
      const gen = SCALARS[type];
      if (!gen) throw new Error(`неподдержанный встроенный тип ${type}`);
      const lex = gen.lex(field.name, flip++);
      return { lex, typed: gen.typed ? gen.typed(lex) : lex };
    }
    const simple = decl.simpleType.get(local!);   // `!`: у типа вида `префикс:имя` имя есть
    if (simple) { const lex = simple.enumeration.length ? simple.enumeration[0]! : `${field.name}&<Ё>`; return { lex, typed: lex }; }
    return null;
  }
  function record(typeName: string, depth: number): { lex: LexicalPair[]; typed: unknown } {
    const { pairs, typed } = emitAll(fieldsOf(typeName), depth);
    return { lex: pairs, typed: isWrapper(complexOf(typeName)) ? typed[complexOf(typeName)!.fields[0]!.name] ?? [] : typed };   // `!`: обёртка проверена isWrapper
  }
  function emitAll(fields: readonly SchemaField[], depth: number): { pairs: LexicalPair[]; typed: Record<string, unknown> } {
    const pairs: LexicalPair[] = [], typed: Record<string, unknown> = {};
    for (const f of fields) {
      if (f.min === 0 && depth > 3) continue; // глубокие необязательные поля опускаются (ограничение рекурсии)
      const repeated = f.max > 1;
      const count = repeated ? (depth <= 1 ? 2 : 1) : 1;
      const items: unknown[] = [];
      for (let k = 0; k < count; k++) {
        const nil = repeated && f.nillable && k === 1;
        const v = nil ? { lex: null, typed: null } : (scalar(f) ?? record(f.type!.split(':')[1]!, depth + 1));   // `!`: без типа (anyType) scalar уже вернул значение
        pairs.push([f.name, v.lex]);
        items.push(v.typed);
      }
      typed[f.name] = repeated ? items : items[0];
    }
    return { pairs, typed };
  }
  const element = decl.element.get(operation);
  if (!element) throw new Error(`нет элемента ${operation}`);
  const { pairs, typed } = emitAll(element.fields, 0);
  return { lexicalPairs: pairs, typedInput: typed };
}

/** Обратное преобразование typedInput → лексические пары по типам WSDL: проверка согласованности двух представлений (не кодек типов). */
export function typedToLexical(decl: Schema, operation: string, input: Record<string, unknown>): LexicalPair[] {
  const lexOf = (type: string | null, value: unknown): string | null => {
    if (value === null) return null;
    if (type === null) return (value as { lexical: string }).lexical;   // `as`: значение anyType без xsi:type — запись {lexical}
    if (typeof value === 'boolean') return value ? 'true' : 'false';
    if (typeof value === 'number') return String(value);
    return value as string;   // `as`: прочие скаляры представлены строкой
  };
  function fieldsOf(typeName: string): SchemaField[] { const t = decl.complexType.get(typeName)!; return [...(t.base ? fieldsOf(t.base) : []), ...t.fields]; }
  function pairsOf(fields: readonly SchemaField[], obj: Record<string, unknown>): LexicalPair[] {
    const out: LexicalPair[] = [];
    for (const f of fields) {
      if (!(f.name in obj)) continue;
      const raw = obj[f.name];
      const items = (f.max > 1 ? raw : [raw]) as readonly unknown[];   // `as`: повторяющееся поле — массив значений
      for (const item of items) out.push([f.name, valueOf(f, item)]);
    }
    return out;
  }
  function valueOf(f: SchemaField, item: unknown): Lexical {
    if (item === null) return null;
    const local = f.type?.split(':')[1];
    const prefix = f.type?.split(':')[0];
    const isComplex = f.type !== null && prefix === 'tns' && decl.complexType.has(local!);
    if (!isComplex) return lexOf(f.type, item);
    const t = decl.complexType.get(local!)!;   // `!`: isComplex проверил наличие
    // `as`: обёртка — массив значений, прочий составной тип — запись.
    if (isWrapper(t)) return (item as readonly unknown[]).map((entry): LexicalPair => [t.fields[0]!.name, valueOf(t.fields[0]!, entry)]);
    return pairsOf(fieldsOf(local!), item as Record<string, unknown>);
  }
  return pairsOf(decl.element.get(operation)!.fields, input);   // `!`: операция входит в схему
}

/** Whole set: operation → { lexicalPairs, typedInput, bodies: { '1.1': string, '1.2': string } }. Accepts the WSDL text or an already parsed schema. */
export function buildGolden(source: string | Schema, operations: readonly string[]): Record<string, GoldenEntry> {
  const decl = typeof source === 'string' ? parseSchema(source) : source;
  const result: Record<string, GoldenEntry> = {};
  for (const name of operations) {
    const { lexicalPairs, typedInput } = sampleOperation(decl, name);
    result[name] = { lexicalPairs, typedInput, bodies: { '1.1': request({ version: '1.1', method: name, fields: lexicalPairs }), '1.2': request({ version: '1.2', method: name, fields: lexicalPairs }) } };
  }
  return result;
}
export const digestOf = (golden: unknown): string => createHash('sha256').update(JSON.stringify(golden)).digest('hex');
