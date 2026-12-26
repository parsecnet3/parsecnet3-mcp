// Launcher of the second contour (comparison with the SDK files you hold a licence for).
//   npm run test:sdk -- --wsdl <path-to-IntegrationService.wsdl> [--wsdl-sha256 <hex>]
// The path and the expected hash are passed to the tests through the environment of the child process only. The hash is the --wsdl-sha256 flag, otherwise the pin of
// data/sdk-release.json; PARSECNET_SDK_WSDL_SHA256 in the environment of the caller is ignored. Nothing is searched for, downloaded or written.
// Exit codes: 0 all passed, 1 a test failed, 2 bad arguments.
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { childEnv, parseArguments } from './lib/sdk-launch.mjs';

const options = parseArguments(process.argv.slice(2));
if (options.error !== undefined) { process.stderr.write(`${options.error}\n`); process.exit(2); }

const root = fileURLToPath(new URL('../', import.meta.url));
const result = spawnSync(process.execPath, ['--test', 'test/sdk/'], { cwd: root, env: childEnv(process.env, options), stdio: 'inherit' });
process.exit(result.status ?? 1);
