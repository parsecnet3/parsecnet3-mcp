// Вспомогательный файл модуля transport: адрес и политика HTTP транспорта (defense in depth).
// Экспорты: resolveTarget.
// Потребляет: TransportConfig (contracts/kernel.d.mts). Адрес приходит ТОЛЬКО из конфигурации; parseLaunch уже проверил его (config-endpoint.ts), здесь повторная НЕЗАВИСИМАЯ проверка перед созданием
// транспорта с теми же правилами: исходные authority/порт и канонический хост (по прежним правилам проверки адреса) проверяются ДО классификации HTTP, WHATWG-нормализация (`127.1`, `0x7f.1`, регистр, точечные
// сегменты) адрес не «исправляет». Граф ядра запрещает общий импорт config↔transport, поэтому реализаций две; их совпадение закреплено дифференциальным набором входов
// (test/kernel-endpoint-differential.test.ts). Политика: HTTPS; HTTP — только при `allow-insecure-http`; удалённый HTTP (не 127.0.0.1/[::1]) — только при обоих флагах. Нарушение — TypeError.

import type { TransportConfig } from '../../contracts/kernel.d.mts';

/** Параметры соединения: схема, имя хоста (без скобок IPv6), порт, путь и признак HTTPS. */
export interface ResolvedTarget {
  readonly protocol: 'https:' | 'http:';
  readonly hostname: string;
  readonly port: number;
  readonly path: string;
  readonly secure: boolean;
}
/** Проверенные части адреса: `url` — разбор WHATWG, использованный только как контроль согласия. */
interface StrictParts { readonly scheme: 'http' | 'https'; readonly host: string; readonly port: string | undefined; readonly url: URL }

const LABEL = '[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?';
const HOST_RE = new RegExp(`^${LABEL}(?:\\.${LABEL})*$`);
const IPV6_RE = /^\[[0-9A-Fa-f:.]{2,45}\]$/;
const PORT_RE = /^[1-9][0-9]{0,4}$/;
const SEGMENT_RE = /^[A-Za-z0-9._-]+$/;
const FILE_RE = /^[A-Za-z0-9_-][A-Za-z0-9._-]*\.asmx$/i;
const LOOPBACK = new Set(['127.0.0.1', '[::1]']);

function splitAuthority(authority: string): { host: string; port: string | undefined } | null {
  if (authority.startsWith('[')) {
    const close = authority.indexOf(']');
    if (close < 0) return null;
    const after = authority.slice(close + 1);
    if (after !== '' && !after.startsWith(':')) return null;
    return { host: authority.slice(0, close + 1), port: after === '' ? undefined : after.slice(1) };
  }
  const parts = authority.split(':');
  return parts.length > 2 ? null : { host: parts[0]!, port: parts[1] };   // `!`: `split` всегда возвращает хотя бы один элемент
}

/** Проверенные части исходной строки адреса либо `null`: схема, host и port из ИСХОДНОЙ строки, сегменты пути; WHATWG используется только как контроль согласия. */
function strictParts(raw: unknown): StrictParts | null {
  if (typeof raw !== 'string' || raw.length < 12 || raw.length > 512 || !/^[\x21-\x7e]+$/.test(raw) || /[?#@\\%;]/.test(raw)) return null;
  const scheme = raw.startsWith('https://') ? 'https' : raw.startsWith('http://') ? 'http' : null;
  if (scheme === null) return null;
  const rest = raw.slice(scheme.length + 3);
  const slash = rest.indexOf('/');
  if (slash <= 0) return null;
  const parts = splitAuthority(rest.slice(0, slash));
  if (parts === null) return null;
  const { host, port } = parts;
  const hostOk = host.startsWith('[') ? IPV6_RE.test(host) : host.length <= 253 && HOST_RE.test(host);
  if (!hostOk || (port !== undefined && (!PORT_RE.test(port) || Number(port) > 65535))) return null;
  const segments = rest.slice(slash + 1).split('/');
  if (!segments.every((segment) => SEGMENT_RE.test(segment) && !/^\.+$/.test(segment)) || !FILE_RE.test(segments[segments.length - 1]!)) return null;   // `!`: `split` всегда возвращает хотя бы один элемент
  let url: URL;
  try { url = new URL(raw); } catch { return null; }
  if (url.protocol !== `${scheme}:` || url.username !== '' || url.password !== '' || url.search !== '' || url.hash !== '' || url.hostname === '') return null;
  if (host.toLowerCase() !== url.hostname || (port !== undefined && url.port !== '' && url.port !== port)) return null;
  return { scheme, host, port, url };
}

/** `{protocol, hostname, port, path, secure}` — параметры соединения; `hostname` без скобок IPv6. */
export function resolveTarget(config: Pick<TransportConfig, 'endpoint' | 'allow-insecure-http' | 'allow-remote-http'>): ResolvedTarget {
  const invalid = () => new TypeError('transport: недопустимая конфигурация адреса');
  const parts = strictParts(config?.endpoint);
  if (parts === null) throw invalid();
  const secure = parts.scheme === 'https';
  if (!secure) {
    if (config['allow-insecure-http'] !== true) throw invalid();
    if (!LOOPBACK.has(parts.host) && config['allow-remote-http'] !== true) throw invalid();
  } else if (config['allow-insecure-http'] === true || config['allow-remote-http'] === true) throw invalid();
  const { url } = parts;
  const hostname = url.hostname.startsWith('[') ? url.hostname.slice(1, -1) : url.hostname;
  return Object.freeze({ protocol: secure ? 'https:' : 'http:', hostname, port: url.port === '' ? (secure ? 443 : 80) : Number(url.port), path: url.pathname, secure });
}
