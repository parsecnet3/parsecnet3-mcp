// Точка сборки режимов help/preview/serve ядра из настоящих модулей (кодек SOAP/типов, исполнитель операций, слой запуска/транспорта/RPC).
// Экспорты: bootstrap, reportLaunchFailure.
// Потребляет: LaunchResult, BootstrapHost, ExitCode (contracts/kernel.d.mts); config (compilePolicy), config-policy (допуск serve, пин, пригодность запуска), config-help (справка, отказы, предупреждения),
// registry, revision, bootstrap-assembly; ../transport.mjs (stdio).
// Никто из модулей ядра не импортирует bootstrap; его вызывает только точка входа `src/server.mjs`. Коды выхода: 0 штатно/справка/предпросмотр; 2 отказ запуска (LaunchRefusal —
// фиксированная причина без значения флага, до или внутри bootstrap); 1 любая иная ошибка запуска (без текста исключения); 4 авария stdio. До разрешённого вызова ни DNS, ни TCP, ни TLS, ни SOAP.
// Состав хоста: `env`, `input`, `output`, `diagnostics`; `registry`/`revision` — необязательные, ТОЛЬКО для внутрипроцессных тестов (из argv, MCP и окружения
// не задаются); по умолчанию — REGISTRY и REVISION. Реестр хранит операции v2 из src/operations/index.mjs (в этой сборке у всех 156 имён; выбор строит preview).

import { REGISTRY } from '../registry.mjs';
import { ToolListFrameLimitError } from '../rpc.mjs';
import { serveStdio } from '../transport.mjs';
import { LaunchRefusal } from './errors.mjs';
import { compilePolicy } from './config.mjs';
import { assertLaunchFit, assertSelectionPin, assertSelectionServable } from './config-policy.mjs';
import { describeRefusal, helpText, httpWarnings, launchWarnings } from './config-help.mjs';
import { REVISION } from './revision.mjs';
import { createRuntime } from './bootstrap-assembly.mjs';
import { REF_LIMIT_NAMES } from './shared.mjs';

const INTERNAL = 'Внутренняя ошибка MCP';
const line = (stream, text) => stream.write(`${text}\n`);

/** Код 2 для известных отказов запуска; для tools/list печатается только вычисленный минимум. Остальные ошибки → 1 без текста исключения. */
export function reportLaunchFailure(error, host) {
  if (error instanceof LaunchRefusal) { line(host.diagnostics, describeRefusal(error)); return 2; }
  if (error instanceof ToolListFrameLimitError) {
    line(host.diagnostics, `Ошибка запуска [frame_limit]: ключ budgets.max-frame-bytes: для tools/list требуется не менее ${error.minimumBytes} байт UTF-8 с LF при id=0. Подсказка: увеличьте предел кадра или измените выбор; длинному id может понадобиться больше места.`);
    return 2;
  }
  line(host.diagnostics, INTERNAL);
  return 1;
}

const IDENTITY = Object.freeze({
  name: 'parsecnet-sdk', title: 'ParsecNET 3 — каталог SDK',
  instructions: 'Инструменты выбраны владельцем при запуске. Только вызов операции SDK обращается к настроенной службе. Права и область видимости оператора назначает администратор ParsecNET независимо от MCP.',
});

