// Оснастка тестов операций сеансов редактирования: реальные открыватели (операторский сеанс и ключ редактирования), Post-двойник, синтетические ключи.
import type { JsonObject, SoapVersion } from '../../contracts/kernel.d.mts';
import { EDIT_KEYS, KINDS, SKEYS, bodyAt, openEditReply, opOf, world } from './editing-sessions-kit.ts';
import type { WorldOptions } from './editing-sessions-kit.ts';

export { consumerReply } from './editing-writes-kit.ts';
export const SESSION_KEY = SKEYS.alpha;
export const D = Object.freeze({
  AddPersonIdentifier: Object.freeze({ args: Object.freeze({}), consume: false }),
  BlockPerson: Object.freeze({ args: Object.freeze({ typeBlock: 2 }), consume: true }),
  ChangePersonIdentifier: Object.freeze({ args: Object.freeze({}), consume: false }),
  UnblockPerson: Object.freeze({ args: Object.freeze({}), consume: true }),
});

export async function prepare(name: keyof typeof D, { version = '1.1', replies = [], editKey = EDIT_KEYS.first, editDelayMs = 0, ...options }: { version?: SoapVersion; editKey?: string; editDelayMs?: number } & Omit<WorldOptions, 'version' | 'sessionKey'> = {}) {
  const w = await world({ version, sessionKey: SESSION_KEY, replies: [openEditReply(KINDS.person.open, { version, value: editKey }), ...replies], ...options });
  w.kit.clock.advance(editDelayMs);
  const ref = await w.editRef(KINDS.person);
  const before = w.kit.calls.length;
  return {
    w, ref,
    call: (args: JsonObject = {}) => w.kit.run(opOf(name), { personEditRef: ref, ...D[name].args, ...args }),
    sent: () => w.kit.calls.length - before,
    body: () => bodyAt(w.kit, before),
    request: () => w.kit.calls[before]!.request,   // `!`: POST после подготовки есть, когда его читает тест
    alive: () => {
      try { w.kit.refs.resolve(ref, KINDS.person.kind); return true; } catch { return false; }
    },
  };
}
