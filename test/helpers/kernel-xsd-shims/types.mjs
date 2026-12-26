// Подмена кодека типов для тестов исполнителя операций: см. test/helpers/kernel-xsd-doubles.mjs и kernel-doubles-env.mjs.
export { compileTypes, encodeFields, decodeRecord, typeModelOf } from '../kernel-xsd-doubles.mjs';
export { isDerivedType } from '../../../src/kernel/types-hierarchy.mjs';
export { acceptsExplicitLexical, normalizeExplicitWhitespace } from '../../../src/kernel/types-xsd.mjs';

