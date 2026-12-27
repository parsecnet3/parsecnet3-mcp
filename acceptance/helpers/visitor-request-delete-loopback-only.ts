// Предохранитель теста: только указанный порт инертного макета; нарушение не даёт выполнить connect.
import { writeSync } from 'node:fs';
import { Socket } from 'node:net';

const portText = process.env.PN3_TEST_LOOPBACK_PORT;
const port = Number(portText);
const limit = Number(process.env.PN3_TEST_CONNECT_LIMIT);
if (!Number.isInteger(port) || port < 1 || port > 65535 || String(port) !== portText || ![0, 2, 3].includes(limit)) {
  throw new Error('Неверные параметры локального предохранителя');
}
const original = Socket.prototype.connect;
let calls = 0;
Socket.prototype.connect = function (options, ...rest) {
  if (calls >= limit || options === null || typeof options !== 'object' || Array.isArray(options)
      || options.host !== '127.0.0.1' || (options.port !== port && options.port !== portText)
      || options.path != null || options.fd != null || options.socket != null || options.lookup != null) {
    try { writeSync(2, 'loopback-guard-blocked\n'); } finally { process.exit(72); }
  }
  calls++;
  return original.call(this, options, ...rest);
};
