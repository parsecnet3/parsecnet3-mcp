// Подмена кодека типов для тестов исполнителя операций: см. test/helpers/kernel-xsd-doubles.ts и kernel-doubles-env.ts.
export { compileTypes, encodeFields, decodeRecord, typeModelOf } from '../kernel-xsd-doubles.ts';
export { isDerivedType } from '../../../src/kernel/types-hierarchy.ts';
export { acceptsExplicitLexical, normalizeExplicitWhitespace } from '../../../src/kernel/types-xsd.ts';

