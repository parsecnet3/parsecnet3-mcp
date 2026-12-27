// Вспомогательный файл модуля config: проверка исходной строки endpoint при запуске.
// Экспорты: parseEndpoint, endpointRefusal.
// Потребляет: ничего. Правила — по прежним принципам проверки адреса: только http(s)://хост[:порт]/сегменты/Файл.asmx, без учётных данных, query, fragment,
// процентного кодирования, обратных слэшей, точечных сегментов; хост совпадает с каноническим WHATWG. Копия правил неизбежна: граф ядра (test/kernel-hygiene)
// не разрешает config и transport зависеть друг от друга или от корневого endpoint.mjs. Ошибка без значения адреса.

import type { LaunchRefusalCode } from '../../contracts/kernel.d.mts';

const LABEL = '[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?';
const HOST_RE = new RegExp(`^${LABEL}(?:\\.${LABEL})*$`);
const IPV6_RE = /^\[[0-9A-Fa-f:.]{2,45}\]$/;
const PORT_RE = /^[1-9][0-9]{0,4}$/;
const SEGMENT_RE = /^[A-Za-z0-9._-]+$/;
const FILE_RE = /^[A-Za-z0-9_-][A-Za-z0-9._-]*\.asmx$/i;
const LOOPBACK_HOSTS = new Set(['127.0.0.1', '[::1]']);

/** Разобранный адрес: схема, хост из исходной строки и признак loopback. */
export interface ParsedEndpoint { readonly scheme: 'http' | 'https'; readonly host: string; readonly loopback: boolean }
/** Отказ запуска по адресу и HTTP-флагам: код и имя флага. */
export interface EndpointRefusal { readonly code: LaunchRefusalCode; readonly flag: string }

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

/** Разбор строки endpoint: `{scheme, host, loopback}` либо `null` (недопустима). Строка не изменяется и не нормализуется. */
export function parseEndpoint(raw: unknown): ParsedEndpoint | null {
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
  let url;
  try { url = new URL(raw); } catch { return null; }
  if (url.protocol !== `${scheme}:` || url.username !== '' || url.password !== '' || url.search !== '' || url.hash !== '' || url.hostname === '') return null;
  if (host.toLowerCase() !== url.hostname || (port !== undefined && url.port !== '' && url.port !== port)) return null;
  return Object.freeze({ scheme, host, loopback: LOOPBACK_HOSTS.has(host) });
}

/**
 * Код отказа запуска для сочетания endpoint и HTTP-флагов либо `null`, если допустимо. Матрица: HTTPS — оба HTTP-флага недопустимы (`flag_conflict`);
 * HTTP на loopback — нужен `allow-insecure-http`; удалённый HTTP — оба флага; `allow-remote-http` без `allow-insecure-http` — `flag_conflict`.
 */
export function endpointRefusal(endpoint: string | undefined, insecure: boolean, remote: boolean): EndpointRefusal | null {
  if (remote && !insecure) return { code: 'flag_conflict', flag: 'allow-remote-http' };
  if (endpoint === undefined) return null;
  const parsed = parseEndpoint(endpoint);
  if (parsed === null) return { code: 'invalid_endpoint', flag: 'endpoint' };
  if (parsed.scheme === 'https') {
    if (insecure) return { code: 'flag_conflict', flag: 'allow-insecure-http' };
    return remote ? { code: 'flag_conflict', flag: 'allow-remote-http' } : null;
  }
  if (!insecure) return { code: 'insecure_http_denied', flag: 'allow-insecure-http' };
  return !parsed.loopback && !remote ? { code: 'remote_http_denied', flag: 'allow-remote-http' } : null;
}
