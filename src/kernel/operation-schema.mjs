// Вспомогательный файл operation.mjs: публичные схемы входа и выхода операции.
// Экспорты: buildInputSchema, buildOutputSchema, deepFreeze.
// Потребляет: JsonSchema (contracts/kernel.d.mts); schema.mjs (schemaFor, assertSchema — слой типов и схем); wsdl-types.mjs (KEY_FIELD_RULES); operation-keys.mjs (указатели).
// Опора на форму `schemaFor` из schema.mjs (контракт §4): корень записи — объект со `properties`/`required`; именованные типы — в корневом `$defs` по ЛОКАЛЬНОМУ имени типа
// (локальные `$ref:"#/$defs/<имя>"`). Публичный вход: слоты (ссылки, реквизиты) заменяются аргументами-ссылками; ветвь `{mcpCursor}` — только у `paging:"local"`.
// Публичный выход: ветви Present/Absent/AbsentReceipt/Fragment/Failure без пересечения `oneOf`; из схемы данных исключены опускаемые ключи и добавлены поля замен.

import { assertSchema, schemaFor } from './schema.mjs';
import { KEY_FIELD_RULES, WSDL_TYPES } from './wsdl-types.mjs';
import { parsePointer } from './operation-keys.mjs';
import { REF_LIMIT_NAMES } from './shared.mjs';

const REF_SCHEMA = Object.freeze({ type: 'string', minLength: 1, maxLength: 128 });
const CODES = ['invalid_arguments', 'internal_session_denied', 'ref_invalid', 'ref_expired', 'ref_unconfirmed', 'cursor_invalid', 'cursor_expired', 'busy', 'login_rate_limited', 'rate_limited', 'frame_limit',
  'soap_request_limit', 'soap_response_limit', 'xml_depth_limit', 'xml_nodes_limit', 'snapshot_limit', 'ref_capacity', 'transport_timeout', 'transport_failed', 'http_status', 'soap_fault',
  'soap_header_unsupported', 'soap_version_mismatch', 'xml_invalid', 'bad_receipt', 'unsafe_output', 'internal_error'];
const RESERVED = ['Present', 'PartialRejection', 'Absent', 'AbsentReceipt', 'Fragment', 'FragmentItems', 'FragmentText', 'Failure', 'Warning'];

