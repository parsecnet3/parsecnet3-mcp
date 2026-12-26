// Общие примитивы ядра: файл разделяют все модули ядра, поэтому его контракт меняется только согласованно для всех потребителей.
// Экспорты: ABSENT, isAbsent, managedSlot, isManagedSlot, createFrameContext, frameSlack (подсказка запаса худшего id — закрытый WeakMap, установка только фабрикой), isSignificantOutcome, outcomeBeforeSend, createKeyProof, openKeyProof, sealOmission, openOmission.
// (sealOmission/openOmission — приватный перенос метаданных удаления ключа. SlotSpec с internalSession. FrameContext = {measure, fits, fitsWorstCase}, fits выводится из measure; isSignificantOutcome; createKeyProof/openKeyProof.)
// Потребляет: ничего (только язык); типы — contracts/kernel.d.mts (Absent, ManagedSlot, FrameContext).
// ABSENT, ManagedSlot и FrameContext — типы с фиксированным контрактом.

/** Имена необязательных бюджетов (без `--`) общие для запуска, хранилища и публичной ошибки. */
export const REF_LIMIT_FLAGS = Object.freeze({
  report: 'max-refs-report',
  personEdit: 'max-refs-person-edit',
  orgUnitEdit: 'max-refs-org-unit-edit',
});
export const REF_LIMIT_NAMES = Object.freeze(Object.values(REF_LIMIT_FLAGS));

/** После разрешения значений и приоритетов: первый заданный предел, превышающий общий. */
export const overTotalRefLimit = (budgets) => REF_LIMIT_NAMES.find((name) =>
  budgets[name] !== undefined && budgets[name] > budgets['max-refs']);

/** Маркер «результата нет»: отличен от null и от пустых значений; в JSON клиента не встречается. */
export const ABSENT = Object.freeze(Symbol('kernel.absent'));
export function isAbsent(value) {
  return value === ABSENT;
}

// Маркеры ManagedSlot неподделываемы: признак — принадлежность WeakSet этого модуля, а не форма объекта (JSON клиента такой не создаст).
const slots = new WeakSet();
const CREDENTIAL_NAMES = new Set(['userName', 'password']);
/** Создаёт внутренний маркер подстановки: `{slot:'credential',name:'userName'|'password'}`, `{slot:'ref',arg}` или `{slot:'internalSession'}`
 *  (SlotSpec; в S1 слот занимает исходную позицию sessionID даже без аргумента). Копия по форме маркером не считается. */
export function managedSlot(spec) {
  const valid = spec !== null && typeof spec === 'object' && (
    (spec.slot === 'credential' && CREDENTIAL_NAMES.has(spec.name)) ||
    (spec.slot === 'ref' && typeof spec.arg === 'string' && spec.arg.length > 0) ||
    spec.slot === 'internalSession');
  if (!valid) throw new TypeError('managedSlot: недопустимая форма маркера');
  const slot = Object.freeze(spec.slot === 'credential' ? { slot: 'credential', name: spec.name }
    : spec.slot === 'ref' ? { slot: 'ref', arg: spec.arg } : { slot: 'internalSession' });
  slots.add(slot);
  return slot;
}
export function isManagedSlot(value) {
  return value !== null && typeof value === 'object' && slots.has(value);
}

// Подсказка о запасе худшего id: число (на сколько байт кадр с худшим id больше кадра с текущим id) вычисляется ОДИН раз при создании контекста штатной фабрикой `createFrameContext` из её
// внутреннего входа `idSlack` и записывается в ЗАКРЫТЫЙ WeakMap, ключ — созданный фабрикой контекст (идентичность объекта). Свойства `idSlack` у контекста нет: пагинатор читает число `frameSlack(контекст)`,
// установить подсказку после создания, подменить ею другой контекст или повторно прочитать (TOCTOU) нельзя; сторонний контекст (объект вне фабрики) подсказки не имеет вовсе. Вход фабрики вызывается один
// раз в try: исключение, нецелое число и число вне [0, MAX_ID_SLACK) — «подсказки нет». Штатное число (запись худшего id минус запись текущего: не меньше 0 и не больше 770 − 1) всегда целое в этом диапазоне.
const frameSlacks = new WeakMap();
const MAX_ID_SLACK = 770;                 // запись худшего id (128 × 6 Б + 2) минус наименьшая запись id (1 Б) — не больше 769
export const frameSlack = (frame) => frameSlacks.get(frame);
function hintOf(idSlack) {
  if (typeof idSlack !== 'function') return undefined;
  let slack;
  try { slack = idSlack(); } catch { return undefined; }
  return Number.isInteger(slack) && slack >= 0 && slack < MAX_ID_SLACK ? slack : undefined;
}

