// Дочерний процесс acceptance/kernel-stdio-helper.test.ts (предел stderr): печатает в stderr бесконечный поток строк по 1000 байт; оснастка обязана остановить накопление и прервать процесс.
const line: string = 'e'.repeat(1000) + '\n';
setInterval(() => process.stderr.write(line), 1);
