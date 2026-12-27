// Вспомогательный файл operation.ts: разбор квитанции операции (`inspectReceipt`) и частичного Open (`inspectOpen`).
// Экспорты: createInspectors.
// Потребляет: ReceiptState, OpenInspection, XmlNode (contracts/kernel.d.mts); xml.ts (resolveQName); types.ts (наследование и лексика); shared.ts (createKeyProof).
// Квитанция читается прямо из дерева ответа по QName и правилам XSD и НЕ зависит от качества соседних полей: повреждённое значение не отменяет положительной квитанции.
// Доказательством служат только сами узлы: единственный элемент по QName, не nil, без посторонних атрибутов (допустим только `xsi:type` нужного типа), содержимое — один текст;
// пробелы по XSD (пробел, табуляция, CR, LF), а не JS `trim`. Различаются: `absent_result` (корректный ответ без необязательного `…Result`), `unknown` (повреждённая квитанция:
// nil или отсутствие у обязательного результата, нечитаемый/неоднозначный код, посторонние атрибуты), корректная пустая обёртка void (`confirmed`) и отказ `rejected`.
// Ключ открывателя ищется по `lifecycle.receiptPath` и принимается, только если он ЕДИНСТВЕНЕН на каждом шаге пути, не nil и является каноническим xs:guid; ошибка соседнего
// поля (разбор всего ответа) ключ не отменяет — тогда качество Value `partial`, а доказательство остаётся.

import type { FieldDecl, OpenInspection, Parsed, QName, ReceiptState, ResultPolicy, ValueReceiptCheck, XmlAttr, XmlNode } from '../../contracts/kernel.d.mts';
import { resolveQName } from './xml.ts';
import { createKeyProof } from './shared.ts';
import { declOf, fieldsOfDecl, parsePointer } from './operation-keys.ts';
import { acceptsExplicitLexical, isDerivedType, normalizeExplicitWhitespace } from './types.ts';
import { KEY_FIELD_RULES } from './wsdl-types.ts';

const XSI = 'http://www.w3.org/2001/XMLSchema-instance';
const XS = 'http://www.w3.org/2001/XMLSchema';
const MS = 'http://microsoft.com/wsdl/types/';
const INT_RE = /^[+-]?\d+$/;
const GUID_RE = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
const MIN_DISCARDED_KEY_LENGTH = 12;  // нижняя граница для длинного ключа в стороже отражения; GUID заведомо длиннее
const XML_SPACE = /^[ \t\r\n]+|[ \t\r\n]+$/g;
/** Достоверный отказ: код и отдельно проверенное сообщение (`salvageRejection`). */
interface Rejection { readonly code: number; readonly message?: string; readonly messageNormalized: string | undefined; readonly messageKeyCandidates: string[] }

const sameName = (a: QName, b: QName): boolean => a.uri === b.uri && a.local === b.local;
const xmlTrim = (text: string): string => text.replace(XML_SPACE, '');
const elements = (node: XmlNode): XmlNode[] => node.content.filter((child): child is XmlNode => typeof child !== 'string');
const byName = (node: XmlNode, name: QName): XmlNode[] => elements(node).filter((child) => child.name.local === name.local && child.name.uri === name.uri);
const textOf = (node: XmlNode): string | null => (node.content.every((child) => typeof child === 'string') ? node.content.join('') : null);

const nilAttr = (node: XmlNode): XmlAttr | undefined => node.attrs.find((attr) => attr.name.uri === XSI && attr.name.local === 'nil');
/** `xsi:nil` в истинной форме (true/1); значение, не являющееся xs:boolean, — повреждение (null). */
function isNil(node: XmlNode): boolean | null {
  const attr = nilAttr(node);
  if (attr === undefined) return false;
  const value = xmlTrim(attr.value);
  return value === 'true' || value === '1' ? true : value === 'false' || value === '0' ? false : null;
}
/**
 * Атрибуты узла допустимы: только `xsi:nil` (ложный) и совместимый `xsi:type`. У контейнера тип отдельно проверяется в effectiveType.
 * `xsi:nil` допустим лишь на nillable позиции (`nillable`): на не-nillable присутствие атрибута (в том числе `false`) — повреждение, как при полном разборе ответа.
 */
