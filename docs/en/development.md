# Development

[Contents](index.md) · [Русский](../ru/development.md) · [Contributing](../../CONTRIBUTING.md)

Work from the project directory with Node.js 26.14.0. Sources use ESM and only built-in runtime dependencies. Keep test inputs synthetic; local checks must not depend on a real ParsecNET endpoint or real credentials.

Run `npm ci --ignore-scripts` once in a fresh checkout: it installs the type checker (see [Supply of the development tools](#supply-of-the-development-tools)). The server itself needs no installation and no `node_modules`.

| Command | Purpose |
|---|---|
| `npm start` | Start the stdio process; for a manual pipe or MCP host invoke `node src/server.mjs` directly to avoid launcher output |
| `npm run typecheck` | Strict type check (`tsc --noEmit`) of the TypeScript files; nothing is built or written |
| `npm test` | Run the standard test suite (`test/*.test.mjs` and `test/*.test.ts`) |
| `npm run test:acceptance` | Run acceptance checks (`acceptance/*.test.mjs` and `acceptance/*.test.ts`) |
| `npm run test:sdk` | Compare with trusted local SDK files; separate from public CI |
| `npm --silent run test:excerpts -- --source <file-or-folder>` | Compare the public files with passages quoted in your own local Markdown notes; separate from public CI and from `npm test` |
| `npm run docs:check` | Check generated documentation |
| `npm run release:check` | Run the release checks |

## Native TypeScript

The project moves to TypeScript that Node.js 26.14.0 runs directly: no build step, no `dist`, no loader (see the [decision](../adr/0007-native-typescript.en.md)). New code and new tests are `.ts` files; imports of `.ts` modules carry the extension and type-only imports use `import type`. Only syntax that can be erased is allowed (no `enum`, `namespace` or parameter properties), `any` and the suppression comments for the type checker are not used. Node.js strips the types without checking them, so `npm run typecheck` is the gate for types. Not yet done: the sources of the server are still `.mjs` and the entry stays `src/server.mjs`; they are renamed in later steps. A module exists in one extension only: the same name as `.mjs` and `.ts` is refused by the checks, never resolved by choice. The test contours take both `*.test.mjs` and `*.test.ts`; a mask that matches nothing fails the release check.

### Supply of the development tools

The only installed packages are development tools, pinned by exact version and by the `integrity` value in the committed `package-lock.json`: `typescript@6.0.3`, `@types/node@26.6.12` and its only dependency `undici-types@8.9.0`. The server has no runtime dependencies. Install only with `npm ci --ignore-scripts` (or `npm install --save-exact --ignore-scripts` when the decision changes); do not run `npx` and do not add a package without a new decision. `npm run release:check` reads the manifest and the lock file as data and fails on a changed pin or integrity value, an extra package, a runtime dependency, a range instead of an exact version, an install script, or a missing lock file; the shape of the CI install step (`npm ci --ignore-scripts`, then the type check) is pinned by `npm test`. The `integrity` values are the ones approved for the project, and the installed tree is checked with `npm audit` and `npm audit signatures`; repeat both after any change of the lock file.

**Excerpt check.** `npm --silent run test:excerpts -- --source <file-or-folder> [--source <...>]` (or `node scripts/test-excerpts.mjs --source <file-or-folder> [--source <...>]`) reads Markdown files you hold locally (a folder is searched recursively) and looks for runs of at least 8 words or 40 characters, after normalization, that a text file of the repository shares with their quoted passages.

**Do not drop `--silent`.** A plain `npm run` prints the whole command line of the script, arguments included, so the path of your local source would appear in the terminal and in its log. With `--silent`, or when running the script with `node`, the path is not printed; the launcher and the tests print only counts.

Every `--source` you name is mandatory. Pass at least one; an empty path or an unknown option is refused with exit code 2 before anything runs. Before the tests start, the launcher reads each source once: it must hold a Markdown file and contribute at least one usable fragment (a quoted passage that is long enough and is not masked away as an interface identifier or one of the project's own stock phrases). A source that contributes nothing, because it has no quoted passage, only passages below the thresholds, or only fully masked ones, is refused with exit code 2 and the message `source N contributes no usable fragments`, where N is its number; the path is never printed. An empty index in total and a tree without text files are refused as well, never reported as clean. A relative path is taken from the working folder of the command (with `node` the folder you run it in, with `npm run` the repository root) and is made absolute once, before the check; the tests receive the same absolute paths. Paths reach the tests as a JSON array in the child's environment, so a path may contain `;` or `:`.

Exit codes: `0` nothing shared; `1` a test failed or a shared run was found; `2` bad arguments or a source that cannot be used. For each source the counts show files / quoted passages / usable index windows, then the public files checked. For a one-off list of findings run `node scripts/check-excerpts.mjs --source <...> [--tree <root>] [--min-words <n>] [--min-chars <n>] [--all-quotes]` (exit codes as above); a finding is a file path with the length of the run, and no source text is printed. Without `--all-quotes` only lines that cite the vendor documentation count, so a clean result covers those passages, not every quote of your notes.

Use the [offline quickstart](quickstart.md) for a manual smoke test. The vendor SDK, WSDL and documentation are not included. See the [verification decision](../adr/0006-verification-tracks.en.md) for the distinction between public mock-based checks and local SDK comparison. When changing a public contract, update both languages and check the [reference and implementation matrix](implementation-matrix.md). Describe which checks used a mock and which, if any, were measured against an actual service. Passing a local gate does not imply field verification or compatibility with a particular MCP host.
