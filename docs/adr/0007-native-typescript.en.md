# 0007 — Native TypeScript on the pinned Node.js, without a build step

[Русский](0007-native-typescript.ru.md)

## Context

The server is written as plain ES modules (`.mjs`). The shapes of the data that cross module boundaries (SOAP and XML codecs, operation declarations, the kernel contract) are described in comments and in the declaration file `contracts/kernel.d.mts`; no tool checks that the code and the declarations agree. The project pins Node.js 26.14.0, which runs TypeScript whose syntax can be erased (type annotations only) directly, without compiling it. The server has no runtime dependencies, and the operator of an instance installs nothing.

## Decision

Write all of the project's own code in TypeScript and run it directly on the pinned Node.js: erasable syntax only (no enums, namespaces or parameter properties), imports with the `.ts` extension, type-only imports marked `import type`, no build step, no `dist` directory, no runtime dependencies and no third-party loader. Node.js strips the types and does not check them, so `tsc --noEmit` is a required check for developers and in CI.

The only packages the project installs are two development tools, pinned by exact version and by the integrity value in the committed lock file: `typescript@6.0.3` and `@types/node@26.6.12` (which depends only on `undici-types@8.9.0`). Any other package needs a new decision. The policy is checked by the release check, which reads the lock file as data; how the packages were verified is recorded in [Development](../en/development.md#supply-of-the-development-tools).

The declaration file `contracts/kernel.d.mts` stays: it contains declarations, not code.

Rejected alternatives:

- Compiling into a `dist` directory. It adds a second artifact to verify, to keep in step with the sources and to run, and the code that is tested is no longer the code that is run.
- Third-party loaders or runners. They add a runtime dependency and another code-execution path to a server that runs next to a physical access control system.

The change is applied in stages. The checks and the dependency policy come first and already read both `.mjs` and `.ts` files; a module may exist in one extension only. All sources are then renamed to `.ts` in one mechanical change (the launch path becomes `src/server.ts`), with files that are not typed yet named one by one in `typing-backlog.txt` (no masks); typing proceeds in slices, each removes its files from that list (and never edits `typing-backlog.initial.txt`, the pinned snapshot of the first list, against which the driver refuses any added or swapped entry; on a pull request `scripts/check-backlog-ratchet.ts` also refuses an entry that the target branch has removed and the pull request puts back) and makes `npm run typecheck` green without hiding them, and at the end the list is empty.

## Consequences

Command line options, the JSON settings, the protocol, the schemas and the approved pins do not change. The only change visible to an operator is the launch path in the host configuration (`node src/server.ts` instead of `node src/server.mjs`) from the rename stage on; it is announced in the changelog. Running the server needs no `node_modules` and no installation.

A type error does not stop the server, because Node.js does not check types; the gate is `npm run typecheck`. Only syntax that can be erased is allowed, which excludes the TypeScript features that need generated code.

A developer runs `npm ci --ignore-scripts` once. CI installs from the lock file with install scripts disabled, then type-checks. The `hygiene` job installs nothing.

To roll back, revert the pull request of the stage: the earlier files and the earlier checks return, and the development tools can be removed with them.

## Status

Accepted; applied (2026-12-28). The stages above are finished: all sources are `.ts`, the server is started with `src/server.ts`, and every own file is typed and checked by plain `tsc --noEmit` on a strict `tsconfig.json`. The typing backlog, its snapshot and the temporary driver are deleted, and the discovery of `.mjs` is removed: a `.js`, `.mjs` or `.cjs` file in the tree is refused by the tools and the audit, not skipped. What stays for good: the ratchet (`scripts/check-backlog-ratchet.ts`, `scripts/lib/typing-policy.ts`, `test/backlog-ratchet.test.ts` and the `hygiene` step), which refuses a typing queue, the driver, a `.ts` file outside the program, a weaker `tsconfig.json` or another `typecheck` script, and `test/typescript-strictness.test.ts`, which proves that the compiler lists every own file and that no own file holds a suppression directive, the keyword `any` or a cast through `unknown`.