function attrsOk(node: XmlNode, declared: QName | undefined, nillable = false): boolean {
  return node.attrs.every((attr) => {
    if (attr.name.uri !== XSI) return false;
    if (attr.name.local === 'nil') return nillable && isNil(node) === false;
    if (attr.name.local !== 'type') return false;
    if (declared === undefined) return true;
    try {
      const actual = resolveQName(node, xmlTrim(attr.value));
      if (!isDerivedType(actual, declared, declOf)) return false;
      const text = textOf(node);
      if (text === null) return false;
      // `as`: перечисление есть только у простого типа; у записи и массива поля нет (undefined).
      return acceptsExplicitLexical(actual, text, undefined, (declOf(actual) as { readonly enumeration?: readonly string[] } | undefined)?.enumeration);
    } catch { return false; }
  });
}
/** Скалярный элемент: не nil, допустимые атрибуты, только текст; возвращает текст без XML-пробелов либо null. */
function scalar(node: XmlNode, declared: QName | undefined, nillable = false): string | null {
  if (isNil(node) !== false || !attrsOk(node, declared, nillable)) return null;
  const text = textOf(node);
  return text === null ? null : xmlTrim(text);
}
const intOf = (node: XmlNode, nillable = false): number | null => { const text = scalar(node, { uri: XS, local: 'int' }, nillable); return text !== null && INT_RE.test(text) && Number(text) >= -2147483648 && Number(text) <= 2147483647 ? Number(text) : null; };
/** Корректная пустая обёртка void: без атрибутов, без элементов, только XML-пробелы. */
const isEmptyWrapper = (node: XmlNode): boolean => node.attrs.length === 0 && elements(node).length === 0 && node.content.every((child) => typeof child !== 'string' || xmlTrim(child) === '');

/** Во внешней обёртке ответа (…Response) непосредственно допустимы только XML-пробелы; содержимое соседних полей здесь не проверяется. */
const wrapperTextBad = (node: XmlNode): boolean => node.content.some((child) => typeof child === 'string' && xmlTrim(child) !== '');
const wrapperShapeBad = (node: XmlNode, field: FieldDecl): boolean => node.attrs.length !== 0 || elements(node).some((child) => !sameName(child.name, field.name));

/** Непроверенные кандидаты из отбрасываемой части отказа нужны только для проверки эха в ErrorMessage. */
function discardedKeyCandidates(node: XmlNode, uri: string, keyPaths: readonly (readonly string[])[]): string[] {
  const candidates = new Set<string>();
  const visit = (item: XmlNode, paths: readonly (readonly string[])[]): void => {
    for (const child of elements(item)) {
      const next = child.name.uri === uri ? paths.filter(([head]) => head === child.name.local).map((parts) => parts.slice(1)) : [];
      // При неполном разборе нельзя доверять типу родителя. Берём известный QName ключевого поля даже в повреждённой записи.
      if (next.some((parts) => parts.length === 0) || KEY_FIELD_RULES.some((rule) => sameName(rule.field, child.name))) {
        const text = xmlTrim(textOf(child) ?? '');
        if (text.length >= MIN_DISCARDED_KEY_LENGTH) candidates.add(text);
      }
      visit(child, next);
    }
  };
  visit(node, keyPaths);
  return [...candidates];
}

/**
 * Эффективный тип узла-контейнера: без `xsi:type` — объявленный; с `xsi:type` — QName объявленного типа либо его потомка по иерархии XSD/WSDL
 * (чужой, неизвестный или неразрешаемый тип — повреждение: null). Без объявленного типа (неизвестного библиотеке) `xsi:type` недопустим.
 */
function effectiveType(node: XmlNode, declared: QName | undefined): QName | false | null {
  const attr = node.attrs.find((item) => item.name.uri === XSI && item.name.local === 'type');
  if (attr === undefined) return declared ?? false;
  let name: QName;
  try { name = resolveQName(node, xmlTrim(attr.value)); } catch { return null; }
  return declared !== undefined && isDerivedType(name, declared, declOf) ? name : null;
}
/** Контейнер на узле квитанции/пути: не nil, только `xsi:nil`(ложный)/`xsi:type` и допустимый эффективный тип; возвращает его (false — тип не задан), null — повреждение. */
function container(node: XmlNode, declared: QName | undefined, nillable = false): QName | false | null {
  if (isNil(node) !== false || !attrsOk(node, undefined, nillable)) return null;
  // В контейнере с содержимым из элементов непосредственно допустимы только XML-пробелы: посторонний текст рядом с полями — повреждённая квитанция.
  if (node.content.some((child) => typeof child === 'string' && xmlTrim(child) !== '')) return null;
  return effectiveType(node, declared);
}

