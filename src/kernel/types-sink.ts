// Вспомогательный модуль types.ts: приёмник событий кодировщика (open/text/close) и сборщик WireNode. Не экспортируется из index.ts.
// Экспорты: createNodeSink.
// Потребляет: types-errors.ts; QName, WireNode (contracts/kernel.d.mts, типы). Кодировщик типов пишет в приёмник, а не строит дерево сам: SOAP-писатель (soap-serialize.ts) подставляет свой приёмник и считает байты, узлы и глубину по фактически
// выпускаемому XML ДО материализации; сборщик ниже даёт WireNode для прямых вызовов `encodeFields` и считает элементы, атрибуты и непустые текстовые участки (объявления xmlns ему неизвестны).

import type { QName, WireNode } from '../../contracts/kernel.d.mts';
import { limitError } from './types-errors.ts';

/** Атрибут события `open`: значение — строка либо QName (его префикс назначает писатель). */
export interface SinkAttr { readonly name: QName; readonly value: string | QName }
/** Приёмник событий кодировщика: открыть элемент, текст, закрыть элемент. */
export interface Sink {
  open(name: QName, attrs: readonly SinkAttr[]): void;
  text(value: string): void;
  close(): void;
}
/** Сборщик WireNode: приёмник и собранные корни. */
export interface NodeSink extends Sink { nodes(): readonly WireNode[] }
/** Пределы сборщика WireNode; `baseDepth` по умолчанию 0. */
export interface SinkLimits { readonly maxDepth: number; readonly maxNodes: number; readonly baseDepth?: number }
/** Открытый элемент сборщика: содержимое растёт, `lastText` — последний участок содержимого текстовый. */
interface OpenElement { name: QName; attrs: readonly SinkAttr[]; content: (string | WireNode)[]; lastText: boolean }

const DEFAULT_LIMITS = Object.freeze({ maxDepth: 64, maxNodes: 100000, baseDepth: 0 });
const isCount = (value: number, min: number): boolean => Number.isSafeInteger(value) && value >= min;

function checkLimits(limits: SinkLimits): { maxDepth: number; maxNodes: number; baseDepth: number } {
  const { maxDepth, maxNodes, baseDepth = 0 } = limits;
  if (!isCount(maxDepth, 1) || !isCount(maxNodes, 0) || !isCount(baseDepth, 0)) throw new TypeError('encodeFields: пределы {maxDepth, maxNodes, baseDepth}');
  return { maxDepth, maxNodes, baseDepth };
}

/** Сборщик WireNode: каждый `open`, атрибут и новый текстовый участок списываются из бюджета до создания объекта. */
export function createNodeSink(limits: SinkLimits = DEFAULT_LIMITS): NodeSink {
  const { maxDepth, maxNodes, baseDepth } = checkLimits(limits);
  const roots: WireNode[] = [];
  const stack: OpenElement[] = [];
  let nodes = 0;
  const spend = (count: number): void => {
    if (nodes + count > maxNodes) throw limitError('xml_nodes_limit', 'xml-max-nodes', maxNodes, nodes + count);
    nodes += count;
  };
  return {
    open(name, attrs) {
      if (baseDepth + stack.length + 1 > maxDepth) throw limitError('xml_depth_limit', 'xml-max-depth', maxDepth, baseDepth + stack.length + 1);
      spend(1 + attrs.length);
      if (stack.length > 0) (stack[stack.length - 1] as OpenElement).lastText = false;
      stack.push({ name, attrs: Object.freeze([...attrs]), content: [], lastText: false });
    },
    text(value) {
      if (value === '') return;
      const top = stack[stack.length - 1] as OpenElement;
      if (!top.lastText) spend(1);
      const last = top.content.length - 1;
      if (top.lastText) (top.content as string[])[last] += value;
      else top.content.push(value);
      top.lastText = true;
    },
    close() {
      const top = stack.pop() as OpenElement;
      const node = Object.freeze({ name: top.name, attrs: top.attrs, content: Object.freeze(top.content) });
      if (stack.length === 0) roots.push(node);
      else {
        const parent = stack[stack.length - 1] as OpenElement;
        parent.content.push(node);
        parent.lastText = false;
      }
    },
    nodes: () => Object.freeze(roots),
  };
}
