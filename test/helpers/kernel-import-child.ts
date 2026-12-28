// Дочерний процесс test/kernel-stubs.test.ts: только импортирует индекс ядра (src/kernel/index.ts) под --permission без записи; побочных эффектов при импорте быть не должно (ни соединений, ни вывода).
import * as kernel from '../../src/kernel/index.ts';

if (Object.keys(kernel).length < 30) throw new Error('мало экспортов');