/**
 * `{resultField, policy, significant, receiptPath, parse, keyPaths}` → `{inspectReceipt, inspectOpen, strictCode, salvageRejection}`. `resultField` — привязанное поле `…Result` обёртки (или null у void);
 * `parse(node)` — разбор ответа (для качества `Value` у открывателей и пригодности результата у значимой операции с политикой `value`). `strictCode(node)` — валидный код
 * `ContinueSession` (xs:int без атрибутов и nil) либо null: так допустимый неизвестный код отличается от повреждённой квитанции.
 */
export function createInspectors({ resultField, policy, significant, requireValueCheck = false, receiptPath, parse, keyPaths = [] }: {
  readonly resultField: FieldDecl | null; readonly policy: ResultPolicy; readonly significant: boolean; readonly requireValueCheck?: boolean;
  readonly receiptPath: string | undefined; readonly parse: (node: XmlNode) => Parsed; readonly keyPaths?: readonly string[];
}): {
  inspectReceipt: (node: XmlNode, valueCheck?: ValueReceiptCheck) => ReceiptState;
  inspectOpen: (node: XmlNode) => OpenInspection;
  strictCode: (node: XmlNode) => number | null;
  salvageRejection: (node: XmlNode) => Rejection | null;
} {
  const keySegments = keyPaths.map(parsePointer);
  function resultElement(node: XmlNode): XmlNode | null {
    if (resultField === null) return null;
    const matches = byName(node, resultField.name);
    return matches.length === 1 ? matches[0]! : null;   // `!`: ровно один элемент
  }
  function inspectReceipt(node: XmlNode, valueCheck?: ValueReceiptCheck): ReceiptState {
    if (policy === 'emptyReceipt') return isEmptyWrapper(node) ? 'confirmed' : 'unknown';
    if (wrapperTextBad(node)) return 'unknown';       // посторонний текст непосредственно во внешней обёртке …Response — до извлечения кода
    if (resultField === null) return 'none';
    // У результата с кодом и у значимых операций внешняя обёртка проверяется ДО классификации кода и отдельно от Value: лишний атрибут (в том числе xsi:nil) или элемент
    // …Response означает повреждённую квитанцию (`unknown`, ссылка жива), даже если внутри читается код.
    if ((policy === 'baseResult' || significant || receiptPath !== undefined) && wrapperShapeBad(node, resultField)) return 'unknown';
    const matches = byName(node, resultField.name);
    if (matches.length > 1) return 'unknown';
    const missing = significant ? 'absent_result' : 'none';
    if (matches.length === 0) return resultField.min >= 1 ? (significant ? 'unknown' : 'none') : missing;
    const [element] = matches as [XmlNode, ...XmlNode[]];   // `as`: один элемент — совпадений не 0 и не больше одного (проверено выше)
    const nil = isNil(element);
    if (nil === null) return 'unknown';
    if (nil) return resultField.nillable ? missing : 'unknown';
    if (policy === 'value') {
      if (!significant) return 'none';
      try {
        const parsed = parse(node);
        return requireValueCheck && valueCheck?.(parsed.data) !== true ? 'unknown' : 'confirmed';
      } catch { return 'unknown'; }
    }
    if (policy === 'continueCode') {
      // `xsi:nil` на не-nillable коде (в том числе ложный) — повреждённая квитанция: проверяется здесь, ДО подтверждения, как при полном разборе ответа.
      const code = intOf(element, resultField.nillable);
      if (code !== 0 && code !== -1) return 'unknown';
      // Подтверждение (и продление срока ссылки) — только по ВСЕЙ обёртке: посторонние элементы и атрибуты, повтор элемента отвергаются полным разбором по WSDL ДО подтверждения.
      try { parse(node); } catch { return 'unknown'; }
      return code === 0 ? 'confirmed' : 'rejected';
    }
    const code = readResultCode(element);
    return code === null ? 'unknown' : code === 0 ? 'confirmed' : 'rejected';
  }

  /** Контейнер результата и тип (объявленный либо совместимый производный) проверяются ДО чтения кода. */
  function readResultCode(element: XmlNode): number | null {
    const effective = container(element, resultField!.type, resultField!.nillable);   // `!`: вызывается только при заданном поле результата
    if (effective === null) return null;
    const codes = byName(element, { uri: resultField!.name.uri, local: 'Result' });
    const resultDecl = effective === false ? undefined : declOf(effective);
    const codeField = resultDecl?.kind === 'record' ? fieldsOfDecl(resultDecl).find((item) => item.name.local === 'Result' && item.name.uri === resultField!.name.uri) : undefined;
    return codes.length === 1 ? intOf(codes[0]!, codeField?.nillable === true) : null;   // `!`: ровно один элемент
  }

  /**
   * Ключ по пути результата: единственный элемент на каждом шаге, не nil, допустимый эффективный тип КАЖДОГО узла пути по объявлению WSDL (в том числе производный),
   * лист — канонический xs:guid (пробелы по XSD) объявленного типа; иначе null. Соседние поля на доказательство не влияют.
   */
  function findKey(node: XmlNode): string | null {
    if (resultField === null || receiptPath === undefined || wrapperTextBad(node)) return null;
    const result = resultElement(node);
    if (result === null) return null;
    let type = container(result, resultField.type, resultField.nillable);
    if (type === null) return null;
    let decl = type === false ? undefined : declOf(type);
    let current = result;
    const parts = receiptPath.slice(1).split('/');
    for (const [index, part] of parts.entries()) {
      const declared = decl?.kind === 'record' ? fieldsOfDecl(decl).find((item) => item.name.local === part && item.name.uri === resultField.name.uri) : undefined;
      if (decl?.kind === 'record' && declared === undefined) return null;      // пути нет в объявлении типа
      const next = byName(current, { uri: resultField.name.uri, local: part });
      if (next.length !== 1) return null;
      [current] = next as [XmlNode];   // `as`: ровно один элемент (проверено выше)
      if (index === parts.length - 1) {
        const text = scalar(current, declared?.type ?? { uri: MS, local: 'guid' }, declared?.nillable === true);
        return text !== null && GUID_RE.test(text) ? text : null;
      }
      type = container(current, declared?.type, declared?.nillable === true);
      if (type === null) return null;
      decl = type === false ? undefined : declOf(type);
    }
    return null;
  }

  function inspectOpen(node: XmlNode): OpenInspection {
    const receipt = inspectReceipt(node);
    const key = findKey(node);
    let quality: OpenInspection['valueQuality'];
    try { parse(node); quality = 'complete'; } catch { quality = key === null ? 'unusable' : 'partial'; }
    return { receipt, valueQuality: quality, keyProof: key === null ? null : createKeyProof(key) };
  }
  /**
   * для достоверного отказа читаются Result и отдельно ErrorMessage (единственный элемент, только текст, допустимый xsi:type); прочие поля в данные не попадают.
   */
  function salvageRejection(node: XmlNode): Rejection | null {
    if (policy !== 'baseResult' || resultField === null || wrapperTextBad(node) || wrapperShapeBad(node, resultField)) return null;
    const element = resultElement(node);
    const code = element === null ? null : readResultCode(element);
    if (code === null || code === 0) return null;
    // `!`: код прочитан только из найденного элемента результата; поле результата задано (проверено в начале).
    const messages = byName(element!, { uri: resultField.name.uri, local: 'ErrorMessage' });
    let message: string | undefined;
    let messageNormalized: string | undefined;
    const [item] = messages as [XmlNode, ...XmlNode[]];   // `as`: элемент читается только при messages.length === 1
    if (messages.length === 1 && isNil(item) === false && attrsOk(item, { uri: XS, local: 'string' })) {
      message = textOf(item) ?? undefined;
      const attr = item.attrs.find(({ name }) => name.uri === XSI && name.local === 'type');
      if (message !== undefined && attr !== undefined) {
        const normalized = normalizeExplicitWhitespace(resolveQName(item, xmlTrim(attr.value)), message);
        if (normalized !== message) messageNormalized = normalized;
      }
    }
    const messageKeyCandidates = message === undefined ? [] : discardedKeyCandidates(element!, resultField.name.uri, keySegments);
    return { code, ...(message === undefined ? {} : { message }), messageNormalized, messageKeyCandidates };
  }
  // Посторонний текст непосредственно во внешней обёртке — код не читается: иначе число из повреждённой обёртки выдавалось бы как unknown_code.
  const strictCode = (node: XmlNode): number | null => { if (wrapperTextBad(node)) return null; const element = resultElement(node); return element === null ? null : intOf(element, resultField!.nillable); };   // `!`: элемент найден ⇒ поле результата задано
  return { inspectReceipt, inspectOpen, strictCode, salvageRejection };
}
