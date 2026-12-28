// Arguments and child environment of the launcher of the second contour (scripts/test-sdk.ts). Pure, so a test can check them without the SDK files.

export const USAGE = 'usage: npm run test:sdk -- --wsdl <path-to-IntegrationService.wsdl> [--wsdl-sha256 <hex>]';
const PATH_VARIABLE = 'PARSECNET_SDK_WSDL';
const HASH_VARIABLE = 'PARSECNET_SDK_WSDL_SHA256';

/** The arguments of the launcher: the contract file and the expected hash (or `null` for the pin of the release). */
export interface SdkLaunchOptions { readonly wsdl: string; readonly hash: string | null; readonly error?: undefined }
/** The refusal of the arguments: the text to print (the exit code is 2). */
export interface SdkLaunchRefusal { readonly error: string; readonly wsdl?: undefined; readonly hash?: undefined }

export function parseArguments(argv: readonly string[]): SdkLaunchOptions | SdkLaunchRefusal {
  const options: { wsdl: string | null; hash: string | null } = { wsdl: null, hash: null };
  for (let i = 0; i < argv.length; i += 2) {
    const arg = argv[i];
    const value = argv[i + 1];
    if ((arg !== '--wsdl' && arg !== '--wsdl-sha256') || value === undefined || value.startsWith('--')) return { error: USAGE };
    if (arg === '--wsdl') options.wsdl = value; else options.hash = value;
  }
  if (options.wsdl === null) return { error: `the second contour needs the SDK contract file\n${USAGE}` };
  if (options.hash !== null && !/^[0-9a-f]{64}$/.test(options.hash)) return { error: `--wsdl-sha256 must be 64 lowercase hexadecimal digits\n${USAGE}` };
  // The compiler narrows the property `options.wsdl` (checked above), not the object that is returned.
  return options as SdkLaunchOptions;
}

/**
 * Environment of the test process. The expected hash is the flag when it is given and otherwise the release pin of data/sdk-release.json:
 * a hash left in the environment of the caller never reaches the tests, so it cannot loosen or replace the pin by accident.
 */
export function childEnv(parentEnv: Readonly<Record<string, string | undefined>>, { wsdl, hash }: { readonly wsdl: string; readonly hash: string | null }): Record<string, string | undefined> {
  // Names of environment variables are case-insensitive on Windows, so every spelling of the two names is dropped before the explicit values are set.
  const own = new Set([PATH_VARIABLE, HASH_VARIABLE].map((name) => name.toLowerCase()));
  const env = Object.fromEntries(Object.entries(parentEnv).filter(([name]) => !own.has(name.toLowerCase())));
  env[PATH_VARIABLE] = wsdl;
  if (hash !== null) env[HASH_VARIABLE] = hash;
  return env;
}
