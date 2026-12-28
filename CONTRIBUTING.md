# Contributing / Как помочь проекту

[Русский](#русский)

Issues and pull requests are welcome in English or Russian. Follow the [Code of Conduct](CODE_OF_CONDUCT.md).

## Issues and pull requests

- Use the bug report or feature request form. For a bug, include the project version, Node.js version and OS, expected and actual behavior, and a minimal reproduction with synthetic data or a local mock. For a feature, describe the use case and its impact.
- Never submit real endpoints, credentials, keys, personal data, raw service logs, or SDK materials. Report vulnerabilities privately as described in [SECURITY.md](SECURITY.md), through the [private report form](https://github.com/parsecnet3/parsecnet3-mcp/security/advisories/new). For questions and ideas use [Discussions](https://github.com/parsecnet3/parsecnet3-mcp/discussions); see also [SUPPORT](.github/SUPPORT.md).
- Keep pull requests focused and state what you ran, what passed, and what you did not check. Use [Conventional Commits](https://www.conventionalcommits.org/en/v1.0.0/), for example `fix(soap): preserve rejection outcome`. Sign off **each** commit (`git commit -s`) to certify the [Developer Certificate of Origin 1.1](DCO). A sign-off is not a cryptographic signature.

## Local checks

Use Node.js **26.14.0**. The server needs no installation; for the checks run `npm ci --ignore-scripts` once (it installs the pinned type checker, see [Development](docs/en/development.md#supply-of-the-development-tools)) and `npm run typecheck` before a pull request (plain `tsc --noEmit` on a strict `tsconfig.json` that includes every own `.ts` file; no list leaves a file out, and a pull request cannot bring back a typing queue, narrow the program or relax an option, which the `hygiene` job checks). New code and new tests are TypeScript (`.ts`), see the [decision](docs/adr/0007-native-typescript.en.md). Use only synthetic inputs and local mocks. Do not connect a test to a real ParsecNET installation or controller. Make OpenSSL available on `PATH` for the TLS fixtures and set `REQUIRE_LOOPBACK_TLS=1` for the test runs so a skipped TLS check is a failure.

```text
node --test
npm run typecheck
npm run test
npm run test:acceptance
npm run docs:check
npm run release:check
```

`node --test` runs Node's test discovery directly; use the npm scripts to reproduce the CI checks.

## Checks on a pull request

Two CI jobs run on every pull request, and on pushes to `main`:

- **`hygiene`** (Ubuntu) runs `node scripts/release-check.ts --skip-tests`: the audit of the tree (private markers, internal labels, line endings), the required files, the package links and the generated pages. On a pull request it also runs the DCO check, `node scripts/check-dco.ts <base> <head>` (the base is the full reference `refs/remotes/origin/<branch>`: a short name `origin/<branch>` is taken by a tag of the same name), which requires a `Signed-off-by: Name <email>` line in every non-merge commit of the pull request, in a closing block of trailers that is valid UTF-8. To repair a missing sign-off, run `git rebase --signoff refs/remotes/origin/main` (or `git commit -s --amend` for the last commit) and push the branch again. The same job runs `node scripts/check-backlog-ratchet.ts <base> <head>`, which refuses a typing queue file, a file of the earlier type-check driver, a `.ts` file outside the program, a weaker `tsconfig.json` (`exclude`, `files`, `extends`, `references`, a missing `include` pattern, a relaxed option) and a `typecheck` script other than `tsc --noEmit`; the references are full (`refs/remotes/origin/<branch>` and a commit id). The typing backlog is closed for good and this check stays.
- **`checks`** (Ubuntu and Windows) checks the dependency policy (`node scripts/check-dependency-policy.ts`, before anything is installed), installs the development tools with `npm ci --ignore-scripts`, then runs `npm run typecheck`, `npm run test`, `npm run test:acceptance`, `npm run docs:check` and `npm run release:check`, with `REQUIRE_LOOPBACK_TLS=1`.

A pull request is merged only when both jobs have passed. Pull requests are merged with **squash**: the branch becomes one commit on `main`, so keep the pull request title in the Conventional Commits form.

## SDK operation changes

Keep the exact SDK operation name. Update the declaration, registry, and both English and Russian operation cards together. Cover argument and response shape, risk/data/domain tags, session or resource references, and the distinction between a service response and an observed effect. Cover the two SOAP versions and relevant failure paths in synthetic tests, including no replay of a write or command with an unknown outcome.

Check which names the selection rules resolve to before and after the change. Explain changes to catalog data, tag revisions or selection pins in the pull request; do not regenerate a checksum merely to silence a mismatch or change anyone's configured selection or approved pin. For licensed SDK material, publish interface facts in your own words, not the SDK files or documentation excerpts. See the [decision records](docs/adr/README.md).

## Русский

Issues и PR можно оформлять на русском или английском. Соблюдайте [кодекс поведения](CODE_OF_CONDUCT.md#русский--краткая-сводка).

### Issues и PR

- Используйте форму ошибки или предложения. Для ошибки укажите версию проекта, версию Node.js и ОС, ожидаемое и фактическое поведение и минимальное воспроизведение на синтетических данных или локальном макете. Для предложения опишите задачу и ожидаемые последствия.
- Не публикуйте реальные адреса, реквизиты, ключи, персональные данные, необработанные журналы службы и материалы SDK. Об уязвимостях сообщайте приватно по [политике безопасности](SECURITY.md#русский) через [форму приватного сообщения](https://github.com/parsecnet3/parsecnet3-mcp/security/advisories/new). Вопросы и идеи задавайте в [Discussions](https://github.com/parsecnet3/parsecnet3-mcp/discussions); см. также [SUPPORT](.github/SUPPORT.md).
- Ограничивайте PR одной задачей и перечисляйте, какие проверки запускали, какие прошли и что не проверяли. Оформляйте коммиты по [Conventional Commits](https://www.conventionalcommits.org/en/v1.0.0/), например `fix(soap): preserve rejection outcome`. Добавляйте отметку `Signed-off-by` к **каждому** коммиту (`git commit -s`), подтверждая [Developer Certificate of Origin 1.1](DCO). Эта отметка не является криптографической подписью.

### Локальные проверки

Используйте Node.js **26.14.0**. Серверу установка не нужна; для проверок один раз выполните `npm ci --ignore-scripts` (ставится закреплённое средство проверки типов, см. [Разработка](docs/ru/development.md#поставка-инструментов-разработки)), а перед PR — `npm run typecheck` (обычный `tsc --noEmit` по строгому `tsconfig.json`, который включает каждый собственный файл `.ts`; никакой список не выводит файл из проверки, а pull request не может вернуть очередь типизации, сузить программу или ослабить параметр, это проверяет задача `hygiene`). Новый код и новые тесты пишутся на TypeScript (`.ts`), см. [решение](docs/adr/0007-native-typescript.ru.md). Используйте только синтетические данные и локальные макеты. Не подключайте тесты к действующим установкам ParsecNET или контроллерам. Для TLS-макетов нужен OpenSSL в `PATH`; задайте `REQUIRE_LOOPBACK_TLS=1` при запуске тестов, чтобы пропуск TLS-проверки считался ошибкой.

```text
node --test
npm run typecheck
npm run test
npm run test:acceptance
npm run docs:check
npm run release:check
```

`node --test` запускает обнаружение тестов средствами Node; для воспроизведения CI используйте npm-скрипты.

### Проверки в PR

На каждый PR, а также на пуши в `main`, запускаются две задачи CI:

- **`hygiene`** (Ubuntu) выполняет `node scripts/release-check.ts --skip-tests`: аудит дерева (частные маркеры, внутренние метки, окончания строк), обязательные файлы, ссылки пакета и сгенерированные страницы. Для PR дополнительно запускается проверка DCO, `node scripts/check-dco.ts <база> <голова>` (база — полная ссылка `refs/remotes/origin/<ветка>`: короткое имя `origin/<ветка>` перехватывает одноимённый тег): в каждом не-merge коммите PR должна быть строка `Signed-off-by: Имя <email>` в заключительном блоке трейлеров, который является корректным UTF-8. Чтобы добавить пропущенную отметку, выполните `git rebase --signoff refs/remotes/origin/main` (или `git commit -s --amend` для последнего коммита) и отправьте ветку заново. Та же задача запускает `node scripts/check-backlog-ratchet.ts <база> <голова>`: она отвергает файл очереди типизации, файл прежнего драйвера проверки типов, файл `.ts` вне программы, ослабленный `tsconfig.json` (`exclude`, `files`, `extends`, `references`, отсутствующий шаблон `include`, ослабленный параметр) и скрипт `typecheck`, отличный от `tsc --noEmit`; ссылки полные (`refs/remotes/origin/<ветка>` и идентификатор коммита). Очередь типизации закрыта навсегда, эта проверка остаётся.
- **`checks`** (Ubuntu и Windows) проверяет политику зависимостей (`node scripts/check-dependency-policy.ts`, до любой установки), ставит инструменты разработки через `npm ci --ignore-scripts`, затем выполняет `npm run typecheck`, `npm run test`, `npm run test:acceptance`, `npm run docs:check` и `npm run release:check` при `REQUIRE_LOOPBACK_TLS=1`.

PR сливается, только когда обе задачи прошли. PR сливаются через **squash**: ветка становится одним коммитом в `main`, поэтому оформляйте заголовок PR по Conventional Commits.

### Изменения операций SDK

Сохраняйте точное имя операции SDK. Обновляйте декларацию, реестр и карточки операции на обоих языках одновременно. Опишите форму аргументов и ответа, метки риска, данных и предметной области, ссылки сеанса или ресурса и различие между ответом службы и наблюдаемым эффектом. Проверьте обе версии SOAP и применимые отказы на синтетике, в том числе отсутствие автоматического повтора записи или команды с неизвестным исходом.

Сравните имена, выбранные правилами до и после изменения. Объясните в PR изменения каталога, редакции меток и пинов выбора. Не пересчитывайте хеш только для устранения сообщения о несовпадении, не меняйте за пользователя его выбор или утверждённый пин. Публикуйте интерфейсные факты в собственном изложении, а не файлы SDK и не выдержки из документации. См. [архитектурные решения](docs/adr/README.md).
