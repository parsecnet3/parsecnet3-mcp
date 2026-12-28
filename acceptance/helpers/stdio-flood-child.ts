// Дочерний процесс acceptance/kernel-stdio-helper.test.ts (предел вывода): печатает в stdout бесконечный поток строк по 1000 байт; оснастка обязана оборвать его по пределу и подтвердить закрытие.
const line: string = 'x'.repeat(1000) + '\n';
setInterval(() => process.stdout.write(line), 1);
