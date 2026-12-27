// Хранилище типизированных ссылок на ресурсы службы (только память процесса).
// Экспорты: createRefStore.
// Потребляет: RefStore, RefKind, Reservation, PendingRef, PrivateLease; errors.ts; shared.ts (createKeyProof — непрозрачные доказательства ключей).
// Токен — типизированный префикс, 128 бит энтропии внедрённого `random` (production: CSPRNG), поколение процесса и порядковый номер выдачи; он не выводится из сырого ключа. Резерв ёмкости и энтропии берётся ДО
// отправки. Открытие завершается явно: `prepare → publish` либо `quarantine`/`finish`. Карантин (неизвестный исход открытия) занимает ёмкость и не снимается по
// локальному TTL: локальный срок не означает закрытия на службе. Подтверждённое закрытие инвалидирует поколение и дочерние ссылки; неподтверждённое ссылку сохраняет.
// Сырой ключ существует только внутри записи и отдаётся лишь `keyForWire`; аренды, резервы и «ожидающие» ссылки — непрозрачные замороженные объекты (WeakMap хранилища).

import type { KernelErrorCode, KeyProof, LimitInfo, PendingRef, PrivateLease, RefKind, RefParent, RefStore, Reservation } from '../../contracts/kernel.d.mts';
import { KernelError } from './errors.ts';
import { createKeyProof, REF_LIMIT_FLAGS } from './shared.ts';

const PREFIX = Object.freeze({ session: 'ses', report: 'rpt', personEdit: 'ped', orgUnitEdit: 'oed' });
const ENTROPY_BYTES = 16;
const EPOCH_BYTES = 4;
const TOKEN_RETRIES = 8;
// Набор защищаемых ключей (отдельно от вызываемых ссылок): ключ, полученный от службы и подготовленный к выдаче ссылки, остаётся в наборе до конца процесса — после истечения локального срока,
// закрытия и вытеснения ссылки (сеанс на службе может быть жив). Предел не даёт набору расти бесконечно, а ключ не забывается молча: место в наборе резервируется АТОМАРНО вместе с резервом
// открывающей ссылки (`reserve`, до отправки любого запроса); при исчерпании — `ref_capacity` без обращения к службе. Дальше ключ всегда имеет место, поэтому чтение набора и закрытие
// уже выданных ссылок переполнением не блокируются. `maxProtectedKeys` — параметр сборки хранилища (в CLI не выведен; нужен тестам).
const MAX_PROTECTED_KEYS = 65_536;
const GUID_FORM = /^(?:urn:uuid:)?\{?([0-9a-f]{8})-?([0-9a-f]{4})-?([0-9a-f]{4})-?([0-9a-f]{4})-?([0-9a-f]{12})\}?$/i;   // те же формы GUID, что сводит проверка отражения (session-keys.ts)

/** Состояние записи: `reserved` → `prepared` → `published`; `quarantined` — выход из любого занятого состояния без выдачи; `invalid` (закрытая) и `released` (резерв не потребовался) уходят из хранилища. */
type EntryState = 'reserved' | 'prepared' | 'published' | 'quarantined' | 'invalid' | 'released';
interface Entry {
  readonly kind: RefKind;
  readonly parent: Entry | null;
  readonly children: Set<Entry>;
  state: EntryState;
  key: string | null;
  readonly token: string;
  expiresAt: number;
}
/** Вид с собственным пределом (`REF_LIMIT_FLAGS`): ключи `maxRefsByKind` проверены при создании хранилища. */
type LimitedKind = Exclude<RefKind, 'session'>;

const fail = (code: KernelErrorCode, limit?: LimitInfo): KernelError => new KernelError({ code, phase: 'resolve', outcome: null, closeState: 'not_attempted', ...(limit === undefined ? {} : { limit }) });

