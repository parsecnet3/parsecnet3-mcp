# Data files

Own data artifacts of this repository. No text of the SDK documentation or of the service contract is copied into them. Everything else under `data/` is ignored by `.gitignore` (`/data/*` with exceptions for the paths below), so a local scratch file there can never be published by accident. Inside `data/notes/` only the three files `part-1.json`, `part-2.json` and `part-3.json` are published, each by its full name: a neighbouring file such as `scratch.json` and anything in a nested folder stay ignored (`test/gitignore-data.test.mjs` checks it).

| Path | What it is | Who writes it | Used by |
|---|---|---|---|
| `function-risk.json` | Risk class (`read`, `write`, `security`, `destructive`, `hardware`, `session`) of each of the 156 operations of SDK release 2026.09. A review aid and an integrity anchor, **not** an authorisation. SHA-256 `6ae1470b876145151e37b90786268290503de7e8fac89d98c70036cd668f8565`. | Maintainers, by hand | `test/data-integrity.test.mjs`, the selector revision |
| `sdk-release.json` | Pin of the SDK release the repository follows: release name, operation count, SHA-256 of the contract file (`IntegrationService.wsdl`). | Maintainers, by hand | `test/data-integrity.test.mjs`, `npm run test:sdk` |
| `verification.json` | Status of the laboratory check of each of the 156 operations: `confirmed` (147), `conditional` (7) or `not_called` (2), with a reason in English and Russian for every non-`confirmed` entry. | Maintainers, by hand, from the laboratory run | `scripts/gen-reference.mjs`, `scripts/gen-catalog.mjs`, `scripts/gen-implementation-matrix.mjs`, `docs/*/verification.md` |
| `notes/part-1.json`, `part-2.json`, `part-3.json` | Hand-written notes of the operations: a purpose and a list of notes, each in English and in Russian. The 156 names are split across the three part files; the parts are merged by name. No other file name in `notes/` is published. | Maintainers, by hand | `scripts/gen-reference.mjs` |
| `README.md` | This file. | Maintainers | people |

## Origin and meaning

**`function-risk.json`.** Curated by the maintainers from the operation names, the signatures of the service contract and the public description of each function in the SDK distribution. The `classBasis` of an entry says which: `pdf` — the class follows the description of the function, `name` — there was no description and the class was assigned from the name and signature (less reliable). The risk classes of the operation inventory in `src/v2/inventory.mjs` must equal this file; `test/data-integrity.test.mjs` checks it.

**`sdk-release.json`.** Taken from the SDK distribution of the pinned release: the operation count and the SHA-256 of the contract file. It is never updated automatically; a new release is reviewed first (`npm run test:sdk`).

**`verification.json`.** The result of running the operations against a laboratory ParsecNET 3 installation, on both SOAP versions. `confirmed` — the operation was called and the answer was as expected; `conditional` — it was called, but not every variant or not with an observable effect (the reason says what is missing); `not_called` — it was not called at all. A status describes that run only, not other installations, arguments, permissions or controller states. The file holds no addresses, accounts or personal data. Format: `{ "format": 1, "operations": { "<Name>": { "status": "...", "reason": { "en": "...", "ru": "..." } } } }`; `confirmed` has no `reason`. The loader rejects unknown names, missing names, unknown statuses and a missing reason.

**`notes/part-1.json`, `part-2.json`, `part-3.json`.** Written by the maintainers from their own understanding of the operations and from the declarations in this repository; nothing is quoted from the vendor documentation. Format: `{ "<Name>": { "purpose": { "en": "...", "ru": "..." }, "notes": { "en": ["..."], "ru": ["..."] } } }`. English text has no Cyrillic letters; Russian text has; the two lists of notes have the same length; every text is one trimmed line. A name may appear in exactly one part and every one of the 156 names must appear: the generator refuses a missing name, a duplicate and an unknown name, in both write and check modes.

## Commands

```
npm run docs:generate   # writes docs/{en,ru}/reference/<Name>.md (156 per language), the catalog and the implementation matrix
npm run docs:check      # compares them with the committed files; exit code 1 on any difference
node scripts/gen-reference.mjs --check --lang en
```

**Integrity.** The test suite computes the SHA-256 of `function-risk.json` and compares it with the value above and with the constant in `test/data-integrity.test.mjs`. A change of the file requires changing both, which is a visible review step.

## Файлы данных

Собственные данные репозитория; текст документации SDK и контракта службы в них не копируется. Всё остальное в `data/` исключено правилом `.gitignore` (`/data/*` с исключениями для путей ниже): временный файл не попадёт в публикацию случайно. Внутри `data/notes/` публикуются только три файла — `part-1.json`, `part-2.json`, `part-3.json` — каждый по полному имени; соседний файл вроде `scratch.json` и всё во вложенных папках остаётся исключённым.

- `function-risk.json` — класс риска каждой из 156 операций релиза SDK 2026.09: вспомогательная карта для сверки и якорь целостности, **не** разрешение на вызовы. Составлена мейнтейнерами по именам операций, сигнатурам контракта службы и публичному описанию функций в поставке SDK (`classBasis`: `pdf` — по описанию функции, `name` — описания нет, класс назначен по имени и сигнатуре). Хеш SHA-256 указан выше и в `test/data-integrity.test.mjs`; смена файла требует правки обоих мест.
- `sdk-release.json` — закрепление релиза SDK: число операций и хеш файла контракта. Автоматически не обновляется.
- `verification.json` — статус лабораторной проверки каждой операции на двух версиях SOAP: `confirmed` (147), `conditional` (7), `not_called` (2); у каждого не-`confirmed` есть причина на двух языках. Статус описывает только этот прогон, а не другие установки, аргументы, права и состояния контроллеров. Адресов, учётных записей и персональных данных в файле нет.
- `notes/part-1.json`, `part-2.json`, `part-3.json` — назначение и заметки операций вручную, на английском и русском; цитат из документации производителя нет. Каждое из 156 имён должно встретиться ровно в одной части; генератор отказывает при пропуске, дубле и неизвестном имени и при записи, и при проверке.

Команды: `npm run docs:generate` (запись справочников, каталога и матрицы), `npm run docs:check` (сверка; код 1 при расхождении).
