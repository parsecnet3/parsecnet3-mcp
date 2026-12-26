// Readers and validators of the public data files that feed the generated documentation:
//   data/verification.json   — verification status of every SDK name (confirmed | conditional | not_called) with a short reason for the non-confirmed ones;
//   data/notes/part-1.json, part-2.json, part-3.json — text notes of the operations (purpose and notes in English and Russian), written in parts and merged here.
// The parsers are pure (text in, structure out) so that tests can feed synthetic input; the loaders add only the file-system access.
import { readFile } from 'node:fs/promises';

export const DATA_ROOT = new URL('../../data/', import.meta.url);
export const STATUSES = Object.freeze(['confirmed', 'conditional', 'not_called']);
export const LANGS = Object.freeze(['en', 'ru']);
const CYRILLIC = /[\u0400-\u04FF]/;
const CONTROL = /[\u0000-\u001f\u007f]/;
const GUARD_NAME = /^[A-Za-z][A-Za-z0-9]*$/;
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

/** A single-line text: non-empty string, no control characters, limited length; English text has no Cyrillic letters, Russian text has some when `needsCyrillic`. */
function checkText(value, where, lang, { max = 1200, needsCyrillic = false } = {}) {
  if (typeof value !== 'string' || value.trim() === '' || value !== value.trim()) throw new Error(`${where}: expected a non-empty trimmed string.`);
  if (CONTROL.test(value) || [...value].length > max) throw new Error(`${where}: control characters or more than ${max} characters.`);
  if (lang === 'en' && CYRILLIC.test(value)) throw new Error(`${where}: Cyrillic letters in an English text.`);
  if (lang === 'ru' && needsCyrillic && !CYRILLIC.test(value)) throw new Error(`${where}: the Russian text contains no Russian letters.`);
}

/**
 * `JSON.parse` keeps the last of two equal keys and says nothing, so a repeated property would silently replace an earlier one. This scan of the SOURCE text (it must be
 * valid JSON already) refuses a repeated property in any object, nested ones included; keys are compared after unescaping ("a" and "\u0061" are the same key).
 */
export function assertNoDuplicateKeys(text, where) {
  const frames = [];
  const here = () => frames.map((frame) => frame.via).filter((via) => via !== null).join('.') || '(root)';
  let via = null;
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    const top = frames[frames.length - 1];
    if (char === '"') {
      let end = i + 1;
      while (text[end] !== '"') end += text[end] === '\\' ? 2 : 1;
      if (top?.kind === 'object' && top.expectKey) {
        const key = JSON.parse(text.slice(i, end + 1));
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

const sorted = (names) => [...names].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
function coverage(found, expected, where) {
  const known = new Set(expected);
  const unknown = sorted(found.filter((name) => !known.has(name)));
  if (unknown.length > 0) throw new Error(`${where}: unknown SDK names: ${unknown.slice(0, 8).join(', ')}${unknown.length > 8 ? ` … (${unknown.length})` : ''}.`);
  const have = new Set(found);
  const missing = sorted(expected.filter((name) => !have.has(name)));
  if (missing.length > 0) throw new Error(`${where}: no entry for ${missing.length} of ${expected.length} SDK names, for example: ${missing.slice(0, 8).join(', ')}.`);
}

/**
 * @param {string} text JSON text of data/verification.json
 * @param {readonly string[]} names every SDK name of the registry
 * @returns {Map<string, {status: string, reason?: {en: string, ru: string}}>}
 */
export function parseVerification(text, names) {
  const where = 'data/verification.json';
  let json;
  try { json = JSON.parse(text); } catch { throw new Error(`${where}: not valid JSON.`); }
  assertNoDuplicateKeys(text, where);
  if (!isObject(json) || json.format !== 1 || !isObject(json.operations) || Object.keys(json).some((key) => key !== 'format' && key !== 'operations')) throw new Error(`${where}: expected {"format": 1, "operations": {…}}.`);
  const out = new Map();
  for (const [name, entry] of Object.entries(json.operations)) {
    if (!GUARD_NAME.test(name) || !isObject(entry)) throw new Error(`${where}: bad entry ${JSON.stringify(name)}.`);
    if (!STATUSES.includes(entry.status)) throw new Error(`${where}: ${name}: status must be one of ${STATUSES.join(', ')}.`);
    const keys = Object.keys(entry).sort().join(',');
    if (entry.status === 'confirmed') {
      if (keys !== 'status') throw new Error(`${where}: ${name}: a confirmed entry has no other fields.`);
      out.set(name, Object.freeze({ status: entry.status }));
    } else {
      if (keys !== 'reason,status' || !isObject(entry.reason) || Object.keys(entry.reason).sort().join(',') !== 'en,ru') throw new Error(`${where}: ${name}: a ${entry.status} entry needs "reason" with "en" and "ru".`);
      for (const lang of LANGS) checkText(entry.reason[lang], `${where}: ${name}: reason.${lang}`, lang, { max: 600, needsCyrillic: true });
      out.set(name, Object.freeze({ status: entry.status, reason: Object.freeze({ en: entry.reason.en, ru: entry.reason.ru }) }));
    }
  }
  coverage([...out.keys()], names, where);
  return out;
}

/**
 * @param {Array<{file: string, text: string}>} parts the parts of data/notes in file-name order
 * @param {readonly string[]} names every SDK name of the registry
 * @returns {Map<string, {purpose: {en: string, ru: string}, notes: {en: string[], ru: string[]}}>}
 */
export function parseNotes(parts, names) {
  if (parts.length === 0) throw new Error('data/notes: no part files (data/notes/part-1.json, part-2.json, part-3.json) found; the operation notes are required for every SDK name.');
  const out = new Map();
  const owner = new Map();
  for (const { file, text } of parts) {
    let json;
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
        notes[lang].forEach((item, index) => checkText(item, `${where}: notes.${lang}[${index}]`, lang, { max: 800 }));
      }
      owner.set(name, file);
      out.set(name, Object.freeze({ purpose: Object.freeze({ en: purpose.en, ru: purpose.ru }), notes: Object.freeze({ en: Object.freeze([...notes.en]), ru: Object.freeze([...notes.ru]) }) }));
    }
  }
  coverage([...out.keys()], names, 'data/notes');
  return out;
}

export const loadVerification = async (names, root = DATA_ROOT) => parseVerification(await readFile(new URL('verification.json', root), 'utf8'), names);

/** The only files of data/notes that are read, by their full names. Any other file in the folder is never opened, whatever it is called. */
export const NOTE_PARTS = Object.freeze(['part-1.json', 'part-2.json', 'part-3.json']);

/** Reads exactly the three parts of NOTE_PARTS; a missing or unreadable part is a refusal, and an extra file never replaces it. */
export async function loadNotes(names, root = DATA_ROOT) {
  const dir = new URL('notes/', root);
  const parts = [];
  for (const file of NOTE_PARTS) {
    let text;
    try { text = await readFile(new URL(file, dir), 'utf8'); } catch { throw new Error(`data/notes: the part file data/notes/${file} is missing or unreadable; exactly ${NOTE_PARTS.join(', ')} are read.`); }
    parts.push({ file: `data/notes/${file}`, text });
  }
  return parseNotes(parts, names);
}
