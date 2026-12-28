// Дочерний процесс test/kernel-wire-purity.test.ts (второй сценарий): xml, типы, схема и wsdl-types без SOAP под --permission без --allow-net, без записи и без чтения вне src/.
// Любое обращение к сети или файлам было бы отказом разрешений; в stdout — только маркер результата.
import { schemaFor, validateJson } from '../../src/kernel/schema.ts';
import { compileTypes, encodeFields } from '../../src/kernel/types.ts';
import { WSDL_TYPES } from '../../src/kernel/wsdl-types.ts';
import { parseXml } from '../../src/kernel/xml.ts';

const table = compileTypes(WSDL_TYPES);
const type = table.bind({ kind: 'record', name: { uri: 'u', local: 'R' }, base: null, fields: [{ name: { uri: 'u', local: 'A' }, type: { uri: 'http://www.w3.org/2001/XMLSchema', local: 'string' }, min: 1, max: 1, nillable: false }] });
const [field] = type.fields;
if (field === undefined) throw new Error('у записи нет поля A');
const nodes = encodeFields(type, [{ field, value: 'x' }]);
const issues = validateJson(schemaFor(type, 'input'), { A: 'x' }, { maxIssues: 3, maxDepth: 8, maxSteps: 1000 });
const node = parseXml(new TextEncoder().encode('<a/>'), { maxDepth: 4, maxNodes: 4 });
process.stdout.write('OK ' + nodes.length + ' ' + issues.length + ' ' + node.name.local);