const clone = (value) => structuredClone(value);
const resolveRef = (schema, defs) => {
  let current = schema;
  for (let depth = 0; depth < 16 && current?.$ref !== undefined; depth += 1) current = defs[/^#\/\$defs\/(.+)$/.exec(current.$ref)?.[1]];
  if (current?.oneOf !== undefined) { const real = current.oneOf.filter((branch) => branch.type !== 'null'); if (real.length === 1) return resolveRef(real[0], defs); }
  return current;
};
const refName = (schema) => /^#\/\$defs\/(.+)$/.exec(schema.$ref)?.[1];
const isNumber = (part) => /^\d+$/.test(part);
function dropProperty(object, name) {
  if (object?.properties === undefined || !Object.hasOwn(object.properties, name)) return;
  delete object.properties[name];
  if (object.required !== undefined) object.required = object.required.filter((key) => key !== name);
}

/** Объявляющий тип и все его наследники (по базе в WSDL_TYPES): у «плоских» определений наследников поле базы тоже должно быть вычищено. */
function withDerived(declaring) {
  const decls = new Map(WSDL_TYPES.map((decl) => [`${decl.name.uri}|${decl.name.local}`, decl]));
  const derives = (decl) => { for (let cur = decl, hops = 0; cur?.base && hops < 64; cur = decls.get(`${cur.base.uri}|${cur.base.local}`), hops += 1) if (cur.base.uri === declaring.uri && cur.base.local === declaring.local) return true; return false; };
  return [declaring.local, ...WSDL_TYPES.filter((decl) => decl.kind === 'record' && derives(decl)).map((decl) => decl.name.local)];
}

/**
 * Типовое правило: поле вычищается из ВСЕХ определений объявляющего типа и наследников — по имени определения и по метке $type (вариант наследника в полиморфном поле),
 * в том числе у вложенных встроенных вариантов.
 */
function dropFromTypes(defs, dataSchema, names, field) {
  const visit = (schema) => {
    if (schema === null || typeof schema !== 'object') return;
    if (schema.properties !== undefined) {
      const tag = schema.properties.$type?.const;
      if (typeof tag === 'string' && names.has(tag)) dropProperty(schema, field);
      for (const child of Object.values(schema.properties)) visit(child);
    }
    if (schema.items !== undefined) visit(schema.items);
    for (const branch of schema.oneOf ?? []) visit(branch);
  };
  for (const [key, def] of Object.entries(defs)) { if (names.has(key)) dropProperty(def, field); visit(def); }
  visit(dataSchema);
}

/** Путь не разрешается в ЭТОМ варианте схемы (для `oneOf` вариант пропускается; если не разрешился ни один — это ошибка определения). */
class PathMiss extends TypeError {}

/**
 * Редактирование схемы по ПУТИ без порчи общих определений: объекты вдоль пути копируются в новые определения `$defs` (имя + «__n»), правка применяется к копии, остальные
 * использования того же типа остаются нетронутыми. Проходит через `$ref`, элементы массивов (числовой сегмент) и `oneOf` (полиморфный или nillable результат: правятся только
 * варианты, где путь существует). Числовой сегмент пути специализирует ПОЗИЦИЮ: схема элементов у массива общая, поэтому у неё правка применяется как «ослабление» — поле
 * перестаёт быть обязательным (остальные позиции сохраняют его), а не удаляется. Неразрешимый путь — TypeError.
 */
function createPathEditor(defs, names) {
  const fresh = new Set();
  /** Собственная изменяемая копия схемы в данном месте: `place` — что подставить у родителя, `target` — что править. */
  function own(schema) {
    if (schema === undefined || schema === null || typeof schema !== 'object') throw new PathMiss('путь не разрешается по схеме данных');
    if (schema.$ref !== undefined) {
      const name = refName(schema);
      if (defs[name] === undefined) throw new TypeError('ссылка схемы не разрешается');
      if (fresh.has(name)) return { place: schema, target: defs[name] };
      names.n += 1;
      const copy = `${name}__${names.n}`;
      defs[copy] = structuredClone(defs[name]);
      fresh.add(copy);
      return { place: { $ref: `#/$defs/${copy}` }, target: defs[copy] };
    }
    const copy = structuredClone(schema);
    return { place: copy, target: copy };
  }
  /** Применяет `apply(объект, indexed)` к объектной схеме на конце пути; возвращает новую схему данных. */
  function edit(schema, segments, apply, indexed = false) {
    const { place, target } = own(schema);
    if (target.oneOf !== undefined) {
      let touched = 0;
      target.oneOf = target.oneOf.map((branch) => {
        if (branch.type === 'null') return branch;
        try { const edited = edit(branch, segments, apply, indexed); touched += 1; return edited; } catch (error) { if (error instanceof PathMiss) return branch; throw error; }
      });
      if (touched === 0) throw new PathMiss('путь не разрешается ни в одном варианте схемы данных');
      return place;
    }
    if (segments.length === 0) { apply(target, indexed, defs); return place; }
    const [head, ...rest] = segments;
    if (isNumber(head) && target.items !== undefined) target.items = edit(target.items, rest, apply, true);
    else if (target.properties !== undefined && Object.hasOwn(target.properties, head)) target.properties[head] = edit(target.properties[head], rest, apply, indexed);
    else throw new PathMiss('путь не разрешается по схеме данных');
    return place;
  }
  return { edit };
}
/** Правка пути: поле удаляется; на пути через позицию массива — ослабляется (необязательное), так как остальные позиции его сохраняют. */
function omitAtPath(object, name, indexed, defs) {
  if (object.properties === undefined || !Object.hasOwn(object.properties, name)) return;      // уже вычищено типовым правилом либо поля нет в этом варианте
  // Правило пути — для скалярного ключа; запись/массив по этому пути (другой фактический тип) остаётся: её ключи вычищают типовые правила.
  const resolved = resolveRef(object.properties[name], defs);
  if (resolved?.type === 'object' || resolved?.type === 'array' || resolved?.properties !== undefined) return;
  if (indexed) { if (object.required !== undefined) object.required = object.required.filter((key) => key !== name); } else dropProperty(object, name);
}
function addProperty(object, name, indexed) {
  if (object.properties === undefined) throw new PathMiss('назначение замены не разрешается по схеме данных');
  if (Object.hasOwn(object.properties, name)) throw new TypeError('замена перезаписывает поле WSDL');
  object.properties[name] = { ...REF_SCHEMA };
  if (!indexed) object.required = [...(object.required ?? []), name];
}/** Схема элементов массива данных (для фрагментов `items`): из публичной схемы данных, а не «любой тип». */
function itemsOf(dataSchema, defs) {
  const resolved = resolveRef(dataSchema, defs);
  return resolved?.type === 'array' ? resolved.items : undefined;
}
export function buildInputSchema({ request, refs, credentials, sessionClass, paging }) {
  const base = clone(schemaFor(request, 'input'));
  if (base.type !== 'object' || base.properties === undefined) throw new TypeError('схема входа: ожидался объект со свойствами');
  const { $defs: defs = {}, ...direct } = base;
  const required = new Set(direct.required ?? []);
  for (const ref of refs) {
    if (!Object.hasOwn(direct.properties, ref.wire)) throw new TypeError('ссылка указывает на поле, которого нет в запросе');
    delete direct.properties[ref.wire]; required.delete(ref.wire);
    if (Object.hasOwn(direct.properties, ref.arg)) throw new TypeError('имя аргумента-ссылки совпадает с полем запроса');
    direct.properties[ref.arg] = { ...REF_SCHEMA };
    if (!(sessionClass === 'S1' && ref.kind === 'session')) required.add(ref.arg);
  }
  for (const name of credentials) { delete direct.properties[name]; required.delete(name); }
  direct.required = Object.keys(direct.properties).filter((key) => required.has(key));
  direct.additionalProperties = false;
  const hasDefs = Object.keys(defs).length > 0;
  const schema = paging === 'local'
    ? { type: 'object', oneOf: [direct, { type: 'object', required: ['mcpCursor'], properties: { mcpCursor: { type: 'string', minLength: 1, maxLength: 128 } }, additionalProperties: false }], ...(hasDefs ? { $defs: defs } : {}) }
    : { ...direct, ...(hasDefs ? { $defs: defs } : {}) };
  assertSchema(schema);
  return deepFreeze(schema);
}

const warningSchema = { type: 'object', required: ['code', 'message'], properties: { code: { type: 'string' }, message: { type: 'string' } }, additionalProperties: false };
const mcpObject = (extra, required = []) => ({ type: 'object', required, additionalProperties: false, properties: { close: { enum: ['closed', 'unconfirmed'] }, warnings: { type: 'array', items: { $ref: '#/$defs/Warning' } }, ...extra } });
const LIMIT_NAMES = ['rate-limit-login', 'rate-limit', 'timeout-ms', 'max-input-bytes', 'max-frame-bytes', 'max-soap-request', 'max-soap-response', 'xml-max-depth', 'xml-max-nodes',
  'snapshot-bytes', 'snapshot-ttl', 'max-refs', ...REF_LIMIT_NAMES, 'ref-ttl', 'max-service-message-bytes'];
const count = { type: 'integer', minimum: 0 };
/** Страница: `complete:true` — без курсора, `complete:false` — курсор обязателен (взаимоисключающие ветви). */
const pageSchemaFor = (mode) => {
  const common = { mode, start: count, end: count, total: count };
  return { oneOf: [
    { type: 'object', required: ['mode', 'start', 'end', 'total', 'complete'], additionalProperties: false, properties: { ...common, complete: { const: true } } },
    { type: 'object', required: ['mode', 'start', 'end', 'total', 'complete', 'cursor'], additionalProperties: false, properties: { ...common, complete: { const: false }, cursor: { type: 'string', minLength: 1 } } },
  ] };
};
const failureSchema = { type: 'object', required: ['error'], additionalProperties: false, properties: { error: { type: 'object', additionalProperties: false,
  required: ['code', 'phase', 'outcome', 'closeState', 'message'],
  properties: { code: { enum: CODES }, phase: { enum: ['validate', 'resolve', 'open', 'method', 'close', 'deliver'] }, outcome: { enum: ['not_sent', 'rejected', 'unknown', 'executed_unreadable', null] },
    closeState: { enum: ['not_attempted', 'closed', 'unconfirmed'] }, message: { type: 'string' }, reason: { enum: ['omit_field', 'internal_session_may_remain'] },
    limit: { type: 'object', required: ['name', 'max', 'actual'], additionalProperties: false, properties: { name: { enum: LIMIT_NAMES }, max: count, actual: count, atLeast: { const: true } } } } } } };

/**
 * `{name, response, resultName, resultField, significant, paging, rootKind, omit, replace}` → публичная схема выхода (корень `type:"object"`, `oneOf` ветвей).
 * Типовые правила опускания вычищаются из определений объявляющего типа и его наследников (применяются ко ВСЕМ вариантам); правила пути (`keyPaths`, источники `replace`) —
 * только по своему пути, на копиях определений (другое использование того же типа не затрагивается). У открывателей `Present` различает успех (ссылка обязательна) и
 * отказ (`mcp.outcome`, ссылки нет): отказ с присутствующим ключом сохраняет точные `Result`/`ErrorMessage`.
 */
export function buildOutputSchema({ name, response, resultName, resultField, significant, paging, rootKind, omit, replace, baseResult }) {
  const operation = { const: name };
  const branches = {};
  const base = resultName === null ? null : clone(schemaFor(response, 'output'));
  const defs = base === null ? {} : (base.$defs ?? {});
  let dataSchema = null;
  let okData = null;
  if (resultName !== null) {
    dataSchema = base.properties?.[resultName];
    if (dataSchema === undefined) throw new TypeError('схема ответа не содержит поле результата');
    for (const rule of KEY_FIELD_RULES) dropFromTypes(defs, dataSchema, new Set(withDerived(rule.declaringType)), rule.field.local);
    const names = { n: 0 };
    const editor = createPathEditor(defs, names);
    for (const item of omit.filter((entry) => entry.origin !== 'type')) {
      const segments = parsePointer(item.path);
      dataSchema = editor.edit(dataSchema, segments.slice(0, -1), (object, indexed, scope) => omitAtPath(object, segments.at(-1), indexed, scope));
    }
    okData = dataSchema;
    const okEditor = createPathEditor(defs, names);                 // свои копии: ветвь отказа остаётся без полей замен
    for (const { to } of replace) {
      const segments = parsePointer(to);
      okData = okEditor.edit(okData, segments.slice(0, -1), (object, indexed) => addProperty(object, segments.at(-1), indexed));
    }
    const present = (data, mcp) => ({ type: 'object', required: ['operation', 'data', 'mcp'], additionalProperties: false, properties: { operation, data, mcp } });
    branches.Present = replace.length === 0
      ? present(dataSchema, mcpObject({ outcome: { enum: ['rejected', 'unknown'] } }))
      : { oneOf: [present(okData, mcpObject({})), present(dataSchema, mcpObject({ outcome: { enum: ['rejected', 'unknown'] } }, ['outcome']))] };
    // У BaseResult и открывателя без ключа эта форма уже допустима. Для типа с обязательным Value нужна отдельная ветвь только для отказа.
    const record = resolveRef(dataSchema, defs);
    if (baseResult && record?.required?.includes('Value')) {
      const code = { oneOf: [{ type: 'integer', minimum: -2147483648, maximum: -1 }, { type: 'integer', minimum: 1, maximum: 2147483647 }] };
      const data = { type: 'object', additionalProperties: false, required: ['Result'], properties: { Result: code, ErrorMessage: { type: 'string' } } };
      branches.PartialRejection = present(data, mcpObject({ outcome: { const: 'rejected' } }, ['outcome', 'warnings']));
    }
  }
  for (const key of RESERVED) if (Object.hasOwn(defs, key)) throw new TypeError('имя типа WSDL совпадает с именем ветви выдачи');
  if (resultName === null || (!significant && resultField.min === 0)) {
    branches.Absent = { type: 'object', required: ['operation', 'mcp'], additionalProperties: false, properties: { operation, mcp: mcpObject({ dataState: { const: 'absent' } }, ['dataState']) } };
  }
  if (resultName !== null && significant) {
    // Единственное предупреждение — receipt_absent (константа кода): других у ветви без данных не бывает; `prefixItems` в подмножестве схем из schema.mjs не допускается, поэтому ровно один элемент.
    const warnings = { type: 'array', minItems: 1, maxItems: 1, items: { type: 'object', required: ['code', 'message'], additionalProperties: false, properties: { code: { const: 'receipt_absent' }, message: { type: 'string' } } } };
    branches.AbsentReceipt = { type: 'object', required: ['operation', 'mcp'], additionalProperties: false,
      properties: { operation, mcp: { ...mcpObject({ dataState: { const: 'absent' }, outcome: { const: 'unknown' }, warnings }, ['dataState', 'outcome', 'warnings']) } } };
  }
  if (paging === 'local') {
    const fragment = (data, mode) => ({ type: 'object', required: ['operation', 'data', 'mcp'], additionalProperties: false,
      properties: { operation, data, mcp: mcpObject({ page: pageSchemaFor(mode) }, ['page']) } });
    const text = (modes) => fragment({ type: 'string' }, { enum: modes });
    if (rootKind === 'array') {
      const items = itemsOf(dataSchema, defs);
      branches.FragmentItems = fragment({ type: 'array', ...(items === undefined ? {} : { items }) }, { const: 'items' });
      branches.FragmentText = text(['json-bytes']);
    } else branches.FragmentText = text(rootKind === 'string' ? ['utf8'] : rootKind === 'base64' ? ['base64'] : ['json-bytes']);
  }
  if (name === 'EventsSubscribe') {
    branches.Failure = clone(failureSchema);
    branches.Failure.properties.error.properties.code.enum.push('destination_not_allowed');
  } else branches.Failure = failureSchema;
  const refs = Object.keys(branches).map((key) => ({ $ref: `#/$defs/${key}` }));
  const schema = { type: 'object', oneOf: refs, $defs: { ...defs, ...branches, Warning: warningSchema } };
  assertSchema(schema);
  return deepFreeze(schema);
}
export function deepFreeze(value) {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) { Object.freeze(value); for (const child of Object.values(value)) deepFreeze(child); }
  return value;
}
