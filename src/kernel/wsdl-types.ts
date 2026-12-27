// Библиотека типов WSDL и правила опускания ключей.
// Экспорты: WSDL_TYPES, KEY_FIELD_RULES.
// Потребляет: XsdTypeDecl, KeyFieldRule (contracts/kernel.d.mts). WSDL_TYPES — замороженные объявления ВСЕХ именованных типов WSDL (87: 50 записей, 35 массивов, перечисление XmlTypeCode и встроенный guid),
// получены из wsdl-types.generated.ts, которое строит scripts/gen-wsdl-types.ts из закреплённого WSDL; сам модуль и штатный процесс WSDL не читают.
// KEY_FIELD_RULES — источник (1) правил опускания ключей по семантике поля в графе типов: Session.SessionID (RefKind session). RootOrgUnitID и RootTerritoryID — не ключи и остаются.

import type { KeyFieldRule, XsdTypeDecl } from '../../contracts/kernel.d.mts';
import { WSDL_TYPE_DECLS } from './wsdl-types.generated.ts';

const NS = 'http://parsec.ru/Parsec3IntergationService';

// Присваивание проверяет сгенерированные объявления (файл без ссылок на модули: свои структурные типы) на совместимость с контрактом.
export const WSDL_TYPES: readonly XsdTypeDecl[] = WSDL_TYPE_DECLS;

export const KEY_FIELD_RULES: readonly KeyFieldRule[] = Object.freeze([
  Object.freeze({
    declaringType: Object.freeze({ uri: NS, local: 'Session' }),
    field: Object.freeze({ uri: NS, local: 'SessionID' }),
    kind: 'session',
  }),
]);