function previewWarnings(selection, registry) {
  const selectedNames = new Set(selection.selected);
  const warnings = [];
  if (selectedNames.has('EventsSubscribe')) {
    warnings.push(selection.eventUrlAllow.present
      ? 'EventsSubscribe: служба отправляет данные о людях на urlDestination. Адрес должен начинаться с одного из буквальных префиксов списка. Совпадение не удостоверяет получателя; MCP по этому адресу не обращается.'
      : 'EventsSubscribe: служба отправляет данные о людях на urlDestination. Без списка MCP не ограничивает адрес и не удостоверяет получателя. MCP по этому адресу не обращается.');
  }
  const operations = new Map(registry.map((entry) => [entry.name, entry.operation]));
  const rows = new Map(selection.rows.map((row) => [row.name, row]));
  for (const name of selectedNames) {
    const operation = operations.get(name);
    if (operation?.sessionClass !== 'S3') continue;
    for (const kind of new Set(operation.refs.map((ref) => ref.kind))) {
      const openers = registry.filter(({ operation: declared }) => declared?.lifecycle?.action === 'open' && declared.lifecycle.kind === kind);
      if (openers.some((opener) => selectedNames.has(opener.name))) continue;
      if (openers.length === 0) warnings.push(`${name}: в реестре нет открывающей операции для ссылки ${kind}.`);
      for (const opener of openers) {
        const row = rows.get(opener.name);
        const reason = row?.deny.length ? 'исключена правилом deny'
          : row?.reason === 'blocked_dependency' ? 'заблокирована (blocked_dependency)' : 'не выбрана';
        warnings.push(`${name}: открывающая операция для ссылки ${kind} (${opener.name}) ${reason}.`);
      }
    }
  }
  return warnings;
}

/**
 * Строки предпросмотра: строка выбора (`name`, `allow`, `deny`, `state`, `reason` — прежние поля без изменений) плюс метки операции `domain`, `risk`, `data` по закреплённой редакции.
 * Видны выбранные и недостижимые состояния (`ready`, `blocked`, `missing`) и операции, ЗАПРЕЩЁННЫЕ правилом deny (разрешены allow, но вычтены): у них `state:'not_selected'`, `denied:true`.
 * Операция, к которой подошло только deny-правило без allow, в строки не входит (она и так не выбиралась). Номера в `allow`/`deny` — 1-based индексы строк `rules` верхнего уровня
 * (тексты правил выводятся один раз, а не в каждой строке; текст правила — только разобранные селекторы без значений реквизитов).
 */
function previewRows(selection, revision) {
  const visible = (row) => row.state !== 'not_selected' || (row.allow.length > 0 && row.deny.length > 0);
  return selection.rows.filter(visible).map((row) => {
    const meta = revision.rowFor(row.name);
    return { ...row, ...(row.state === 'not_selected' ? { denied: true } : {}), ...(meta === undefined ? {} : { domain: meta.domain, risk: meta.risk, data: [...meta.data] }) };
  });
}

/**
 * Строка предпросмотра: выбор и ПОЛИТИКА (внутренний вход, отражение реквизитов, служебные тексты, схема соединения, два HTTP-разрешения) и статус реквизитов `present|absent`.
 * Также `rows` (метки, состояние, запрещённые deny) и `rules` (тексты правил allow/deny). Адрес, путь к сертификатам, логин и пароль в неё не входят; предупреждения об HTTP — фиксированный текст без адреса. Настройки безопасности в пин не входят.
 */
function previewLine(config, selection, revision, registry) {
  const warnings = [...httpWarnings(config.endpointInfo), ...previewWarnings(selection, registry)];   // отсутствующий endpointInfo — нет адреса, нет предупреждений
  const refLimits = REF_LIMIT_NAMES.filter((name) => config.budgets[name] !== undefined);
  const budgets = refLimits.length === 0 ? undefined : Object.fromEntries(['max-refs', ...refLimits].map((name) => [name, config.budgets[name]]));
  return JSON.stringify({ catalog: config.catalog, revision: revision.sha256, hash: selection.hash, requiresPin: selection.requiresPin,
    selected: selection.selected, rows: previewRows(selection, revision), rules: { allow: config['allow-rule'], deny: config['deny-rule'] }, delta: selection.delta, eventUrlAllow: selection.eventUrlAllow,
    'internal-session': config['internal-session'], 'credential-reflection': config['credential-reflection'], 'service-messages': config['service-messages'],
    credentials: config.credentialsStatus ?? 'absent', scheme: config.endpointInfo?.scheme ?? 'absent', 'allow-insecure-http': config['allow-insecure-http'], 'allow-remote-http': config['allow-remote-http'],
    ...(warnings.length ? { warnings } : {}), ...(budgets === undefined ? {} : { budgets }) });
}

