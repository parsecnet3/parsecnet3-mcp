// Тестовая оснастка: НЕЗАВИСИМЫЙ построитель ожидаемого XML для тестов ядра. Не импортирует код из src/ (ни сериализатор испытуемого кода,
// ни кодеки): собственное экранирование и сборка, чтобы ожидание не повторяло ошибку реализации. Формат — как у принятых тестов
// (объявление XML, префикс конверта задаётся параметром `prefix`, по умолчанию `s`; у GetVersion — `soap`; пространство службы по умолчанию;
// элементы без содержимого — самозакрывающиеся).
//
//   const body = request({ version: '1.1', method: 'GetHolidays', fields: [['sessionID', 'ad42…']] });
// Построитель не ссылается ни на какие модули (проверяет test/helper-expected-xml.test.ts), поэтому версия SOAP описана здесь, а не взята из контракта.
type SoapVersion = '1.1' | '1.2';

export const NS = 'http://parsec.ru/Parsec3IntergationService';
export const XSI = 'http://www.w3.org/2001/XMLSchema-instance';
export const ENVELOPE_NS = Object.freeze({ '1.1': 'http://schemas.xmlsoap.org/soap/envelope/', '1.2': 'http://www.w3.org/2003/05/soap-envelope' });

/** Узел дерева ожидания: тег, атрибуты и дети (строки — текст). */
export type ExpectedNode = { tag: string; attrs: Record<string, string>; children: (string | ExpectedNode)[] };
/** Значение поля запроса: текст (строка, число, boolean), `null` (`xsi:nil`), `undefined` (поле пропущено), вложенные поля или готовый узел. */
export type FieldValue = string | number | boolean | null | undefined | ExpectedNode | readonly FieldEntry[];
export type FieldEntry = readonly [name: string, value: FieldValue];

/** Текст: `& < >` и CR. Остальное — как есть (UTF-8 кодирует тест). */
export function escapeText(value: unknown): string {
  let out = '';
  for (const ch of String(value)) out += ch === '&' ? '&amp;' : ch === '<' ? '&lt;' : ch === '>' ? '&gt;' : ch === '\r' ? '&#13;' : ch;
  return out;
}
/** Значение атрибута в двойных кавычках: дополнительно кавычка, табуляция и переводы строк. */
export function escapeAttr(value: unknown): string {
  let out = '';
  for (const ch of String(value)) out += ch === '"' ? '&quot;' : ch === '\t' ? '&#9;' : ch === '\n' ? '&#10;' : escapeText(ch);
  return out;
}

/** Узел дерева ожидания. Дети: строки (текст) и узлы. */
export function el(tag: string, attrs: Record<string, string> = {}, ...children: (string | ExpectedNode)[]): ExpectedNode {
  return { tag, attrs, children };
}
export function serialize(node: string | ExpectedNode): string {
  if (typeof node === 'string') return escapeText(node);
  const attrs = Object.entries(node.attrs).map(([k, v]) => ` ${k}="${escapeAttr(v)}"`).join('');
  const kids = node.children.filter((child) => child !== '');
  return kids.length === 0 ? `<${node.tag}${attrs}/>` : `<${node.tag}${attrs}>${kids.map(serialize).join('')}</${node.tag}>`;
}

/**
 * Поле запроса: [имя, значение]; значение — строка/число/boolean (текст), null → `xsi:nil="true"`, undefined — поле пропущено,
 * массив — вложенные поля [[имя, значение], …], узел `el(...)` — как есть.
 */
function field([name, value]: FieldEntry): string {
  if (value === undefined) return '';
  if (value === null) return serialize(el(name, { 'xmlns:i': XSI, 'i:nil': 'true' }));
  if (Array.isArray(value)) return value.length ? `<${name}>${value.map(field).join('')}</${name}>` : `<${name}/>`;
  // `as`: массив отсечён строкой выше (Array.isArray не сужает readonly-массивы), остаётся узел.
  if (typeof value === 'object') return serialize(el(name, {}, value as ExpectedNode));
  return serialize(el(name, {}, String(value)));
}

/** Поля WSDL в лексическом представлении golden, без обёртки метода. */
export const serializeFields = (fields: readonly FieldEntry[]): string => fields.map(field).join('');

/** SOAP-конверт: объявление XML, префикс (по умолчанию `s`), один Body; Header (необязательно) строится по строке разметки, заданной тестом. */
export function envelope({ version = '1.1', body, header, prefix = 's' }: { version?: SoapVersion; body: string; header?: string | undefined; prefix?: string | undefined }): string {
  const p = prefix;
  return `<?xml version="1.0" encoding="utf-8"?><${p}:Envelope xmlns:${p}="${ENVELOPE_NS[version]}">${header ? `<${p}:Header>${header}</${p}:Header>` : ''}<${p}:Body>${body}</${p}:Body></${p}:Envelope>`;
}
/** Ожидаемое тело запроса операции: `<Метод xmlns="ns">поля</Метод>`; поле без содержимого — самозакрывающееся. */
export function request({ version = '1.1', method, fields = [], ns = NS, header, prefix }: { version?: SoapVersion; method: string; fields?: readonly FieldEntry[] | undefined; ns?: string; header?: string | undefined; prefix?: string | undefined }): string {
  const inner = fields.map(field).join('');
  const open = `<${method} xmlns="${escapeAttr(ns)}"`;
  return envelope({ version, header, prefix, body: inner === '' ? `${open}/>` : `${open}>${inner}</${method}>` });
}
/** Ответ службы (для макета): `<МетодResponse xmlns="ns">содержимое</МетодResponse>`; содержимое — готовая разметка теста. */
export function response({ version = '1.1', method, contents = '', ns = NS, prefix }: { version?: SoapVersion; method: string; contents?: string; ns?: string; prefix?: string | undefined }): string {
  return envelope({ version, prefix, body: `<${method}Response xmlns="${escapeAttr(ns)}">${contents}</${method}Response>` });
}
/** SOAP Fault нужной версии со служебным текстом-маркером (тесты проверяют, что маркер не выдаётся). */
export function fault({ version = '1.1', text = 'SYNTHETIC-FAULT', prefix = 's', detail }: { version?: SoapVersion; text?: string; prefix?: string; detail?: string | undefined }): string {
  const extra = detail === undefined ? '' : version === '1.1' ? `<detail>${escapeText(detail)}</detail>` : `<${prefix}:Detail>${escapeText(detail)}</${prefix}:Detail>`;
  const body = version === '1.1'
    ? `<${prefix}:Fault><faultcode>${prefix}:Server</faultcode><faultstring>${escapeText(text)}</faultstring>${extra}</${prefix}:Fault>`
    : `<${prefix}:Fault><${prefix}:Code><${prefix}:Value>${prefix}:Receiver</${prefix}:Value></${prefix}:Code><${prefix}:Reason><${prefix}:Text xml:lang="en">${escapeText(text)}</${prefix}:Text></${prefix}:Reason>${extra}</${prefix}:Fault>`;
  return envelope({ version, body, prefix });
}
/** Ожидаемые транспортные заголовки (только установленное спецификацией §4: тип содержимого и SOAPAction; параметры типа тест задаёт сам). */
export function expectedHeaders({ version = '1.1', method, ns = NS }: { version?: SoapVersion; method: string; ns?: string }): { mediaType: string; soapAction: string | null; actionParameter: string | null } {
  const action = `${ns}/${method}`;
  return version === '1.1'
    ? { mediaType: 'text/xml', soapAction: `"${action}"`, actionParameter: null }
    : { mediaType: 'application/soap+xml', soapAction: null, actionParameter: action };
}
