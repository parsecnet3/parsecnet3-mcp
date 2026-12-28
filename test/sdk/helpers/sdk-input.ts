// Inputs of the second contour (SDK comparison). They are passed explicitly and are never searched for:
//   PARSECNET_SDK_WSDL         path of IntegrationService.wsdl from the SDK distribution you hold a licence for;
//   PARSECNET_SDK_WSDL_SHA256  expected SHA-256 of that file (default: the pin of data/sdk-release.json).
// `npm run test:sdk -- --wsdl <path> [--wsdl-sha256 <hex>]` sets the path and, only when the flag is given, the hash: the launcher drops a hash left in the caller's
// environment, so the order is flag, then the release pin. Running `node --test test/sdk/` directly without the path fails with a clear message.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

export const PATH_VARIABLE = 'PARSECNET_SDK_WSDL';
export const HASH_VARIABLE = 'PARSECNET_SDK_WSDL_SHA256';
export const PINNED: { readonly release: string; readonly operationCount: number; readonly wsdlSha256: string } = JSON.parse(readFileSync(new URL('../../../data/sdk-release.json', import.meta.url), 'utf8'));

/** Reads and verifies the SDK contract file. Throws an Error with an actionable message (never prints file content). */
export function loadWsdl() {
  const path = process.env[PATH_VARIABLE];
  if (path === undefined || path === '') {
    throw new Error(`Second contour (SDK comparison): set ${PATH_VARIABLE} to the path of IntegrationService.wsdl, or run: npm run test:sdk -- --wsdl <path> [--wsdl-sha256 <hex>]`);
  }
  let bytes;
  try { bytes = readFileSync(path); } catch { throw new Error(`Second contour (SDK comparison): the file named by ${PATH_VARIABLE} cannot be read`); }
  const expected = process.env[HASH_VARIABLE] || PINNED.wsdlSha256;
  const actual = createHash('sha256').update(bytes).digest('hex');
  if (actual !== expected) {
    throw new Error('Second contour (SDK comparison): the SHA-256 of the WSDL differs from the expected value. Review the new SDK release; the pin is never updated automatically.');
  }
  return { bytes, text: bytes.toString('utf8'), sha256: actual };
}
