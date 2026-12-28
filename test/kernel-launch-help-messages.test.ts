// Сообщения отказов запуска (src/kernel/config-help.ts).
// Коды-имена свойств прототипа: код отказа, совпадающий с именем свойства прототипа (`constructor`, `__proto__`, `toString`, `hasOwnProperty`…), не даёт исключения и не печатается: причина и префикс берутся единой
//     проверкой СОБСТВЕННОГО ключа словаря; неизвестный код → `launch_refused`, фиксированный текст `запуск отклонён`.
// Подсказки: подсказка `pin_mismatch` называет реальные причины смены пина (каталог, редакция меток, состав выбора, список префиксов событий) и не говорит о контракте;
//     подсказка каталога называет единственное допустимое значение 2026.09 без упоминаний прежних значений.
import assert from 'node:assert/strict';
import test from 'node:test';
import { describeRefusal } from '../src/kernel/config-help.ts';
import { LAUNCH_REFUSAL_CODES } from '../src/kernel/errors.ts';

const UNKNOWN_TEXT = 'Ошибка запуска [launch_refused]: запуск отклонён. Подсказка: см. --help.';

test('proto_codes: коды-имена свойств прототипа — фиксированный launch_refused без исключения и без исходного имени', () => {
  const names = ['constructor', '__proto__', 'toString', 'hasOwnProperty', 'valueOf', 'isPrototypeOf', 'propertyIsEnumerable', 'toLocaleString', '__defineGetter__', '__lookupGetter__'];
  for (const code of names) {
    for (const flag of [undefined, 'endpoint', 'tls-ca-file', 'catalog']) {
      const text = describeRefusal({ code, flag });
      assert.ok(!text.includes(code), `${code}: исходное имя не в тексте`);
      assert.ok(text.startsWith('Ошибка запуска [launch_refused]: '), code);
      assert.ok(text.includes('запуск отклонён. Подсказка: см. --help.'), code);
    }
    assert.equal(describeRefusal({ code }), UNKNOWN_TEXT, code);
  }
  // тот же результат для иных неизвестных и нестроковых кодов
  for (const code of ['nope', '', undefined, null, 5, {}, []]) assert.equal(describeRefusal({ code }), UNKNOWN_TEXT, String(code));
  assert.equal(describeRefusal(undefined), UNKNOWN_TEXT);
  // контроль: известные коды по-прежнему называются
  assert.match(describeRefusal({ code: 'pin_required', flag: 'expect-selection' }), /^Ошибка запуска \[pin_required\]: ключ expect-selection: /);
  assert.ok(LAUNCH_REFUSAL_CODES.every((code: string) => !describeRefusal({ code }).startsWith('Ошибка запуска [launch_refused]') || code === 'launch_refused'), 'словарь причин покрывает все коды отказов');
});

test('pin_mismatch_hint: причины смены пина названы, «контракт» не упоминается', () => {
  const text = describeRefusal({ code: 'pin_mismatch', flag: 'expect-selection' });
  assert.equal(text, 'Ошибка запуска [pin_mismatch]: ключ expect-selection: хеш выбора не совпал с ключом expect-selection. Подсказка: изменились каталог, редакция меток, состав выбора или список префиксов событий (event-url-allow): повторите --preview и подтвердите заново.');
  assert.ok(!/контракт/i.test(text));
});

test('catalog_hint: подсказка каталога — единственное значение 2026.09, без a/b', () => {
  for (const refusal of [{ code: 'config_invalid_value', flag: 'catalog' }, { code: 'revision_mismatch', flag: 'catalog' }]) {
    const text = describeRefusal(refusal);
    assert.ok(text.includes('Подсказка: каталог — 2026.09; ключ catalog можно не указывать'), refusal.code);
    assert.ok(!/2026\.09-[ab]\b|прежн/i.test(text), `${refusal.code}: нет упоминаний прежних значений`);
  }
  assert.equal(describeRefusal({ code: 'config_invalid_value', flag: 'catalog' }), 'Ошибка запуска [config_invalid_value]: ключ catalog: каталог не соответствует редакции сборки. Подсказка: каталог — 2026.09; ключ catalog можно не указывать; это единственное допустимое значение.');
});
