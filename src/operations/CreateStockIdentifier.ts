// SDK operation CreateStockIdentifier: session S1, risk security, domain identifier.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements CreateStockIdentifier and CreateStockIdentifierResponse, types BaseResult, guid; reference docs/en/reference/CreateStockIdentifier.md and docs/ru/reference/CreateStockIdentifier.md.
// cardCode необязателен (minOccurs=0): пропуск, "" и пробелы различаются, формат кода MCP не проверяет. Код карты — значение доступа: MCP не пишет его в stderr и собственные ошибки. Результат объявлен BaseResult.

import { type Declaration, GUID, S1_SECURITY, SESSION_ID, STRING, field, q, wire } from './declare.ts';

export const declaration = Object.freeze({
  name: 'CreateStockIdentifier',
  titleStem: 'Создание идентификатора в пуле бюро пропусков',
  description: 'Создаёт идентификатор с кодом cardCode в пуле бюро пропусков; передаётся ключ группы доступа accessGroupID. Вход: sessionRef?, cardCode?, accessGroupID. Выход: Result, ErrorMessage. Запись меняет данные службы; последствия для прав доступа PDF не описывает. Код карты может сохраниться в истории чата и журналах хоста (зависит от хоста). MCP не откатывает вызов.',
  domain: 'identifier',
  data: Object.freeze(['identifier']),
  ...S1_SECURITY,
  ...wire('CreateStockIdentifier', [SESSION_ID, field('cardCode', STRING, { min: 0 }), field('accessGroupID', GUID)], q('BaseResult')),
  resultPolicy: 'baseResult',
  paging: 'none',
} satisfies Declaration);
