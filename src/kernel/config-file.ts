// Единственный модуль src/, которому разрешён node:fs (решения 31/32; test/hygiene.test.ts).
// Экспорты: readConfigFile, readCaFile.
// Потребляет: JsonObject, ConfigReader, CaReader (contracts/kernel.d.mts); errors.ts (LaunchRefusal); config-file-json.ts (строгий разбор с дублями ключей); config-file-pem.ts (строгий разбор PEM); config-file-path.ts (классификация пути `tls-ca-file` до обращения к ФС).
// Что проверяется: путь без UNC, без `\\.\`/`\\?\`, без имён устройств и потоков NTFS; ОБЫЧНЫЙ файл по lstat и по fstat открытого дескриптора (isFile — не ссылка, не устройство, не FIFO);
// идентичность объекта до чтения: (dev, ino) lstat и fstat сравниваются как BigInt и ОБЯЗАНЫ совпасть; ino = 0 означает «неизвестен» и совпадением не считается — отказ; dev должен быть BigInt\n// (значение 0n допустимо: на ряде файловых систем это настоящий номер тома), значения не BigInt — отказ; читается не более 1 МиБ + 1 байт,
// закрытие в finally; строгий UTF-8 (fatal:true) и JSON, корень — объект. Те же проверки — у PEM-файла `tls-ca-file` (readCaFile): путь относительно каталога файла настроек, читается один раз
// на запуск. Ошибки — LaunchRefusal (код и флаг `config` либо `tls-ca-file`) без пути и содержимого.
// ЧЕГО НЕ ПРОВЕРЯЕТСЯ (честное сужение контракта, проектное решение): на закреплённом Windows Node нельзя гарантировать, что том локальный и что в РОДИТЕЛЬСКИХ каталогах нет точек повторного разбора
// (reparse point, junction, подмонтированные тома). Локальность и доверенность каталога файла — УСЛОВИЕ ЗАПУСКА ХОСТА (записано в --help): путь задаёт хост, а не операция MCP.
// Проверка ключей — в config-schema (parseConfigObject), слияния с командной строкой нет.

import type { BigIntStats } from 'node:fs';
import { lstat, open } from 'node:fs/promises';
import type { FileHandle } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import type { JsonObject, LaunchRefusalCode } from '../../contracts/kernel.d.mts';
import { LaunchRefusal } from './errors.ts';
import { parseStrictJson } from './config-file-json.ts';
import { classifyCaPath, hasDeviceComponent } from './config-file-path.ts';
import { parseCaPem } from './config-file-pem.ts';

const LIMIT = 1024 * 1024;
// Явная подпись `never`: по ней вызовы отказа сужают типы после проверки.
const refuse: (code: LaunchRefusalCode, flag?: string) => never = (code, flag = 'config') => { throw new LaunchRefusal({ code, flag }); };

/** Путь допустим как обычный локальный: не UNC и не префикс устройства, без потоков NTFS (`:` вне буквы диска) и зарезервированных имён устройств. */
function localPath(path: unknown): boolean {
  if (typeof path !== 'string' || path.length === 0 || path.length > 4096 || path.includes('\0')) return false;
  if (/^[\\/]{2}/.test(path)) return false; // UNC, \\.\ и \\?\
  const rest = /^[A-Za-z]:/.test(path) ? path.slice(2) : path;
  if (rest.includes(':')) return false;
  return !hasDeviceComponent(rest);
}

async function readLimited(handle: FileHandle, flag: string): Promise<Buffer> {
  const buffer = Buffer.allocUnsafe(LIMIT + 1);
  let total = 0;
  while (total < buffer.length) {
    const { bytesRead } = await handle.read(buffer, total, buffer.length - total, null);
    if (bytesRead === 0) break;
    total += bytesRead;
  }
  if (total > LIMIT) refuse('config_too_large', flag);
  return buffer.subarray(0, total);
}

/** Один и тот же известный объект: dev и ino — BigInt, ino не нулевой (0n — «неизвестно»), оба совпадают (dev = 0n допустим, если одинаков). */
const sameObject = (a: BigIntStats, b: BigIntStats): boolean => typeof a.ino === 'bigint' && typeof b.ino === 'bigint' && typeof a.dev === 'bigint' && typeof b.dev === 'bigint' && a.ino !== 0n && b.ino !== 0n && a.ino === b.ino && a.dev === b.dev;

async function readBytes(path: string, flag: string): Promise<Buffer> {
  if (!localPath(path)) refuse('config_unreadable', flag);
  const before = await lstat(path, { bigint: true });
  if (!before.isFile()) refuse('config_unreadable', flag);
  const handle = await open(path, 'r');
  try {
    const info = await handle.stat({ bigint: true });
    if (!info.isFile() || !sameObject(before, info)) refuse('config_unreadable', flag);
    if (info.size > BigInt(LIMIT)) refuse('config_too_large', flag);
    return await readLimited(handle, flag);
  } finally {
    await handle.close();
  }
}

/** Байты файла по тем же правилам; любое иное исключение ФС — `config_unreadable` без текста исключения и пути. */
async function readChecked(path: string, flag: string): Promise<Buffer> {
  try {
    return await readBytes(path, flag);
  } catch (error) {
    throw error instanceof LaunchRefusal ? error : new LaunchRefusal({ code: 'config_unreadable', flag });
  }
}

export async function readConfigFile(path: string): Promise<JsonObject> {
  const bytes = await readChecked(path, 'config');
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return refuse('config_invalid_encoding');
  }
  const root = parseStrictJson(text);
  if (root === null || typeof root !== 'object' || Array.isArray(root)) refuse('config_invalid_json');
  return root;
}

/**
 * Сертификаты ключа `tls-ca-file`: путь относительно каталога файла настроек `configPath` (локальный абсолютный `X:\…`/`X:/…` остаётся как есть; остальные формы — `config_invalid_value` до ФС), затем те же проверки файла, что у настроек.
 * Не UTF-8/не PEM/не 1…64 блока CERTIFICATE → `config_invalid_value` по ключу `tls-ca-file`. Возвращает замороженный массив PEM.
 */
export async function readCaFile(configPath: string, caPath: string): Promise<readonly string[]> {
  if (typeof configPath !== 'string' || typeof caPath !== 'string') refuse('config_unreadable', 'tls-ca-file');
  // неоднозначные формы (`C:foo`, `\foo`, UNC, `\\?\`, потоки NTFS, управляющие символы) отвергаются ДО resolve и до обращения к ФС
  // hint `path_shape` отличает отказ по ФОРМЕ пути от отказа по содержимому PEM (разная фиксированная подсказка, без эха значения)
  // имена устройств проверяются по КАЖДОМУ исходному компоненту до resolve (иначе `CON\..\ca.pem` скрывается последующим `..`)
  if (classifyCaPath(caPath) !== null && hasDeviceComponent(caPath)) refuse('config_unreadable', 'tls-ca-file'); // как и прежде для имени устройства: код ФС-слоя, но до resolve и без lstat/open
  if (classifyCaPath(caPath) === null) throw new LaunchRefusal({ code: 'config_invalid_value', flag: 'tls-ca-file', hint: 'path_shape' });
  const bytes = await readChecked(resolve(dirname(resolve(configPath)), caPath), 'tls-ca-file');
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return refuse('config_invalid_value', 'tls-ca-file');
  }
  return parseCaPem(text);
}
