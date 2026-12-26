// Вспомогательный модуль types.mjs: приёмник событий кодировщика (open/text/close) и сборщик WireNode. Не экспортируется из index.mjs.
// Экспорты: createNodeSink.
// Потребляет: types-errors.mjs. Кодировщик типов пишет в приёмник, а не строит дерево сам: SOAP-писатель (soap-serialize.mjs) подставляет свой приёмник и считает байты, узлы и глубину по фактически
// выпускаемому XML ДО материализации; сборщик ниже даёт WireNode для прямых вызовов `encodeFields` и считает элементы, атрибуты и непустые текстовые участки (объявления xmlns ему неизвестны).

import { limitError } from './types-errors.mjs';

const DEFAULT_LIMITS = Object.freeze({ maxDepth: 64, maxNodes: 100000, baseDepth: 0 });
const isCount = (value, min) => Number.isSafeInteger(value) && value >= min;

function checkLimits(limits) {
  const { maxDepth, maxNodes, baseDepth = 0 } = limits;
  if (!isCount(maxDepth, 1) || !isCount(maxNodes, 0) || !isCount(baseDepth, 0)) throw new TypeError('encodeFields: пределы {maxDepth, maxNodes, baseDepth}');
  return { maxDepth, maxNodes, baseDepth };
}

/** Сборщик WireNode: каждый `open`, атрибут и новый текстовый участок списываются из бюджета до создания объекта. */
export function createNodeSink(limits = DEFAULT_LIMITS) {
  const { maxDepth, maxNodes, baseDepth } = checkLimits(limits);
  const roots = [];
  const stack = [];
  let nodes = 0;
  const spend = (count) => {
    if (nodes + count > maxNodes) throw limitError('xml_nodes_limit', 'xml-max-nodes', maxNodes, nodes + count);
    nodes += count;
  };
  return {
    open(name, attrs) {
      if (baseDepth + stack.length + 1 > maxDepth) throw limitError('xml_depth_limit', 'xml-max-depth', maxDepth, baseDepth + stack.length + 1);
      spend(1 + attrs.length);
      if (stack.length > 0) stack[stack.length - 1].lastText = false;
      stack.push({ name, attrs: Object.freeze([...attrs]), content: [], lastText: false });
    },
    text(value) {
      if (value === '') return;
      const top = stack[stack.length - 1];
      if (!top.lastText) spend(1);
      const last = top.content.length - 1;
      if (top.lastText) top.content[last] += value;
      else top.content.push(value);
      top.lastText = true;
    },
    close() {
      const top = stack.pop();
      const node = Object.freeze({ name: top.name, attrs: top.attrs, content: Object.freeze(top.content) });
      if (stack.length === 0) roots.push(node);
      else {
        const parent = stack[stack.length - 1];
        parent.content.push(node);
        parent.lastText = false;
      }
    },
    nodes: () => Object.freeze(roots),
  };
}
