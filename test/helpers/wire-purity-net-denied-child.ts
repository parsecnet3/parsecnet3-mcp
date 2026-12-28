// Дочерний процесс test/kernel-wire-purity.test.ts (контроль): под --permission без --allow-net попытка подключения отказывает кодом ERR_ACCESS_DENIED, который процесс печатает в stdout.
import { connect } from 'node:net';

connect(9, '127.0.0.1').on('error', (error: NodeJS.ErrnoException) => process.stdout.write(String(error.code)));
