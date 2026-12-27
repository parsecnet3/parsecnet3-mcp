// Оснастка тестов записи по ключу редактирования (запись субъекта и SaveOrgUnit — карточка подразделения): семь НАСТОЯЩИХ операций на настоящих модулях ядра с Post-двойником и НАСТОЯЩИМ операторским сеансом S0
// и настоящими открывателями сеансов редактирования (editing-sessions-kit.ts). Независимые построители ожидаемого XML (expected-xml.ts, без кода из src/), синтетические значения. Службы нет: двойник.
import assert from 'node:assert/strict';
import type { JsonObject, SoapVersion } from '../../contracts/kernel.d.mts';
import { NS, XSI, el, envelope, serialize } from './expected-xml.ts';
import type { ExpectedNode } from './expected-xml.ts';
import type { RigReply } from './session-kit.ts';
import type { WorldOptions } from './editing-sessions-kit.ts';
import { EDIT_KEYS, KINDS, NIL_GUID, OBJECT_ID, bodyAt, closeEditReply, errorOf, openEditReply, opOf, outcomeOf, sessionCloseReply, world, xmlReply } from './editing-sessions-kit.ts';

export { EDIT_KEYS, KINDS, NIL_GUID, OBJECT_ID, NS, XSI, bodyAt, closeEditReply, errorOf, openEditReply, outcomeOf, sessionCloseReply, world, xmlReply };
export const XS = 'http://www.w3.org/2001/XMLSchema';
export const G = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
/** Канонический base64 БАЙТОВ (независимо от кодека испытуемого кода). */
export const b64 = (bytes: Uint8Array | readonly number[]): string => Buffer.from(bytes).toString('base64');

/** Семь операций: вид сеанса редактирования, расходует ли ссылку подтверждённый Result=0 (consume — по PDF) и операция реестра. */
export const EDIT_WRITES = Object.freeze({
  SavePerson: Object.freeze({ def: KINDS.person, consume: true, op: opOf('SavePerson') }),
  SetPersonPhoto: Object.freeze({ def: KINDS.person, consume: true, op: opOf('SetPersonPhoto') }),
  SetPersonOrgUnit: Object.freeze({ def: KINDS.person, consume: true, op: opOf('SetPersonOrgUnit') }),
  SetPersonWorktimeSchedule: Object.freeze({ def: KINDS.person, consume: false, op: opOf('SetPersonWorktimeSchedule') }),
  SetPersonExtraFieldValue: Object.freeze({ def: KINDS.person, consume: false, op: opOf('SetPersonExtraFieldValue') }),
  SetPersonExtraFieldValues: Object.freeze({ def: KINDS.person, consume: false, op: opOf('SetPersonExtraFieldValues') }),
  SaveOrgUnit: Object.freeze({ def: KINDS.org, consume: true, op: opOf('SaveOrgUnit') }),
});
export const EDIT_WRITE_NAMES = Object.freeze(Object.keys(EDIT_WRITES));

/** Узел текстового поля (undefined — поле пропущено, null в списке детей отфильтровывается). */
export const tx = (name: string, text: string | undefined): ExpectedNode | null => (text === undefined ? null : el(name, {}, text));
/** Узел записи с необязательным xsi:type (как у кодека ядра: `xmlns:i` и `i:type` на самом элементе). */
export const rec = (name: string, children: readonly (ExpectedNode | null)[], type?: string): ExpectedNode => el(name, type === undefined ? {} : { 'xmlns:i': XSI, 'i:type': type }, ...children.filter((child): child is ExpectedNode => child !== null));
export const nil = (name: string): ExpectedNode => el(name, { 'xmlns:i': XSI, 'i:nil': 'true' });
/** Готовая разметка (ожидание, построенное тестом вручную): не экранируется и не разбирается. */
export const raw = (xml: string): { raw: string } => ({ raw: xml });
/** Ожидаемое тело POST операции: ключ редактирования ПЕРВЫМ полем (sessionID нет), далее узлы полей в порядке WSDL. */
/** Узел ожидаемого тела: дерево, готовая разметка (`raw`) или пропуск (`null`). */
export type BodyNode = (ExpectedNode & { raw?: undefined }) | { raw: string };
export function expectedBody(version: SoapVersion, name: keyof typeof EDIT_WRITES, nodes: readonly (BodyNode | null)[], key: string = EDIT_KEYS.first): string {
  const def = EDIT_WRITES[name].def;
  const inner = nodes.filter((node): node is BodyNode => node !== null).map((node) => (node.raw === undefined ? serialize(node) : node.raw)).join('');
  return envelope({ version, body: `<${name} xmlns="${NS}"><${def.wireKey}>${key}</${def.wireKey}>${inner}</${name}>` });
}

