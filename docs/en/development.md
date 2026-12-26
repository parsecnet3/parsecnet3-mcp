# Development

[Contents](index.md) · [Русский](../ru/development.md) · [Contributing](../../CONTRIBUTING.md)

Work from the project directory with Node.js 26.14.0. Sources use ESM and only built-in runtime dependencies. Keep test inputs synthetic; local checks must not depend on a real ParsecNET endpoint or real credentials.

| Command | Purpose |
|---|---|
| `npm start` | Start the stdio process; for a manual pipe or MCP host invoke `node src/server.mjs` directly to avoid launcher output |
| `npm test` | Run the standard test suite |
| `npm run test:acceptance` | Run acceptance checks |
| `npm run test:sdk` | Compare with trusted local SDK files; separate from public CI |
| `npm --silent run test:excerpts -- --source <file-or-folder>` | Compare the public files with passages quoted in your own local Markdown notes; separate from public CI and from `npm test` |
| `npm run docs:check` | Check generated documentation |
| `npm run release:check` | Run the release checks |

**Excerpt check.** `npm --silent run test:excerpts -- --source <file-or-folder> [--source <...>]` (or `node scripts/test-excerpts.mjs --source <file-or-folder> [--source <...>]`) reads Markdown files you hold locally (a folder is searched recursively) and looks for runs of at least 8 words or 40 characters, after normalization, that a text file of the repository shares with their quoted passages.

**Do not drop `--silent`.** A plain `npm run` prints the whole command line of the script, arguments included, so the path of your local source would appear in the terminal and in its log. With `--silent`, or when running the script with `node`, the path is not printed; the launcher and the tests print only counts.

Every `--source` you name is mandatory. Pass at least one; an empty path or an unknown option is refused with exit code 2 before anything runs. Before the tests start, the launcher reads each source once: it must hold a Markdown file and contribute at least one usable fragment (a quoted passage that is long enough and is not masked away as an interface identifier or one of the project's own stock phrases). A source that contributes nothing, because it has no quoted passage, only passages below the thresholds, or only fully masked ones, is refused with exit code 2 and the message `source N contributes no usable fragments`, where N is its number; the path is never printed. An empty index in total and a tree without text files are refused as well, never reported as clean. A relative path is taken from the working folder of the command (with `node` the folder you run it in, with `npm run` the repository root) and is made absolute once, before the check; the tests receive the same absolute paths. Paths reach the tests as a JSON array in the child's environment, so a path may contain `;` or `:`.

Exit codes: `0` nothing shared; `1` a test failed or a shared run was found; `2` bad arguments or a source that cannot be used. For each source the counts show files / quoted passages / usable index windows, then the public files checked. For a one-off list of findings run `node scripts/check-excerpts.mjs --source <...> [--tree <root>] [--min-words <n>] [--min-chars <n>] [--all-quotes]` (exit codes as above); a finding is a file path with the length of the run, and no source text is printed. Without `--all-quotes` only lines that cite the vendor documentation count, so a clean result covers those passages, not every quote of your notes.

Use the [offline quickstart](quickstart.md) for a manual smoke test. The vendor SDK, WSDL and documentation are not included. See the [verification decision](../adr/0006-verification-tracks.en.md) for the distinction between public mock-based checks and local SDK comparison. When changing a public contract, update both languages and check the [reference and implementation matrix](implementation-matrix.md). Describe which checks used a mock and which, if any, were measured against an actual service. Passing a local gate does not imply field verification or compatibility with a particular MCP host.
