// Readers and validators of the public data files that feed the generated documentation:
//   data/verification.json   — verification status of every SDK name (confirmed | conditional | not_called) with a short reason for the non-confirmed ones;
//   data/notes/part-1.json, part-2.json, part-3.json — text notes of the operations (purpose and notes in English and Russian), written in parts and merged here.
// The parsers are pure (text in, structure out) so that tests can feed synthetic input; the loaders add only the file-system access.
import { readFile } from 'node:fs/promises';

export const DATA_ROOT = new URL('../../data/', import.meta.url);
export const STATUSES = Object.freeze(['confirmed', 'conditional', 'not_called'] as const);
export const LANGS = Object.freeze(['en', 'ru'] as const);
export type VerificationStatus = (typeof STATUSES)[number];
export type Lang = (typeof LANGS)[number];
/** A text in the two languages of the documentation. */
export interface LocalizedText { readonly en: string; readonly ru: string }
/** One entry of data/verification.json: a status and, for a status other than `confirmed`, the reason in both languages. */
/** A confirmed entry has no reason; a conditional or an uncalled one always has it (`parseVerification` refuses anything else). */
export type VerificationEntry = Readonly<{ status: 'confirmed'; reason?: undefined } | { status: Exclude<VerificationStatus, 'confirmed'>; reason: LocalizedText }>;
/** One entry of data/notes: the purpose of an operation and its notes, in both languages. */
export interface NoteEntry { readonly purpose: LocalizedText; readonly notes: { readonly en: readonly string[]; readonly ru: readonly string[] } }
const CYRILLIC = /[\u0400-\u04FF]/;
const CONTROL = /[\u0000-\u001f\u007f]/;
const GUARD_NAME = /^[A-Za-z][A-Za-z0-9]*$/;
const isObject = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);

/** A single-line text: non-empty string, no control characters, limited length; English text has no Cyrillic letters, Russian text has some when `needsCyrillic`. */
function checkText(value: unknown, where: string, lang: Lang, { max = 1200, needsCyrillic = false }: { readonly max?: number; readonly needsCyrillic?: boolean } = {}): void {
  if (typeof value !== 'string' || value.trim() === '' || value !== value.trim()) throw new Error(`${where}: expected a non-empty trimmed string.`);
  if (CONTROL.test(value) || [...value].length > max) throw new Error(`${where}: control characters or more than ${max} characters.`);
  if (lang === 'en' && CYRILLIC.test(value)) throw new Error(`${where}: Cyrillic letters in an English text.`);
  if (lang === 'ru' && needsCyrillic && !CYRILLIC.test(value)) throw new Error(`${where}: the Russian text contains no Russian letters.`);
}

/**
 * `JSON.parse` keeps the last of two equal keys and says nothing, so a repeated property would silently replace an earlier one. This scan of the SOURCE text (it must be
 * valid JSON already) refuses a repeated property in any object, nested ones included; keys are compared after unescaping ("a" and "\u0061" are the same key).
 */
export function assertNoDuplicateKeys(text: string, where: string): void {
  const frames: Array<{ kind: 'object' | 'array'; via: string | null; keys: Set<string>; expectKey: boolean; lastKey: string | null; count: number }> = [];
  const here = (): string => frames.map((frame) => frame.via).filter((via) => via !== null).join('.') || '(root)';
  let via: string | null = null;
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    const top = frames[frames.length - 1];
    if (char === '"') {
      let end = i + 1;
      while (text[end] !== '"') end += text[end] === '\\' ? 2 : 1;
      if (top?.kind === 'object' && top.expectKey) {
        const key: string = JSON.parse(text.slice(i, end + 1));
        if (top.keys.has(key)) throw new Error(`${where}: duplicate key ${JSON.stringify(key)} in ${here()}.`);
        top.keys.add(key);
        top.expectKey = false;
        top.lastKey = key;
      }
      i = end;
    } else if (char === '{' || char === '[') {
      const parent = frames[frames.length - 1];
      via = parent === undefined ? null : parent.kind === 'object' ? parent.lastKey : `[${parent.count}]`;
      frames.push({ kind: char === '{' ? 'object' : 'array', via, keys: new Set(), expectKey: char === '{', lastKey: null, count: 0 });
    } else if (char === '}' || char === ']') frames.pop();
    else if (char === ',' && top !== undefined) {
      if (top.kind === 'object') top.expectKey = true; else top.count += 1;
    }
  }
}

const sorted = (names: Iterable<string>): string[] => [...names].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
function coverage(found: readonly string[], expected: readonly string[], where: string): void {
  const known = new Set(expected);
  const unknown = sorted(found.filter((name) => !known.has(name)));
  if (unknown.length > 0) throw new Error(`${where}: unknown SDK names: ${unknown.slice(0, 8).join(', ')}${unknown.length > 8 ? ` … (${unknown.length})` : ''}.`);
  const have = new Set(found);
  const missing = sorted(expected.filter((name) => !have.has(name)));
  if (missing.length > 0) throw new Error(`${where}: no entry for ${missing.length} of ${expected.length} SDK names, for example: ${missing.slice(0, 8).join(', ')}.`);
}

/**
 * @param text JSON text of data/verification.json
 * @param names every SDK name of the registry
 */
