// Synthetic data files for the documentation generators: notes of the operations written in parts, and a temporary data/docs root for the command-line runs.
// The real notes (data/notes/part-*.json) are written by people; tests never depend on them.
import { cp, mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { REGISTRY } from '../../src/registry.mjs';

export const NAMES = Object.freeze(REGISTRY.map((entry) => entry.name).sort());
const REAL_VERIFICATION = new URL('../../data/verification.json', import.meta.url);

/** Notes of the given names: one purpose and one note per language (counts equal); English text has no Cyrillic, Russian text has. */
export function syntheticNotes(names = NAMES) {
  return Object.fromEntries(names.map((name) => [name, {
    purpose: { en: `Synthetic purpose of ${name}.`, ru: `Синтетическое назначение операции ${name}.` },
    notes: { en: [`Synthetic note about ${name}.`], ru: [`Синтетическая заметка об операции ${name}.`] },
  }]));
}

/** Splits a notes object into `count` JSON texts (parts) by name order. */
export function splitParts(notes, count = 3) {
  const names = Object.keys(notes).sort();
  return Array.from({ length: count }, (_, index) => JSON.stringify(Object.fromEntries(names.filter((_, i) => i % count === index).map((name) => [name, notes[name]])), null, 2));
}

/** Parts as the loader receives them: [{file, text}]. */
export const asParts = (texts) => texts.map((text, index) => ({ file: `data/notes/part-${index + 1}.json`, text }));

/** A temporary root with data/verification.json (a copy of the real one unless `verification` is given) and data/notes/part-N.json; returns { root, data, docs }. */
export async function makeRoot({ notes = syntheticNotes(), parts = 3, verification } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'pn3-docdata-'));
  const data = join(root, 'data'), docs = join(root, 'docs');
  await mkdir(join(data, 'notes'), { recursive: true });
  await mkdir(docs, { recursive: true });
  if (verification === undefined) await cp(REAL_VERIFICATION, join(data, 'verification.json'));
  else await writeFile(join(data, 'verification.json'), verification, 'utf8');
  if (notes !== null) await Promise.all(splitParts(notes, parts).map((text, index) => writeFile(join(data, 'notes', `part-${index + 1}.json`), text, 'utf8')));
  return { root, data, docs };
}