function selectionOf(config, registry, revision, serve) {
  const selection = compilePolicy(config, registry, revision);
  if (serve) { assertSelectionServable(selection, config); assertSelectionPin(selection, config); assertLaunchFit(config, selection, registry); }
  return selection;
}

async function serve(config, registry, revision, host, preflightToolList) {
  const selection = selectionOf(config, registry, revision, true);
  for (const warning of launchWarnings(config, selection)) line(host.diagnostics, warning);
  const { server, budgets } = createRuntime({ config, selection, registry, identity: IDENTITY, logger: (message) => line(host.diagnostics, message), preflightToolList });
  const outcome = await serveStdio({ input: host.input, output: host.output, handleLine: server.handleLine, oversize: server.oversize, internalError: server.internalError,
    maxLineBytes: budgets['max-input-bytes'] });
  return outcome.ok ? 0 : 4;
}

/**
 * Одна строка в stdout с ПОДТВЕРЖДЕНИЕМ записи (help и preview): `true` только после успешного обратного вызова записи. Синхронное исключение, ошибка записи, событие `error` и преждевременный
 * `close` — `false` (вывод потерян → код 4, без текста исключения). Поздняя ошибка потока после итога не становится необработанным исключением.
 */
function writeConfirmed(stream, text) {
  const pending = pendingOf(stream);
  return new Promise((resolve) => {
    let settled = false;
    const fail = () => done(false);
    const done = (ok) => {
      if (settled) return;
      settled = true;
      pending.delete(fail); // только собственный обработчик этой записи
      resolve(ok);
    };
    pending.add(fail);
    try { stream.write(`${text}\n`, (error) => done(error === null || error === undefined)); } catch { done(false); }
  });
}

/**
 * Одна ПОСТОЯННАЯ пара слушателей `error` и `close` на время жизни выходного потока (`on`, не `once`; ставится один раз на поток через WeakMap, число слушателей не растёт) и НАБОР
 * обработчиков ожидающих записей: каждая запись добавляет свой обработчик и убирает только его при подтверждении или сбое. `error` и `close` завершают ВСЕ неподтверждённые записи неудачей
 * (код 4; каждую один раз, в том числе при перекрывающихся записях); когда ожидающих нет, поздние события гасятся без текста и без исключения.
 * Ограничение (оставлено): поток, который не подтверждает запись и не сообщает ни `error`, ни `close`, даёт ожидание без тайм-аута — тайм-аут записи в stdout не вводится.
 */
const pendingByStream = new WeakMap();
function pendingOf(stream) {
  let pending = pendingByStream.get(stream);
  if (pending === undefined) {
    pending = new Set();
    const settle = () => { for (const fail of [...pending]) fail(); };
    stream.on('error', settle);
    stream.on('close', settle);
    pendingByStream.set(stream, pending);
  }
  return pending;
}
const confirmed = async (stream, text) => ((await writeConfirmed(stream, text)) ? 0 : 4);

// Предзапуск листинга действует для всех хостов по умолчанию. Исключение задают явно
// только внутренние тесты кадра tools/call; оно не читается из настроек.
export async function bootstrap(launch, host, { preflightToolList = true } = {}) {
  try {
    if (launch.mode === 'help') return await confirmed(host.output, helpText());
    const registry = host.registry ?? REGISTRY, revision = host.revision ?? REVISION;
    if (launch.mode === 'preview') return await confirmed(host.output, previewLine(launch.config, selectionOf(launch.config, registry, revision, false), revision, registry));
    if (launch.mode !== 'serve') throw new TypeError('bootstrap: неизвестный режим запуска');
    return await serve(launch.config, registry, revision, host, preflightToolList);
  } catch (error) {
    return reportLaunchFailure(error, host);
  }
}
