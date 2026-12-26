// SDK operation LicenseRegisterFeatureObject: session S1, risk security, domain license.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.mjs).
// Consumes: operations/declare.mjs. Contract: WSDL elements LicenseRegisterFeatureObject and LicenseRegisterFeatureObjectResponse, types BaseResult, guid; reference docs/en/reference/LicenseRegisterFeatureObject.md and docs/ru/reference/LicenseRegisterFeatureObject.md.

import { ANY_TYPE, COMPONENT_KEY_HISTORY_WARNING, GUID, S1_SECURITY, SESSION_ID, STRING, field, q, wire } from './declare.mjs';

export const declaration = Object.freeze({
  name: 'LicenseRegisterFeatureObject',
  titleStem: 'Зарегистрировать объект функции лицензии',
  description: 'Запись для регистрации объекта функции лицензии по WSDL. Вход: sessionRef?, componentKey?, serverID?, featureID, value? (xs:anyType). Выход: Result, ErrorMessage?. PDF не описывает последствия для лицензирования. Обратимость неизвестна. ' + COMPONENT_KEY_HISTORY_WARNING,
  domain: 'license',
  data: Object.freeze(['license']),
  ...S1_SECURITY,
  ...wire('LicenseRegisterFeatureObject', [
    SESSION_ID,
    field('componentKey', STRING, { min: 0 }),
    field('serverID', STRING, { min: 0 }),
    field('featureID', GUID),
    field('value', ANY_TYPE, { min: 0 }),
  ], q('BaseResult')),
  resultPolicy: 'baseResult',
  paging: 'none',
});
