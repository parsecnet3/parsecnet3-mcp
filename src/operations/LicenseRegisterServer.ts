// SDK operation LicenseRegisterServer: session S1, risk security, domain license.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements LicenseRegisterServer and LicenseRegisterServerResponse, types BaseResult, guid; reference docs/en/reference/LicenseRegisterServer.md and docs/ru/reference/LicenseRegisterServer.md.

import { type Declaration, COMPONENT_KEY_HISTORY_WARNING, S1_SECURITY, SESSION_ID, STRING, field, q, wire } from './declare.ts';

export const declaration = Object.freeze({
  name: 'LicenseRegisterServer',
  titleStem: 'Зарегистрировать лицензионный сервер',
  description: 'Запись для регистрации лицензионного сервера по WSDL. Вход: sessionRef?, componentKey?, serverID?, serverAddress?. Выход: Result, ErrorMessage?. PDF не описывает последствия для лицензирования. Обратимость неизвестна. ' + COMPONENT_KEY_HISTORY_WARNING,
  domain: 'license',
  data: Object.freeze(['license']),
  ...S1_SECURITY,
  ...wire('LicenseRegisterServer', [
    SESSION_ID,
    field('componentKey', STRING, { min: 0 }),
    field('serverID', STRING, { min: 0 }),
    field('serverAddress', STRING, { min: 0 }),
  ], q('BaseResult')),
  resultPolicy: 'baseResult',
  paging: 'none',
} satisfies Declaration);