export function parseVerification(text: string, names: readonly string[]): Map<string, VerificationEntry> {
  const where = 'data/verification.json';
  let json: unknown;
  try { json = JSON.parse(text); } catch { throw new Error(`${where}: not valid JSON.`); }
  assertNoDuplicateKeys(text, where);
  if (!isObject(json) || json.format !== 1 || !isObject(json.operations) || Object.keys(json).some((key) => key !== 'format' && key !== 'operations')) throw new Error(`${where}: expected {"format": 1, "operations": {…}}.`);
  const out = new Map<string, VerificationEntry>();
  for (const [name, entry] of Object.entries(json.operations)) {
    if (!GUARD_NAME.test(name) || !isObject(entry)) throw new Error(`${where}: bad entry ${JSON.stringify(name)}.`);
    if (!(STATUSES as readonly unknown[]).includes(entry.status)) throw new Error(`${where}: ${name}: status must be one of ${STATUSES.join(', ')}.`);
    const keys = Object.keys(entry).sort().join(',');
    if (entry.status === 'confirmed') {
      if (keys !== 'status') throw new Error(`${where}: ${name}: a confirmed entry has no other fields.`);
      out.set(name, Object.freeze({ status: entry.status }));
    } else {
      if (keys !== 'reason,status' || !isObject(entry.reason) || Object.keys(entry.reason).sort().join(',') !== 'en,ru') throw new Error(`${where}: ${name}: a ${entry.status} entry needs "reason" with "en" and "ru".`);
      for (const lang of LANGS) checkText(entry.reason[lang], `${where}: ${name}: reason.${lang}`, lang, { max: 600, needsCyrillic: true });
      // The status is one of STATUSES (checked above) and both texts passed `checkText`: the compiler cannot follow either through `unknown`.
      out.set(name, Object.freeze({ status: entry.status as Exclude<VerificationStatus, 'confirmed'>, reason: Object.freeze({ en: entry.reason.en as string, ru: entry.reason.ru as string }) }));
    }
  }
  coverage([...out.keys()], names, where);
  return out;
}

/**
 * @param parts the parts of data/notes in file-name order
 * @param names every SDK name of the registry
 */
export function parseNotes(parts: ReadonlyArray<{ readonly file: string; readonly text: string }>, names: readonly string[]): Map<string, NoteEntry> {
  if (parts.length === 0) throw new Error('data/notes: no part files (data/notes/part-1.json, part-2.json, part-3.json) found; the operation notes are required for every SDK name.');
  const out = new Map<string, NoteEntry>();
  const owner = new Map<string, string>();
  for (const { file, text } of parts) {
    let json: unknown;
    try { json = JSON.parse(text); } catch { throw new Error(`${file}: not valid JSON.`); }
    assertNoDuplicateKeys(text, file);
    if (!isObject(json)) throw new Error(`${file}: expected an object keyed by SDK name.`);
    for (const [name, entry] of Object.entries(json)) {
      const where = `${file}: ${name}`;
      if (!GUARD_NAME.test(name)) throw new Error(`${file}: bad key ${JSON.stringify(name)}.`);
      if (owner.has(name)) throw new Error(`${where}: duplicate, already defined in ${owner.get(name)}.`);
      if (!isObject(entry) || Object.keys(entry).sort().join(',') !== 'notes,purpose') throw new Error(`${where}: expected exactly "purpose" and "notes".`);
      const { purpose, notes } = entry;
      if (!isObject(purpose) || Object.keys(purpose).sort().join(',') !== 'en,ru') throw new Error(`${where}: "purpose" needs "en" and "ru".`);
      if (!isObject(notes) || Object.keys(notes).sort().join(',') !== 'en,ru' || !Array.isArray(notes.en) || !Array.isArray(notes.ru)) throw new Error(`${where}: "notes" needs the arrays "en" and "ru".`);
      if (notes.en.length !== notes.ru.length) throw new Error(`${where}: "notes" has ${notes.en.length} English and ${notes.ru.length} Russian items; the counts must be equal.`);
      if (notes.en.length > 12) throw new Error(`${where}: more than 12 notes.`);
      for (const lang of LANGS) {
        checkText(purpose[lang], `${where}: purpose.${lang}`, lang, { max: 600, needsCyrillic: true });
        // Both `notes.en` and `notes.ru` were checked to be arrays above; the compiler narrows the two names, not the indexed access.
        (notes[lang] as unknown[]).forEach((item, index) => checkText(item, `${where}: notes.${lang}[${index}]`, lang, { max: 800 }));
      }
      owner.set(name, file);
      // The texts of `purpose` passed `checkText` above.
      out.set(name, Object.freeze({ purpose: Object.freeze({ en: purpose.en as string, ru: purpose.ru as string }), notes: Object.freeze({ en: Object.freeze([...notes.en]), ru: Object.freeze([...notes.ru]) }) }));
    }
  }
  coverage([...out.keys()], names, 'data/notes');
  return out;
}

export const loadVerification = async (names: readonly string[], root: URL = DATA_ROOT): Promise<Map<string, VerificationEntry>> => parseVerification(await readFile(new URL('verification.json', root), 'utf8'), names);

/** The only files of data/notes that are read, by their full names. Any other file in the folder is never opened, whatever it is called. */
export const NOTE_PARTS = Object.freeze(['part-1.json', 'part-2.json', 'part-3.json']);

/** Reads exactly the three parts of NOTE_PARTS; a missing or unreadable part is a refusal, and an extra file never replaces it. */
export async function loadNotes(names: readonly string[], root: URL = DATA_ROOT): Promise<Map<string, NoteEntry>> {
  const dir = new URL('notes/', root);
  const parts: Array<{ file: string; text: string }> = [];
  for (const file of NOTE_PARTS) {
    let text: string;
    try { text = await readFile(new URL(file, dir), 'utf8'); } catch { throw new Error(`data/notes: the part file data/notes/${file} is missing or unreadable; exactly ${NOTE_PARTS.join(', ')} are read.`); }
    parts.push({ file: `data/notes/${file}`, text });
  }
  return parseNotes(parts, names);
}
