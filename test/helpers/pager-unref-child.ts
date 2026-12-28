// Дочерний процесс test/kernel-snapshot-ttl-cleanup.test.ts: создаёт страничный снимок со сроком в минуту штатным планировщиком (настоящий таймер) и печатает число снимков.
// Таймер не должен удерживать процесс (unref): выход происходит сразу, а не через 60 с.
import type { FrameContext, Operation } from '../../contracts/kernel.d.mts';
import { createPager } from '../../src/kernel/pagination.ts';

const pager = createPager({ maxBytes: 1 << 20, ttlMs: 60000, now: () => performance.now(), random: (n: number) => crypto.getRandomValues(new Uint8Array(n)) });
const items = Array.from({ length: 40 }, (_, i) => ({ ID: String(i).padStart(36, '0'), NAME: 'Позиция ' + i }));
const size = (r: object): number => Buffer.byteLength(JSON.stringify(r)) + 40;
const frame: FrameContext = { measure: (r) => ({ actual: size(r), max: 1500 }), fits: (r) => size(r) <= 1500, fitsWorstCase: (r) => size(r) + 770 <= 1500 };
// `as`: заглушка операции — пагинатору хватает `name` и `paging`
pager.first({ name: 'X', paging: 'local' } as Operation, items, { rootEncoding: 'items' }, frame);
console.log(pager.retained().snapshots);