/** Ответ потребителя: BaseResult с кодом (ErrorMessage — необязательно); `raw` — произвольное содержимое элемента результата. */
export function consumerReply(name: string, { result = 0, message, version = '1.1', raw, whole, type }: { result?: number | string; message?: string | undefined; version?: SoapVersion; raw?: string | undefined; whole?: string | undefined; type?: string | undefined } = {}) {
  const attrs = type === undefined ? '' : ` xmlns:i="${XSI}" i:type="${type}"`;
  const inner = raw ?? `<Result>${result}</Result>${message === undefined ? '' : `<ErrorMessage>${message}</ErrorMessage>`}`;
  return xmlReply(name, whole ?? `<${name}Result${attrs}>${inner}</${name}Result>`, version);
}

/**
 * Мир одного вызова: операторский сеанс S0 и настоящий открыватель сеанса редактирования выдали ссылку редактирования нужного вида; `call(args)` вызывает операцию записи с этой ссылкой.
 * `replies` — ответы службы ПОСЛЕ открытия (по одному на POST); `before` — число POST до вызова (вход и открытие); `alive()` — действует ли ссылка локально.
 */
export async function prepare(name: keyof typeof EDIT_WRITES, { version = '1.1', replies = [], ...rig }: { version?: SoapVersion; replies?: readonly RigReply[] } & Omit<WorldOptions, 'version' | 'replies'> = {}) {
  const { def, op, consume } = EDIT_WRITES[name];
  const w = await world({ version, replies: [openEditReply(def.open, { version }), ...replies], ...rig });
  const ref = await w.editRef(def);
  const alive = () => { try { w.kit.refs.resolve(ref, def.kind); return true; } catch { return false; } };
  const before = w.kit.calls.length;
  return {
    w, def, op, ref, consume, name, before, alive,
    call: (args: JsonObject = {}) => w.kit.run(op, { [def.refArg]: ref, ...args }),
    /** Сколько POST ушло после подготовки (вход и открытие не считаются). */
    sent: () => w.kit.calls.length - before,
    /** Тело i-го POST после подготовки. */
    body: (index = 0) => bodyAt(w.kit, before + index),
    request: (index = 0) => w.kit.calls[before + index]!.request,   // `!`: индекс POST задаёт тест
  };
}

/** Минимальные допустимые аргументы (кроме ссылки) и ожидаемые узлы тела каждой операции. */
export const MINIMAL = Object.freeze({
  SavePerson: { args: { person: { ID: G(0x11) } }, nodes: () => [rec('person', [tx('ID', G(0x11))])] },
  SetPersonPhoto: { args: { photoByteArray: 'AQID' }, nodes: () => [tx('photoByteArray', 'AQID')] },
  SetPersonOrgUnit: { args: { orgUnitID: G(0x21) }, nodes: () => [tx('orgUnitID', G(0x21))] },
  SetPersonWorktimeSchedule: { args: { scheduleID: G(0x31) }, nodes: () => [tx('scheduleID', G(0x31))] },
  SetPersonExtraFieldValue: { args: { templateID: G(0x41), value: { type: 'xs:string', lexical: 'valid value' } }, nodes: () => [tx('templateID', G(0x41)), el('value', { 'xmlns:i': XSI, 'xmlns:xs': XS, 'i:type': 'xs:string' }, 'valid value')] },
  SetPersonExtraFieldValues: { args: { values: [{ TEMPLATE_ID: G(0x41), VALUE: { lexical: 'v' } }] }, nodes: () => [el('values', {}, el('ExtraFieldValue', {}, el('TEMPLATE_ID', {}, G(0x41)), el('VALUE', {}, 'v')))] },
  SaveOrgUnit: { args: { orgUnit: { ID: G(0x51) } }, nodes: () => [rec('orgUnit', [tx('ID', G(0x51))])] },
});

/** Проверка: все кадры без данных-ключей — общий помощник утечек вынесен в тесты (leak-detect.ts). */
export const noKeys = (text: string, keys: readonly string[] = Object.values(EDIT_KEYS)): void => { for (const key of keys) assert.ok(!text.toLowerCase().includes(key.toLowerCase()), `ключ ${key.slice(0, 8)}… выдан`); };
