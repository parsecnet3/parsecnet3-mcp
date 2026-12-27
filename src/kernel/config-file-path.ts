// Вспомогательный файл модуля config-file: классификация значения ключа `tls-ca-file` ДО любого обращения к файловой системе.
// Экспорты: classifyCaPath.
// Потребляет: ничего. Ввода-вывода и node:path нет: чистая функция над строкой (проверяется таблицей без ФС).
// Допустимы только две формы: `relative` — обычный относительный путь (без буквы диска и без ведущего разделителя), разрешается от каталога файла настроек; `absolute` — полностью квалифицированный
// локальный путь `X:\…` или `X:/…`. Всё остальное → null: `C:foo` и `C:` (результат зависит от текущего каталога диска), `\foo` и `/foo` (зависит от текущего диска), UNC и префиксы `\\?\`, `\\.\`,
// потоки NTFS и любое иное `:`, управляющие символы, пустая или слишком длинная строка. Имена устройств (CON, NUL…) здесь не разбираются — их отвергает проверка ФС-слоя config-file.

const MAX_PATH = 4096;
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/; // C0, DEL и C1 (U+0080–U+009F)
const DEVICE_BASE = /^(?:con|prn|aux|nul|conin\$|conout\$|(?:com|lpt)[0-9\u00b9\u00b2\u00b3])$/i;

/** Windows тихо отбрасывает концевые точку и пробел компонента (`ca.pem.` → `ca.pem`), а `CON .txt` остаётся устройством: такие компоненты отвергаются (`.` и `..` — допустимы). */
function ambiguousComponent(part: string): boolean {
  if (part === '.' || part === '..') return false;
  if (part.endsWith('.') || part.endsWith(' ')) return true;
  const base = part.split('.')[0]!;   // `!`: `split` всегда возвращает хотя бы один элемент
  return base.endsWith(' ') && DEVICE_BASE.test(base.replace(/ +$/, '')); // только U+0020: U+00A0 Windows не отбрасывает
}

/**
 * Общая проверка для `--config` и `tls-ca-file`: основа КАЖДОГО исходного компонента (до нормализации, поэтому `CON\..\ca.pem` виден) не имя устройства Windows.
 * Windows отбрасывает перед расширением только U+0020 (`CON .txt` — устройство); U+00A0 и прочие пробельные символы не отбрасываются, поэтому усечение — только U+0020. `.` и `..` допустимы.
 */
export function hasDeviceComponent(path: string): boolean {
  return path.split(/[\\/]/).some((part) => part !== '.' && part !== '..' && DEVICE_BASE.test(part.split('.')[0]!.replace(/ +$/, '')));   // `!`: `split` всегда возвращает хотя бы один элемент
}

export function classifyCaPath(path: unknown): 'relative' | 'absolute' | null {
  if (typeof path !== 'string' || path.length === 0 || path.length > MAX_PATH || CONTROL.test(path)) return null;
  if (path.split(/[\\/]/).some(ambiguousComponent)) return null;
  if (/^[\\/]/.test(path)) return null;                       // ведущий разделитель: UNC, `\\?\`, `\\.\`, корень «текущего диска»
  if (/^[A-Za-z]:/.test(path)) {
    if (!/^[A-Za-z]:[\\/]/.test(path)) return null;           // `C:foo`, `C:` — зависят от текущего каталога диска
    return path.slice(2).includes(':') ? null : 'absolute';   // поток NTFS или вторая буква диска
  }
  return path.includes(':') ? null : 'relative';
}