/** Контекст кадра JSON-RPC (создаёт RPC-слой): `fits(result)` — фактический id и завершающий LF (проверка отправки); `fitsWorstCase(result)` —
 *  с экранированием максимального допустимого id (нарезка страниц). Оба должны использовать один и тот же сериализатор RPC. */
export function createFrameContext(frame) {
  if (frame === null || typeof frame !== 'object' || typeof frame.measure !== 'function' || typeof frame.fitsWorstCase !== 'function') {
    throw new TypeError('createFrameContext: нужны функции measure и fitsWorstCase');
  }
  const { measure, fitsWorstCase } = frame;
  // fits ВЫВОДИТСЯ из measure: размер кадра с текущим id и LF не больше предела.
  const fits = (result) => { const { actual, max } = measure(result); return Number.isFinite(actual) && Number.isFinite(max) && actual <= max; };
  const context = Object.freeze({ measure, fits, fitsWorstCase });
  let idSlack;
  try { idSlack = frame.idSlack; } catch { idSlack = undefined; }       // геттер входа — тоже вне доверия
  const hint = hintOf(idSlack);
  if (hint !== undefined) frameSlacks.set(context, hint);
  return context;
}

/** Значимость исхода — по effect, а не только по changesData: значим любой эффект, кроме read (resource_open, resource_close,
 *  session_touch, credential_issue тоже). Инвариант defineOperation: changesData !== false ⇒ effect !== 'read'. */
export function isSignificantOutcome(op) {
  return op !== null && typeof op === 'object' && typeof op.effect === 'string' && op.effect !== 'read';
}

/** До отправки: значимые вызовы и чтение S2 только по операторской ссылке. */
export function outcomeBeforeSend(op) {
  const sessionRead = op?.sessionClass === 'S2' && op.refs?.length === 1 && op.refs[0].kind === 'session';
  return sessionRead || isSignificantOutcome(op) ? 'not_sent' : null;
}

// Доказательство найденного ключа (частичный внутренний Open): значение закрыто в WeakMap этого модуля. Читать вправе только session.mjs и
// refs.mjs (проверяет test/kernel-hygiene.test.mjs); в JSON и в выдачу доказательство не попадает.
const keyProofs = new WeakMap();
export function createKeyProof(key) {
  if (typeof key !== 'string' || key.length === 0) throw new TypeError('createKeyProof: ключ — непустая строка');
  const proof = Object.freeze({});
  keyProofs.set(proof, key);
  return proof;
}
export function openKeyProof(proof) {
  if (!keyProofs.has(proof)) throw new TypeError('openKeyProof: не доказательство ключа');
  return keyProofs.get(proof);
}

// Приватный перенос метаданных удаления ключа (проектное решение): пути, ключи и кандидаты для ErrorMessage живут в WeakMap этого модуля, а не свойствами Parsed — они не
// перечислимы, не попадают в JSON, копии и снимки. Записывает разбор ответа (operation*), читает только сеанс (session*; проверяет test/kernel-hygiene.test.mjs).
const omissions = new WeakMap();
const NO_OMISSION = Object.freeze({ paths: Object.freeze([]), keys: Object.freeze([]) });
export function sealOmission(parsed, omission) {
  if (parsed === null || typeof parsed !== 'object' || !Array.isArray(omission?.paths) || !Array.isArray(omission?.keys)) throw new TypeError('sealOmission: нужны Parsed и {paths, keys}');
  const { messageKeyCandidates } = omission;
  omissions.set(parsed, Object.freeze({
    paths: Object.freeze([...omission.paths]), keys: Object.freeze(omission.keys.filter((key) => typeof key === 'string' && key.length > 0)),
    ...(messageKeyCandidates?.length ? { messageKeyCandidates: Object.freeze([...messageKeyCandidates]) } : {}),
  }));
  return parsed;
}
/** Метаданные удаления для Parsed; без запечатывания (двойник, отказ, пустая квитанция) — пустые. */
export function openOmission(parsed) {
  return omissions.get(parsed) ?? NO_OMISSION;
}

