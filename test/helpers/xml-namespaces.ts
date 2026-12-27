// Test helper: the namespace declarations of an XML text. The tests look for a namespace by what the text DECLARES (`xmlns="..."`, `xmlns:p="..."`), never by a substring of it, so a
// URI that merely appears inside a longer value or inside an element's text is not taken for a declaration. This is not an XML parser: the texts are the synthetic, well-formed ones of the tests.
const DECLARATION = /\sxmlns(?::[^\s=/>]+)?\s*=\s*(?:"([^"]*)"|'([^']*)')/g;

/** The values of every namespace declaration of the text (default and prefixed), in order. */
export function declaredNamespaces(text: string): string[] {
  return [...text.matchAll(DECLARATION)].map((match) => match[1] ?? match[2] ?? '');
}

/** True when the text declares the namespace `uri` exactly (any prefix, or as the default namespace). */
export function declaresNamespace(text: string, uri: string): boolean {
  return declaredNamespaces(text).some((declared) => declared === uri);
}
