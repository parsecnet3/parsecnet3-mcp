// Подписки: независимые синтетические значения и ответы службы для тестов S2.
import type { SoapVersion } from '../../contracts/kernel.d.mts';
import { escapeText, XSI } from './expected-xml.ts';
import { xmlReply } from './op-kit.ts';
import { SKEYS, sessionRig } from './session-kit.ts';
import type { RigOptions } from './session-kit.ts';
import { NIL_GUID } from './editing-sessions-kit.ts';

export const SESSION_KEY = SKEYS.alpha;
export const SUBSCRIPTION_ID = 'F1E2D3C4-B5A6-4789-8ABC-DEF012345678';
export const DESTINATION = ' HTTPS://receiver.invalid/path%2F?a=<field>&b=🛰️ ';
export const READS = ['GetHardwareEvents', 'GetHardwareEventsResolved'];
export const WRITES = ['EventsSubscribe', 'EventsUnsubscribe', 'EventsUnsubscribeUrl'];
export const ARGS = {
  GetHardwareEvents: { fromIndex: -2147483648 },
  GetHardwareEventsResolved: { fromIndex: 2147483647 },
  EventsSubscribe: { eventFormat: -1, httpMethod: 7, urlDestination: DESTINATION },
  EventsUnsubscribe: { subscriptionID: NIL_GUID },
  EventsUnsubscribeUrl: { urlDestination: DESTINATION },
};

export function reading(name: string, items?: readonly (string | null)[] | undefined, version?: SoapVersion) {
  if (items === undefined) return xmlReply(name, '', version);
  const contents = items.map((item) => item === null
    ? `<string xmlns:i="${XSI}" i:nil="true"/>`
    : `<string>${escapeText(item)}</string>`).join('');
  return xmlReply(name, `<${name}Result>${contents}</${name}Result>`, version);
}

export function receipt(name: string, { version, result = 0, message, value, type, raw, whole }: { version?: SoapVersion; result?: number | string; message?: string | undefined; value?: string | undefined; type?: string | undefined; raw?: string | undefined; whole?: string | undefined } = {}) {
  const attrs = type === undefined ? '' : ` xmlns:i="${XSI}" i:type="${type}"`;
  const fields = raw ?? `<Result>${result}</Result>${message === undefined ? '' : `<ErrorMessage>${escapeText(message)}</ErrorMessage>`}${value ?? ''}`;
  return xmlReply(name, whole ?? `<${name}Result${attrs}>${fields}</${name}Result>`, version);
}

export function eventRig(options: RigOptions) {
  const kit = sessionRig(options);
  return { ...kit, sessionRef: kit.openRef(SESSION_KEY) };
}