export function createRefStore({ maxRefs, maxRefsByKind = {}, ttlMs, now, random, maxProtectedKeys = MAX_PROTECTED_KEYS }: {
  readonly maxRefs: number; readonly ttlMs: number; readonly now: () => number; readonly random: (bytes: number) => Uint8Array; readonly maxProtectedKeys?: number;
  readonly maxRefsByKind?: Readonly<Partial<Record<LimitedKind, number>>>;
}): RefStore {
  if (!Number.isInteger(maxRefs) || maxRefs < 1 || !(ttlMs > 0) || typeof now !== 'function' || typeof random !== 'function' || !Number.isInteger(maxProtectedKeys) || maxProtectedKeys < 1) throw new TypeError('createRefStore: недопустимые параметры');
  if (maxRefsByKind === null || typeof maxRefsByKind !== 'object' || Array.isArray(maxRefsByKind)) throw new TypeError('createRefStore: недопустимые пределы по видам');
  const kindLimits = new Map(Object.entries(maxRefsByKind));
  for (const [kind, max] of kindLimits) {
    if (!Object.hasOwn(REF_LIMIT_FLAGS, kind) || !Number.isInteger(max) || max < 1 || max > maxRefs) throw new TypeError('createRefStore: недопустимые пределы по видам');
  }
  const protectedKeys = new Set<string>();     // канонические формы ключей всех подготовленных ссылок процесса (не зависят от срока, ёмкости и закрытия ссылок): один GUID в любой записи — одно место
  const protectedList: string[] = [];            // первая исходная запись каждого ключа в порядке добавления (набор только растёт): другие записи того же GUID защита сводит к ней; читается прирост без перестройки
  const heldSlots = new Set<unknown>();         // места под ключи внутреннего входа S1, занятые на время вызова (до подтверждённого закрытия)
  const byToken = new Map<string, Entry>();          // token → запись (все состояния, кроме закрытых)
  const live = new Set<Entry>();             // записи, занимающие ёмкость
  const expired = new Set<string>();          // токены с истёкшим локальным сроком (ограниченный список для кода ref_expired)
  const reservations = new WeakMap<object, Entry>();
  const pendings = new WeakMap<object, Entry>();
  const leases = new WeakMap<object, Entry>();

  // Поколение процесса и порядковый номер выдачи входят в токен: повтор внедрённой энтропии не оживляет ранее закрытый токен, токены другого экземпляра не совпадают.
  const epochBytes = random(ENTROPY_BYTES);
  if (!(epochBytes instanceof Uint8Array) || epochBytes.length < ENTROPY_BYTES) throw new TypeError('createRefStore: random вернул недостаточно байт');
  const epoch = Buffer.from(epochBytes.subarray(0, EPOCH_BYTES)).toString('base64url');
  let sequence = 0;

  /** Каноническая форма ключа для счёта мест: GUID в любом виде, который сводит защита (регистр, скобки, `urn:uuid:`, дефисы), — 32 hex-цифры; иной ключ — нижний регистр с LF. */
  const canonOf = (key: string): string => { const match = GUID_FORM.exec(key.trim()); return match === null ? key.replace(/\r\n?/g, '\n').toLowerCase() : match.slice(1).join('').toLowerCase(); };
  /** Занято мест в наборе защиты: ключи + резервы открытия без ключа (каждый может принести один новый ключ) + места внутреннего входа на время вызова. */
  function occupiedProtected(): number {
    let awaiting = 0;
    for (const held of live) if (held.state === 'reserved') awaiting += 1;
    return protectedKeys.size + awaiting + heldSlots.size;
  }
  const assertProtectedRoom = () => { if (occupiedProtected() >= maxProtectedKeys) throw fail('ref_capacity'); };
  function addProtected(key: string): void {
    const canon = canonOf(key);
    if (protectedKeys.has(canon)) return;
    protectedKeys.add(canon);
    protectedList.push(key);
  }
  const isExpired = (entry: Entry): boolean => entry.state === 'published' && now() >= entry.expiresAt;
  /** Удаление только записи, совпадающей по идентичности с находящейся под её токеном (чужую запись с тем же токеном не затрагивает). */
  function drop(entry: Entry): void {
    live.delete(entry);
    if (byToken.get(entry.token) === entry) byToken.delete(entry.token);
    entry.parent?.children.delete(entry);
  }
  function sweep(): void {
    for (const entry of [...live]) {
      if (!isExpired(entry)) continue;
      drop(entry);
      expired.add(entry.token);
      if (expired.size > maxRefs) expired.delete(expired.values().next().value!);   // `!`: размер больше maxRefs ≥ 1, первый токен есть
    }
  }

  /** Состояние цепочки родителей: истёкший родитель — `ref_expired`, закрытый — `ref_invalid`. */
  function assertParentsAlive(entry: Pick<Entry, 'parent'>): void {
    for (let current = entry.parent; current !== null; current = current.parent) {
      if (current.state === 'invalid' || current.state === 'released') throw fail('ref_invalid');
      if (current.state !== 'published') throw fail('ref_unconfirmed');
      if (isExpired(current)) throw fail('ref_expired');
    }
  }
  function assertAlive(entry: Entry): void {
    assertParentsAlive(entry);
    if (entry.state === 'invalid' || entry.state === 'released') throw fail('ref_invalid');
    if (entry.state !== 'published') throw fail('ref_unconfirmed');
    if (isExpired(entry)) throw fail('ref_expired');
  }

  function newToken(kind: RefKind): string {
    for (let attempt = 0; attempt < TOKEN_RETRIES; attempt += 1) {
      const bytes = random(ENTROPY_BYTES);
      if (!(bytes instanceof Uint8Array) || bytes.length < ENTROPY_BYTES) break;
      sequence += 1;
      const token = `${PREFIX[kind]}_${Buffer.from(bytes.subarray(0, ENTROPY_BYTES)).toString('base64url')}${epoch}${sequence.toString(36)}`;
      if (!byToken.has(token) && !expired.has(token)) return token;
    }
    throw new KernelError({ code: 'internal_error', phase: 'resolve', outcome: null, closeState: 'not_attempted' });
  }

  const entryOfLease = (lease: PrivateLease): Entry => {
    const entry = leases.get(lease);
    if (entry === undefined) throw fail('ref_invalid');
    return entry;
  };
  const entryOfHeld = (held: Reservation | PendingRef, state: readonly EntryState[]): Entry => {
    const entry = reservations.get(held) ?? pendings.get(held);
    if (entry === undefined) throw new TypeError('refs: чужой или недопустимый резерв');
    if (!state.includes(entry.state)) throw new TypeError('refs: резерв уже завершён');
    return entry;
  };

  function invalidateTree(entry: Entry): void {
    for (const child of [...entry.children]) invalidateTree(child);
    entry.state = 'invalid';
    drop(entry);
  }

  return Object.freeze({
    reserve(kind: RefKind, parent?: RefParent): Reservation {
      if (!Object.hasOwn(PREFIX, kind)) throw new TypeError('refs: неизвестный вид ссылки');
      sweep();
      const parentEntry = parent === undefined ? null : entryOfLease(parent);
      if (parentEntry !== null) assertParentsAlive({ parent: parentEntry });
      if (live.size >= maxRefs) throw fail('ref_capacity', { name: 'max-refs', max: maxRefs, actual: live.size + 1 });
      const max = kindLimits.get(kind);
      if (max !== undefined) {
        let actual = 1;
        // `live` уже содержит все занятые места: резерв, подготовленную, выданную или карантинную запись.
        for (const entry of live) if (entry.kind === kind) actual += 1;
        if (actual > max) throw fail('ref_capacity', { name: REF_LIMIT_FLAGS[kind as LimitedKind], max, actual });   // `as`: пределы по видам заведены только для видов с флагом (проверено при создании)
      }
      assertProtectedRoom();
      const entry: Entry = { kind, parent: parentEntry, children: new Set(), state: 'reserved', key: null, token: newToken(kind), expiresAt: Infinity };
      byToken.set(entry.token, entry);
      live.add(entry);
      parentEntry?.children.add(entry);
      const reservation = Object.freeze({}) as Reservation;   // `as`: бренд — принадлежность WeakMap хранилища, а не форма
      reservations.set(reservation, entry);
      return reservation;
    },
    prepare(reservation: Reservation, serviceKey: string): PendingRef {
      if (typeof serviceKey !== 'string' || serviceKey.length === 0) throw new TypeError('refs: служебный ключ — непустая строка');
      const entry = entryOfHeld(reservation, ['reserved']);
      entry.state = 'prepared';
      entry.key = serviceKey;
      addProtected(serviceKey);                          // место гарантировано резервом (`reserve`)
      const pending = Object.freeze({ token: entry.token }) as PendingRef;   // `as`: бренд — принадлежность WeakMap хранилища
      pendings.set(pending, entry);
      return pending;
    },
    publish(pending: PendingRef): string {
      const entry = entryOfHeld(pending, ['prepared']);
      // Родитель мог истечь или закрыться, пока шёл запрос: такая ссылка не публикуется — резерв уходит в карантин, исход открытия — executed_unreadable.
      try { assertParentsAlive(entry); } catch (error) { entry.state = 'quarantined'; throw error; }
      entry.state = 'published';
      entry.expiresAt = now() + ttlMs;
      return entry.token;
    },
    quarantine(held: Reservation | PendingRef): void {
      const entry = entryOfHeld(held, ['reserved', 'prepared']);
      entry.state = 'quarantined';
    },
    finish(reservation: Reservation, outcome: 'not_sent' | 'rejected' | 'unknown'): void {
      if (!['not_sent', 'rejected', 'unknown'].includes(outcome)) throw new TypeError('refs: недопустимый исход');
      const entry = entryOfHeld(reservation, ['reserved']);
      if (outcome === 'unknown') entry.state = 'quarantined';
      else { entry.state = 'released'; drop(entry); }
    },
    resolve(ref: string, kind: RefKind, parent?: RefParent): PrivateLease {
      sweep();
      const entry = typeof ref === 'string' ? byToken.get(ref) : undefined;
      if (entry === undefined) throw fail(typeof ref === 'string' && expired.has(ref) && ref.startsWith(`${PREFIX[kind]}_`) ? 'ref_expired' : 'ref_invalid');
      if (entry.kind !== kind) throw fail('ref_invalid');
      if (parent !== undefined && leases.get(parent) !== entry.parent) throw fail('ref_invalid');
      assertAlive(entry);
      const lease = Object.freeze({}) as PrivateLease;   // `as`: бренд — принадлежность WeakMap хранилища
      leases.set(lease, entry);
      return lease;
    },
    keyForWire(lease: PrivateLease): string {
      const entry = entryOfLease(lease);
      assertAlive(entry);
      return entry.key!;   // `!`: живая запись (published) всегда несёт ключ: он задаётся в prepare
    },
    invalidate(lease: PrivateLease, reason: 'confirmed_close' | 'documented_autoclose'): void {
      if (reason !== 'confirmed_close' && reason !== 'documented_autoclose') throw new TypeError('refs: недопустимая причина');
      const entry = leases.get(lease);
      if (entry === undefined) throw new TypeError('refs: чужая аренда');
      invalidateTree(entry);
    },
    /**
     * Продление ЛОКАЛЬНОГО срока опубликованной ссылки после подтверждённого `touch` (ContinueSession): срок отсчитывается заново, ёмкость, состояние и дочерние ссылки не меняются
     * (у детей свой срок). Срок на службе локальный срок не определяет. Недействительная или чужая аренда — `ref_invalid`/`ref_expired`, как при подстановке.
     */
    touch(lease: PrivateLease): void {
      const entry = entryOfLease(lease);
      assertAlive(entry);
      entry.expiresAt = now() + ttlMs;
    },
    /**
     * Непрозрачные доказательства ключей всех известных хранилищу ресурсов (родительский сеанс, другие живые ссылки, карантин) — для проверки отражения. Читать их
     * вправе только `session*`/`refs*` (openKeyProof); сырые ключи наружу не отдаются.
     */
    knownKeyProofs(): readonly KeyProof[] {
      // Живые и карантинные записи вместе с их родителями: родитель, чей локальный срок истёк, но которого ещё удерживает ребёнок (в том числе карантинный), остаётся известным.
      const held = new Set<Entry>();
      for (const entry of live) for (let current: Entry | null = entry; current !== null && !held.has(current); current = current.parent) held.add(current);
      return Object.freeze([...held].filter((entry) => entry.key !== null && entry.state !== 'invalid' && entry.state !== 'released').map((entry) => createKeyProof(entry.key!)));   // `!`: отфильтровано `entry.key !== null`
    },
    /**
     * Непрозрачные доказательства ВСЕХ ключей, когда-либо подготовленных процессом: живых, истёкших, закрытых и карантинных ссылок. Это набор защиты выдачи (не перечень вызываемых ссылок):
     * срок и ёмкость ссылок его не сокращают. Читать вправе только `session*`/`refs*` (openKeyProof). `from` — читать только прирост с позиции (набор лишь растёт).
     */
    /**
     * Место в наборе защиты под ключ ВНУТРЕННЕГО входа S1 — до отправки внутреннего Open (при исчерпании — `ref_capacity`, запросов нет). Место занято на время вызова:
     * `retainKey` оставляет ключ в наборе навсегда (закрытие не подтверждено — сеанс на службе мог остаться живым), `releaseKeySlot` освобождает (подтверждённое закрытие, неудачный вход без ключа).
     */
    holdKeySlot(): unknown {
      assertProtectedRoom();
      const slot = Object.freeze({});
      heldSlots.add(slot);
      return slot;
    },
    retainKey(slot: unknown, key: string): void {
      if (!heldSlots.delete(slot)) throw new TypeError('refs: чужое или уже завершённое место');
      if (typeof key !== 'string' || key.length === 0) throw new TypeError('refs: ключ — непустая строка');
      addProtected(key);
    },
    releaseKeySlot(slot: unknown): void { heldSlots.delete(slot); },
    protectedKeyProofs(from = 0): readonly KeyProof[] {
      if (!Number.isInteger(from) || from < 0) throw new TypeError('refs: from — неотрицательное целое');
      return Object.freeze(protectedList.slice(from).map((key) => createKeyProof(key)));
    },
  });
}
