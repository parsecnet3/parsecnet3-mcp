# Working on ParsecNET 3 MCP

- Start with the [README](README.md), [contribution guide](CONTRIBUTING.md), and [decision records](docs/adr/README.md). `src/` contains the server and operation declarations, `contracts/` its public contract data, `test/` and `acceptance/` the tests, `scripts/` the local checks, and `examples/` sample configuration. Maintain `docs/en/` and `docs/ru/` together; preserve SDK identifiers.
- Use synthetic data and local mocks only. Never access a live ParsecNET service, issue commands to real equipment, or read or publish instance settings, secrets, personal data, private logs, or SDK materials.
- Never change a user's operation selection, approved pin, or ParsecNET permissions. On a hash mismatch, stop and investigate; do not update the hash to make a check pass.
- Use Node.js 26.14.0. New code and new tests are TypeScript that Node.js runs directly (erasable syntax, no build step, no `any`, no type-check suppressions, see [ADR 0007](docs/adr/0007-native-typescript.en.md)); install the pinned development tools only with `npm ci --ignore-scripts`, never with `npx`, and add no other package. Run `npm run typecheck`, `npm run test`, `npm run test:acceptance`, `npm run docs:check`, and `npm run release:check`. `node --test` is available for direct test runs. Set `REQUIRE_LOOPBACK_TLS=1` and make OpenSSL available on `PATH` for TLS checks. Report what actually ran and what it proves.

## Русский

[Правила участия и проверки](CONTRIBUTING.md#русский) · [Руководство проекта](README.ru.md)
