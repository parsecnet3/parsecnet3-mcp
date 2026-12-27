// Лежит в acceptance/helpers, а не в test/: у модуля есть побочный эффект при импорте, а `node --test` запускает как тест любой файл под test/.
// Тестовая оснастка, сторона дочернего процесса: наблюдатель попыток исходящего TCP. Подключается только через --import ДО основного
// скрипта (см. observed-child.ts) и ничего не меняет в поведении процесса: каждый вызов net.Socket.prototype.connect (общий путь
// net.connect, tls.connect, http и https для текущего Node) отмечается и без изменений делегируется оригиналу — результат, ошибки и
// порядок событий те же. Аргументы вызова (адреса, порты, опции, содержимое) не читаются и не записываются.
// Канал отчёта — fd 3: «L» при загрузке, «C» на каждую попытку, «E <число>» при завершении. Нет канала при загрузке — фиксированный
// выход с кодом 71 и одной строкой stderr (процесс не стартует, и это ошибка измерителя, а не ноль); сбой записи позже отражается в
// «E -1» или в отсутствии метки завершения.
import net from 'node:net';
import { writeSync } from 'node:fs';

const CHANNEL_FD = 3;
const original = net.Socket.prototype.connect;
if (typeof original !== 'function') throw new Error('наблюдатель TCP: net.Socket.prototype.connect недоступен');
const send = (text: string) => writeSync(CHANNEL_FD, text);

let attempts = 0;
let broken = false;
// Без канала запись бросает EBADF: процесс не стартует, а признак отказа начальной записи фиксирован — код 71 и одна строка stderr
// (то же значение CHANNEL_UNAVAILABLE в observed-child.ts). Другие причины отказа загрузки этим признаком не подделываются.
try { send('L\n'); } catch {
  try { writeSync(2, 'tcp-attempt-observer: channel-unavailable\n'); } catch { /* код выхода остаётся признаком */ }
  process.exit(71);
}

function observedConnect(this: net.Socket, ...args: unknown[]) {
  attempts += 1;
  try { send('C\n'); } catch { broken = true; }
  return Reflect.apply(original, this, args);
}
Object.defineProperty(net.Socket.prototype, 'connect', { value: observedConnect, writable: true, configurable: true, enumerable: false });
process.on('exit', () => {
  try { send(`E ${broken ? -1 : attempts}\n`); } catch { /* метка завершения не дойдёт: родитель сообщит об ошибке измерителя */ }
});
