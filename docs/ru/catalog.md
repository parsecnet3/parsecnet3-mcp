# Какие операции SDK доступны через MCP — каталог

[English](../en/catalog.md)

Каталог `2026.09`, хеш редакции селекторов `38e58e70c211393303e42b6433d7c68689495dd1bc3d5dc5055fd2f9ed6d2d10`. Таблица собрана из реестра (`src/registry.mjs`), закреплённой редакции селекторов и компилятора допуска. Классы риска SDK: [data/function-risk.json](../../data/function-risk.json). См. [выбор операций](operation-selection.md) и [добавление операций](adding-operations.md).

Состояние допуска: `реализовано` — у операции есть адаптер (справочник — в колонке «Справочник»); `заблокирована` — операция зависит от недоступного; `нет адаптера` — кода нет. Явный выбор имени без адаптера или заблокированного **останавливает запуск**, а широкое правило (`all`, метки) выбирает только исполнимое и показывает остаток в предпросмотре — запуск не останавливается, но широкий выбор требует пина (ключ `expect-selection` файла настроек). Выбор явный: по умолчанию ноль операций. Права оператора в ParsecNET назначает администратор ParsecNET независимо от MCP.

Риск, область и вид данных — по закреплённой редакции селекторов; вид данных — метка для выбора, а не фильтр ответа. «Сеанс»: `готовый сеанс не нужен` — S0 (вызов не принимает операторский сеанс; сюда же относятся операции, которые его открывают); `внутренний или sessionRef` — S1 (внутренний вход при `"internal-session": "allow"` в файле настроек либо ссылка сеанса); `явно: …` — S2 (обязательна каждая перечисленная ссылка из декларации); `ссылка редактирования: …` — S3 (обязательна перечисленная ссылка открытого ресурса редактирования). «Изменяет данные»: «не установлено» — документация изменения не подтверждает. «Сеанс» и «Изменяет данные» описывают ИСПОЛНЯЕМЫЙ вариант (по допуску): у заблокированного и отсутствующего — прочерк.

Проверка: статус лабораторной проверки из [data/verification.json](../../data/verification.json) — `confirmed`, `conditional` или `not_called`; см. [что проверено](verification.md). Прочерк означает, что для имени в данных статуса нет.

| Имя SDK | Область | Риск | Вид данных | Состояние | Сеанс | Изменяет данные | Справочник | Проверка |
|---|---|---|---|---|---|---|---|---|
| `ActivateVisitorRequest` | `visitor` | `security` | `visitor-request` | реализовано | внутренний или sessionRef | да | [справочник](reference/ActivateVisitorRequest.md) | `confirmed` |
| `AddBioIdentifier` | `biometrics` | `write` | `biometrics` | реализовано | внутренний или sessionRef | да | [справочник](reference/AddBioIdentifier.md) | `confirmed` |
| `AddPersonIdentifier` | `identifier` | `security` | `identifier` | реализовано | ссылка редактирования: `personEditRef` | да | [справочник](reference/AddPersonIdentifier.md) | `confirmed` |
| `AddPersonScheduleFix` | `schedule` | `write` | `worktime` | реализовано | внутренний или sessionRef | да | [справочник](reference/AddPersonScheduleFix.md) | `confirmed` |
| `AddSubAccessGroup` | `access-group` | `security` | `access-policy` | реализовано | внутренний или sessionRef | да | [справочник](reference/AddSubAccessGroup.md) | `confirmed` |
| `AddToBlackList` | `blacklist` | `security` | `personal` | реализовано | внутренний или sessionRef | да | [справочник](reference/AddToBlackList.md) | `confirmed` |
| `BlockPerson` | `person` | `security` | `access-policy` | реализовано | ссылка редактирования: `personEditRef` | да | [справочник](reference/BlockPerson.md) | `confirmed` |
| `ChangePersonIdentifier` | `identifier` | `security` | `identifier` | реализовано | ссылка редактирования: `personEditRef` | да | [справочник](reference/ChangePersonIdentifier.md) | `confirmed` |
| `CheckRole` | `session` | `read` | `operator-role` | реализовано | внутренний или sessionRef | нет | [справочник](reference/CheckRole.md) | `confirmed` |
| `CloseAllActiveVisitorRequests` | `visitor` | `security` | `visitor-request` | реализовано | внутренний или sessionRef | да | [справочник](reference/CloseAllActiveVisitorRequests.md) | `confirmed` |
| `CloseEventHistorySession` | `events` | `read` | `event-history` | реализовано | явно: `sessionRef`, `reportRef` | нет | [справочник](reference/CloseEventHistorySession.md) | `confirmed` |
| `CloseOrgUnitEditingSession` | `org-unit` | `write` | `editing-session` | реализовано | ссылка редактирования: `orgUnitEditRef` | нет | [справочник](reference/CloseOrgUnitEditingSession.md) | `confirmed` |
| `ClosePersonEditingSession` | `person` | `write` | `editing-session` | реализовано | ссылка редактирования: `personEditRef` | нет | [справочник](reference/ClosePersonEditingSession.md) | `confirmed` |
| `CloseSession` | `session` | `session` | `session` | реализовано | явно: `sessionRef` | нет | [справочник](reference/CloseSession.md) | `confirmed` |
| `CloseVisitorRequest` | `visitor` | `security` | `visitor-request` | реализовано | внутренний или sessionRef | да | [справочник](reference/CloseVisitorRequest.md) | `confirmed` |
| `ContinueSession` | `session` | `session` | `session` | реализовано | явно: `sessionRef` | нет | [справочник](reference/ContinueSession.md) | `confirmed` |
| `CreateAccessGroup` | `access-group` | `write` | `access-policy` | реализовано | внутренний или sessionRef | да | [справочник](reference/CreateAccessGroup.md) | `confirmed` |
| `CreateAccessSchedule` | `schedule` | `write` | `access-schedule` | реализовано | внутренний или sessionRef | да | [справочник](reference/CreateAccessSchedule.md) | `confirmed` |
| `CreateAdvancedQRGroup` | `identifier` | `write` | `access-policy` | реализовано | внутренний или sessionRef | да | [справочник](reference/CreateAdvancedQRGroup.md) | `confirmed` |
| `CreateOrgUnit` | `org-unit` | `write` | `organization` | реализовано | внутренний или sessionRef | да | [справочник](reference/CreateOrgUnit.md) | `confirmed` |
| `CreatePassageRole` | `identifier` | `write` | `access-policy` | реализовано | внутренний или sessionRef | да | [справочник](reference/CreatePassageRole.md) | `confirmed` |
| `CreatePerson` | `person` | `write` | `personal` | реализовано | внутренний или sessionRef | да | [справочник](reference/CreatePerson.md) | `confirmed` |
| `CreateStockIdentifier` | `identifier` | `security` | `identifier` | реализовано | внутренний или sessionRef | да | [справочник](reference/CreateStockIdentifier.md) | `confirmed` |
| `CreateTempAccessGroup` | `access-group` | `write` | `access-policy` | реализовано | внутренний или sessionRef | да | [справочник](reference/CreateTempAccessGroup.md) | `confirmed` |
| `CreateVehicle` | `vehicle` | `write` | `vehicle` | реализовано | внутренний или sessionRef | да | [справочник](reference/CreateVehicle.md) | `confirmed` |
| `CreateVehicleAccessGroup` | `access-group` | `write` | `access-policy` | реализовано | внутренний или sessionRef | да | [справочник](reference/CreateVehicleAccessGroup.md) | `confirmed` |
| `CreateVehicleTempAccessGroup` | `access-group` | `write` | `access-policy` | реализовано | внутренний или sessionRef | да | [справочник](reference/CreateVehicleTempAccessGroup.md) | `confirmed` |
| `CreateVisitor` | `visitor` | `write` | `personal` | реализовано | внутренний или sessionRef | да | [справочник](reference/CreateVisitor.md) | `confirmed` |
| `CreateVisitorRequest` | `visitor` | `write` | `visitor-request` | реализовано | внутренний или sessionRef | да | [справочник](reference/CreateVisitorRequest.md) | `confirmed` |
| `CreateWorktimeSchedule` | `schedule` | `write` | `worktime` | реализовано | внутренний или sessionRef | да | [справочник](reference/CreateWorktimeSchedule.md) | `confirmed` |
| `DeleteAccessGroup` | `access-group` | `destructive` | `access-policy` | реализовано | внутренний или sessionRef | да | [справочник](reference/DeleteAccessGroup.md) | `confirmed` |
| `DeleteAdvancedQRGroup` | `identifier` | `destructive` | `access-policy` | реализовано | внутренний или sessionRef | да | [справочник](reference/DeleteAdvancedQRGroup.md) | `confirmed` |
| `DeleteBioIdentifier` | `biometrics` | `destructive` | `biometrics` | реализовано | внутренний или sessionRef | да | [справочник](reference/DeleteBioIdentifier.md) | `confirmed` |
| `DeleteHolidays` | `schedule` | `destructive` | `holiday` | реализовано | внутренний или sessionRef | да | [справочник](reference/DeleteHolidays.md) | `confirmed` |
| `DeleteIdentifier` | `identifier` | `destructive` | `identifier` | реализовано | внутренний или sessionRef | да | [справочник](reference/DeleteIdentifier.md) | `confirmed` |
| `DeleteIssuedVisitorRequest` | `visitor` | `destructive` | `visitor-request` | реализовано | внутренний или sessionRef | да | [справочник](reference/DeleteIssuedVisitorRequest.md) | `confirmed` |
| `DeleteOrgUnit` | `org-unit` | `destructive` | `organization` | реализовано | внутренний или sessionRef | да | [справочник](reference/DeleteOrgUnit.md) | `confirmed` |
| `DeletePassageRole` | `identifier` | `destructive` | `access-policy` | реализовано | внутренний или sessionRef | да | [справочник](reference/DeletePassageRole.md) | `confirmed` |
| `DeletePerson` | `person` | `destructive` | `personal` | реализовано | внутренний или sessionRef | да | [справочник](reference/DeletePerson.md) | `confirmed` |
| `DeletePersonBioIdentifier` | `biometrics` | `destructive` | `biometrics` | реализовано | внутренний или sessionRef | да | [справочник](reference/DeletePersonBioIdentifier.md) | `confirmed` |
| `DeletePersonScheduleFix` | `schedule` | `destructive` | `worktime` | реализовано | внутренний или sessionRef | да | [справочник](reference/DeletePersonScheduleFix.md) | `confirmed` |
| `DeleteSchedule` | `schedule` | `destructive` | `schedule` | реализовано | внутренний или sessionRef | да | [справочник](reference/DeleteSchedule.md) | `confirmed` |
| `DeleteScheduleDays` | `schedule` | `destructive` | `schedule` | реализовано | внутренний или sessionRef | да | [справочник](reference/DeleteScheduleDays.md) | `confirmed` |
| `DeleteStockIdentifier` | `identifier` | `destructive` | `identifier` | реализовано | внутренний или sessionRef | да | [справочник](reference/DeleteStockIdentifier.md) | `confirmed` |
| `DeleteSubAccessGroup` | `access-group` | `destructive` | `access-policy` | реализовано | внутренний или sessionRef | да | [справочник](reference/DeleteSubAccessGroup.md) | `confirmed` |
| `EventsSubscribe` | `events` | `security` | `event-subscription` | реализовано | явно: `sessionRef` | да | [справочник](reference/EventsSubscribe.md) | `confirmed` |
| `EventsSubscribeCheck` | `events` | `read` | `event-subscription` | реализовано | внутренний или sessionRef | нет | [справочник](reference/EventsSubscribeCheck.md) | `confirmed` |
| `EventsUnsubscribe` | `events` | `destructive` | `event-subscription` | реализовано | явно: `sessionRef` | да | [справочник](reference/EventsUnsubscribe.md) | `confirmed` |
| `EventsUnsubscribeUrl` | `events` | `destructive` | `event-subscription` | реализовано | явно: `sessionRef` | да | [справочник](reference/EventsUnsubscribeUrl.md) | `confirmed` |
| `FindInBlackList` | `blacklist` | `read` | `personal` | реализовано | внутренний или sessionRef | нет | [справочник](reference/FindInBlackList.md) | `confirmed` |
| `FindPeople` | `person` | `read` | `personal` | реализовано | внутренний или sessionRef | нет | [справочник](reference/FindPeople.md) | `confirmed` |
| `FindPersonByIdentifier` | `person` | `read` | `personal` | реализовано | внутренний или sessionRef | нет | [справочник](reference/FindPersonByIdentifier.md) | `confirmed` |
| `FindVehicle` | `vehicle` | `read` | `vehicle` | реализовано | внутренний или sessionRef | нет | [справочник](reference/FindVehicle.md) | `confirmed` |
| `FindVisitorRequest` | `visitor` | `read` | `visitor-request` | реализовано | внутренний или sessionRef | нет | [справочник](reference/FindVisitorRequest.md) | `confirmed` |
| `FindVisitors` | `visitor` | `read` | `personal` | реализовано | внутренний или sessionRef | нет | [справочник](reference/FindVisitors.md) | `confirmed` |
| `GenerateAdvancedParsecQRCode` | `identifier` | `security` | `credentials` | реализовано | внутренний или sessionRef | не установлено | [справочник](reference/GenerateAdvancedParsecQRCode.md) | `conditional` |
| `GenerateParsecQRCode` | `identifier` | `security` | `credentials` | реализовано | внутренний или sessionRef | не установлено | [справочник](reference/GenerateParsecQRCode.md) | `conditional` |
| `GetAcceptedVisitorRequests` | `visitor` | `read` | `visitor-request` | реализовано | внутренний или sessionRef | нет | [справочник](reference/GetAcceptedVisitorRequests.md) | `confirmed` |
| `GetAccessGroups` | `access-group` | `read` | `access-policy` | реализовано | внутренний или sessionRef | нет | [справочник](reference/GetAccessGroups.md) | `confirmed` |
| `GetAccessSchedules` | `schedule` | `read` | `access-schedule` | реализовано | внутренний или sessionRef | нет | [справочник](reference/GetAccessSchedules.md) | `confirmed` |
| `GetAdvancedQRGroups` | `identifier` | `read` | `access-policy` | реализовано | внутренний или sessionRef | нет | [справочник](reference/GetAdvancedQRGroups.md) | `confirmed` |
| `GetAllBioIdentifiers` | `biometrics` | `read` | `biometrics` | реализовано | внутренний или sessionRef | нет | [справочник](reference/GetAllBioIdentifiers.md) | `confirmed` |
| `GetAllStockIdentifiers` | `identifier` | `read` | `identifier` | реализовано | внутренний или sessionRef | нет | [справочник](reference/GetAllStockIdentifiers.md) | `confirmed` |
| `GetAnyData` | `unknown` | `write` | `unknown` | реализовано | внутренний или sessionRef | не установлено | [справочник](reference/GetAnyData.md) | `not_called` |
| `GetBlackList` | `blacklist` | `read` | `personal` | реализовано | внутренний или sessionRef | нет | [справочник](reference/GetBlackList.md) | `confirmed` |
| `GetCardCodeFromUID` | `identifier` | `read` | `identifier` | реализовано | внутренний или sessionRef | нет | [справочник](reference/GetCardCodeFromUID.md) | `confirmed` |
| `GetDomains` | `service` | `read` | `metadata` | реализовано | готовый сеанс не нужен | нет | [справочник](reference/GetDomains.md) | `confirmed` |
| `GetEventHistoryResult` | `events` | `read` | `event-history` | реализовано | явно: `sessionRef`, `reportRef` | нет | [справочник](reference/GetEventHistoryResult.md) | `confirmed` |
| `GetEventHistoryResultCount` | `events` | `read` | `event-history` | реализовано | явно: `sessionRef`, `reportRef` | нет | [справочник](reference/GetEventHistoryResultCount.md) | `confirmed` |
| `GetEvents` | `events` | `read` | `event-history` | реализовано | внутренний или sessionRef | нет | [справочник](reference/GetEvents.md) | `confirmed` |
| `GetFreeStockIdentifier` | `identifier` | `read` | `identifier` | реализовано | внутренний или sessionRef | нет | [справочник](reference/GetFreeStockIdentifier.md) | `confirmed` |
| `GetHardwareEvents` | `events` | `read` | `event-stream` | реализовано | явно: `sessionRef` | нет | [справочник](reference/GetHardwareEvents.md) | `confirmed` |
| `GetHardwareEventsResolved` | `events` | `read` | `event-stream` | реализовано | явно: `sessionRef` | нет | [справочник](reference/GetHardwareEventsResolved.md) | `confirmed` |
| `GetHardwareState` | `hardware` | `read` | `hardware-state` | реализовано | внутренний или sessionRef | нет | [справочник](reference/GetHardwareState.md) | `confirmed` |
| `GetHolidays` | `schedule` | `read` | `holiday` | реализовано | внутренний или sessionRef | нет | [справочник](reference/GetHolidays.md) | `confirmed` |
| `GetIdentifierExtraData` | `identifier` | `read` | `access-policy` | реализовано | внутренний или sessionRef | нет | [справочник](reference/GetIdentifierExtraData.md) | `confirmed` |
| `GetInheritedAccessGroups` | `access-group` | `read` | `access-policy` | реализовано | внутренний или sessionRef | нет | [справочник](reference/GetInheritedAccessGroups.md) | `confirmed` |
| `GetIssuedVisitorRequests` | `visitor` | `read` | `visitor-request` | реализовано | внутренний или sessionRef | нет | [справочник](reference/GetIssuedVisitorRequests.md) | `confirmed` |
| `GetLicenseDongleInfo` | `license` | `read` | `license` | реализовано | внутренний или sessionRef | нет | [справочник](reference/GetLicenseDongleInfo.md) | `confirmed` |
| `GetMultipleBioIdentifiers` | `biometrics` | `read` | `biometrics` | реализовано | внутренний или sessionRef | нет | [справочник](reference/GetMultipleBioIdentifiers.md) | `confirmed` |
| `GetMultiplePersons` | `person` | `read` | `personal` | реализовано | внутренний или sessionRef | нет | [справочник](reference/GetMultiplePersons.md) | `confirmed` |
| `GetObjectName` | `unknown` | `read` | `unknown` | реализовано | внутренний или sessionRef | нет | [справочник](reference/GetObjectName.md) | `confirmed` |
| `GetOrgUnit` | `org-unit` | `read` | `organization` | реализовано | внутренний или sessionRef | нет | [справочник](reference/GetOrgUnit.md) | `confirmed` |
| `GetOrgUnitSubItems` | `org-unit` | `read` | `personal` | реализовано | внутренний или sessionRef | нет | [справочник](reference/GetOrgUnitSubItems.md) | `confirmed` |
| `GetOrgUnitSubItemsHierarhyWithPersons` | `org-unit` | `read` | `personal` | реализовано | внутренний или sessionRef | нет | [справочник](reference/GetOrgUnitSubItemsHierarhyWithPersons.md) | `confirmed` |
| `GetOrgUnitSubItemsHierarhyWithVehicle` | `org-unit` | `read` | `vehicle` | реализовано | внутренний или sessionRef | нет | [справочник](reference/GetOrgUnitSubItemsHierarhyWithVehicle.md) | `confirmed` |
| `GetOrgUnitSubItemsHierarhyWithVisitors` | `org-unit` | `read` | `personal` | реализовано | внутренний или sessionRef | нет | [справочник](reference/GetOrgUnitSubItemsHierarhyWithVisitors.md) | `confirmed` |
| `GetOrgUnitsHierarhy` | `org-unit` | `read` | `organization` | реализовано | внутренний или sessionRef | нет | [справочник](reference/GetOrgUnitsHierarhy.md) | `confirmed` |
| `GetOrgUnitsHierarhyWithPersons` | `org-unit` | `read` | `personal` | реализовано | внутренний или sessionRef | нет | [справочник](reference/GetOrgUnitsHierarhyWithPersons.md) | `confirmed` |
| `GetOrgUnitsHierarhyWithVehicle` | `org-unit` | `read` | `vehicle` | реализовано | внутренний или sessionRef | нет | [справочник](reference/GetOrgUnitsHierarhyWithVehicle.md) | `confirmed` |
| `GetOrgUnitsHierarhyWithVisitors` | `org-unit` | `read` | `personal` | реализовано | внутренний или sessionRef | нет | [справочник](reference/GetOrgUnitsHierarhyWithVisitors.md) | `confirmed` |
| `GetPassageRoles` | `identifier` | `read` | `access-policy` | реализовано | внутренний или sessionRef | нет | [справочник](reference/GetPassageRoles.md) | `confirmed` |
| `GetPerson` | `person` | `read` | `personal` | реализовано | внутренний или sessionRef | нет | [справочник](reference/GetPerson.md) | `confirmed` |
| `GetPersonBioIdentifiers` | `biometrics` | `read` | `biometrics` | реализовано | внутренний или sessionRef | нет | [справочник](reference/GetPersonBioIdentifiers.md) | `confirmed` |
| `GetPersonExtraFieldTemplates` | `person` | `read` | `metadata` | реализовано | внутренний или sessionRef | нет | [справочник](reference/GetPersonExtraFieldTemplates.md) | `confirmed` |
| `GetPersonExtraFieldValue` | `person` | `read` | `field-value` | реализовано | внутренний или sessionRef | нет | [справочник](reference/GetPersonExtraFieldValue.md) | `confirmed` |
| `GetPersonExtraFieldValueString` | `person` | `read` | `field-value` | реализовано | внутренний или sessionRef | нет | [справочник](reference/GetPersonExtraFieldValueString.md) | `confirmed` |
| `GetPersonExtraFieldValues` | `person` | `read` | `field-value` | реализовано | внутренний или sessionRef | нет | [справочник](reference/GetPersonExtraFieldValues.md) | `confirmed` |
| `GetPersonIdentifiers` | `identifier` | `read` | `identifier` | реализовано | внутренний или sessionRef | нет | [справочник](reference/GetPersonIdentifiers.md) | `confirmed` |
| `GetPersonScheduleFixes` | `schedule` | `read` | `worktime` | реализовано | внутренний или sessionRef | нет | [справочник](reference/GetPersonScheduleFixes.md) | `confirmed` |
| `GetPersonVisitorRequests` | `visitor` | `read` | `visitor-request` | реализовано | внутренний или sessionRef | нет | [справочник](reference/GetPersonVisitorRequests.md) | `confirmed` |
| `GetPersonWorktimeSchedule` | `schedule` | `read` | `worktime` | реализовано | внутренний или sessionRef | нет | [справочник](reference/GetPersonWorktimeSchedule.md) | `confirmed` |
| `GetPersonsChangedAfter` | `person` | `read` | `personal` | реализовано | внутренний или sessionRef | нет | [справочник](reference/GetPersonsChangedAfter.md) | `confirmed` |
| `GetPersonsDeletedAfter` | `person` | `read` | `personal` | реализовано | внутренний или sessionRef | нет | [справочник](reference/GetPersonsDeletedAfter.md) | `confirmed` |
| `GetRootOrgUnit` | `org-unit` | `read` | `organization` | реализовано | внутренний или sessionRef | нет | [справочник](reference/GetRootOrgUnit.md) | `confirmed` |
| `GetRootTerritory` | `territory` | `read` | `topology` | реализовано | внутренний или sessionRef | нет | [справочник](reference/GetRootTerritory.md) | `confirmed` |
| `GetSchedule` | `schedule` | `read` | `schedule` | реализовано | внутренний или sessionRef | нет | [справочник](reference/GetSchedule.md) | `confirmed` |
| `GetScheduleDetails` | `schedule` | `read` | `schedule` | реализовано | внутренний или sessionRef | нет | [справочник](reference/GetScheduleDetails.md) | `confirmed` |
| `GetScheduleIntervals` | `schedule` | `read` | `schedule` | реализовано | внутренний или sessionRef | нет | [справочник](reference/GetScheduleIntervals.md) | `confirmed` |
| `GetSubAccessGroups` | `access-group` | `read` | `access-policy` | реализовано | внутренний или sessionRef | нет | [справочник](reference/GetSubAccessGroups.md) | `confirmed` |
| `GetTerritoriesHierarhy` | `territory` | `read` | `topology` | реализовано | внутренний или sessionRef | нет | [справочник](reference/GetTerritoriesHierarhy.md) | `confirmed` |
| `GetTerritory` | `territory` | `read` | `topology` | реализовано | внутренний или sessionRef | нет | [справочник](reference/GetTerritory.md) | `confirmed` |
| `GetTerritorySubItems` | `territory` | `read` | `topology` | реализовано | внутренний или sessionRef | нет | [справочник](reference/GetTerritorySubItems.md) | `confirmed` |
| `GetTransactionClasses` | `events` | `read` | `metadata` | реализовано | внутренний или sessionRef | нет | [справочник](reference/GetTransactionClasses.md) | `confirmed` |
| `GetTransactionTypes` | `events` | `read` | `metadata` | реализовано | внутренний или sessionRef | нет | [справочник](reference/GetTransactionTypes.md) | `confirmed` |
| `GetUnique4bCardCode` | `identifier` | `read` | `identifier` | реализовано | внутренний или sessionRef | нет | [справочник](reference/GetUnique4bCardCode.md) | `confirmed` |
| `GetVehicleExtraFieldTemplates` | `vehicle` | `read` | `metadata` | реализовано | внутренний или sessionRef | нет | [справочник](reference/GetVehicleExtraFieldTemplates.md) | `confirmed` |
| `GetVersion` | `service` | `read` | `metadata` | реализовано | готовый сеанс не нужен | нет | [справочник](reference/GetVersion.md) | `confirmed` |
| `GetVisitorExtraFieldTemplates` | `visitor` | `read` | `metadata` | реализовано | внутренний или sessionRef | нет | [справочник](reference/GetVisitorExtraFieldTemplates.md) | `confirmed` |
| `GetVisitorRequest` | `visitor` | `read` | `visitor-request` | реализовано | внутренний или sessionRef | нет | [справочник](reference/GetVisitorRequest.md) | `confirmed` |
| `GetVisitorRequestWithAudit` | `visitor` | `read` | `visitor-request` | реализовано | внутренний или sessionRef | нет | [справочник](reference/GetVisitorRequestWithAudit.md) | `confirmed` |
| `GetVisitorRequests` | `visitor` | `read` | `visitor-request` | реализовано | внутренний или sessionRef | нет | [справочник](reference/GetVisitorRequests.md) | `confirmed` |
| `GetWorktimeSchedules` | `schedule` | `read` | `worktime` | реализовано | внутренний или sessionRef | нет | [справочник](reference/GetWorktimeSchedules.md) | `confirmed` |
| `LicenseGetComponent` | `license` | `read` | `license` | реализовано | внутренний или sessionRef | нет | [справочник](reference/LicenseGetComponent.md) | `conditional` |
| `LicenseGetComponentInfo` | `license` | `read` | `license` | реализовано | внутренний или sessionRef | нет | [справочник](reference/LicenseGetComponentInfo.md) | `conditional` |
| `LicenseRegisterFeatureObject` | `license` | `security` | `license` | реализовано | внутренний или sessionRef | да | [справочник](reference/LicenseRegisterFeatureObject.md) | `conditional` |
| `LicenseRegisterServer` | `license` | `security` | `license` | реализовано | внутренний или sessionRef | да | [справочник](reference/LicenseRegisterServer.md) | `conditional` |
| `OpenEventHistorySession` | `events` | `read` | `event-history` | реализовано | явно: `sessionRef` | нет | [справочник](reference/OpenEventHistorySession.md) | `confirmed` |
| `OpenOrgUnitEditingSession` | `org-unit` | `write` | `editing-session` | реализовано | явно: `sessionRef` | нет | [справочник](reference/OpenOrgUnitEditingSession.md) | `confirmed` |
| `OpenPersonEditingSession` | `person` | `write` | `editing-session` | реализовано | явно: `sessionRef` | нет | [справочник](reference/OpenPersonEditingSession.md) | `confirmed` |
| `OpenSession` | `session` | `session` | `credentials` | реализовано | готовый сеанс не нужен | нет | [справочник](reference/OpenSession.md) | `confirmed` |
| `OpenSessionWithInLocale` | `session` | `session` | `credentials` | реализовано | готовый сеанс не нужен | нет | [справочник](reference/OpenSessionWithInLocale.md) | `confirmed` |
| `PersonSearch` | `person` | `read` | `personal` | реализовано | внутренний или sessionRef | нет | [справочник](reference/PersonSearch.md) | `confirmed` |
| `RemoveFromBlackList` | `blacklist` | `security` | `personal` | реализовано | внутренний или sessionRef | да | [справочник](reference/RemoveFromBlackList.md) | `confirmed` |
| `SaveBioIdentifier` | `biometrics` | `write` | `biometrics` | реализовано | внутренний или sessionRef | да | [справочник](reference/SaveBioIdentifier.md) | `confirmed` |
| `SaveOrgUnit` | `org-unit` | `write` | `organization` | реализовано | ссылка редактирования: `orgUnitEditRef` | да | [справочник](reference/SaveOrgUnit.md) | `confirmed` |
| `SavePassageRole` | `identifier` | `write` | `access-policy` | реализовано | внутренний или sessionRef | да | [справочник](reference/SavePassageRole.md) | `confirmed` |
| `SavePerson` | `person` | `write` | `personal` | реализовано | ссылка редактирования: `personEditRef` | да | [справочник](reference/SavePerson.md) | `confirmed` |
| `SavePersonScheduleFix` | `schedule` | `write` | `worktime` | реализовано | внутренний или sessionRef | да | [справочник](reference/SavePersonScheduleFix.md) | `confirmed` |
| `SaveSchedule` | `schedule` | `security` | `schedule` | реализовано | внутренний или sessionRef | да | [справочник](reference/SaveSchedule.md) | `confirmed` |
| `SaveVisitorRequest` | `visitor` | `write` | `visitor-request` | реализовано | внутренний или sessionRef | да | [справочник](reference/SaveVisitorRequest.md) | `confirmed` |
| `SendHardwareCommand` | `hardware` | `hardware` | `hardware-command` | реализовано | внутренний или sessionRef | да | [справочник](reference/SendHardwareCommand.md) | `conditional` |
| `SendVerificationCommand` | `hardware` | `hardware` | `hardware-command` | реализовано | внутренний или sessionRef | да | [справочник](reference/SendVerificationCommand.md) | `not_called` |
| `SetHolidays` | `schedule` | `security` | `holiday` | реализовано | внутренний или sessionRef | да | [справочник](reference/SetHolidays.md) | `confirmed` |
| `SetIdentifierExtraData` | `identifier` | `security` | `access-policy` | реализовано | внутренний или sessionRef | да | [справочник](reference/SetIdentifierExtraData.md) | `confirmed` |
| `SetIdentifierPrivileges` | `identifier` | `security` | `access-policy` | реализовано | внутренний или sessionRef | да | [справочник](reference/SetIdentifierPrivileges.md) | `confirmed` |
| `SetInheritedAccessGroups` | `access-group` | `security` | `access-policy` | реализовано | внутренний или sessionRef | да | [справочник](reference/SetInheritedAccessGroups.md) | `confirmed` |
| `SetPersonExtraFieldValue` | `person` | `write` | `field-value` | реализовано | ссылка редактирования: `personEditRef` | да | [справочник](reference/SetPersonExtraFieldValue.md) | `confirmed` |
| `SetPersonExtraFieldValues` | `person` | `write` | `field-value` | реализовано | ссылка редактирования: `personEditRef` | да | [справочник](reference/SetPersonExtraFieldValues.md) | `confirmed` |
| `SetPersonOrgUnit` | `person` | `write` | `personal` | реализовано | ссылка редактирования: `personEditRef` | да | [справочник](reference/SetPersonOrgUnit.md) | `confirmed` |
| `SetPersonPhoto` | `person` | `write` | `photo` | реализовано | ссылка редактирования: `personEditRef` | да | [справочник](reference/SetPersonPhoto.md) | `confirmed` |
| `SetPersonWorktimeSchedule` | `schedule` | `write` | `worktime` | реализовано | ссылка редактирования: `personEditRef` | да | [справочник](reference/SetPersonWorktimeSchedule.md) | `confirmed` |
| `SetScheduleDays` | `schedule` | `security` | `schedule` | реализовано | внутренний или sessionRef | да | [справочник](reference/SetScheduleDays.md) | `confirmed` |
| `SetScheduleFix` | `schedule` | `security` | `schedule` | реализовано | внутренний или sessionRef | да | [справочник](reference/SetScheduleFix.md) | `confirmed` |
| `UnblockPerson` | `person` | `security` | `access-policy` | реализовано | ссылка редактирования: `personEditRef` | да | [справочник](reference/UnblockPerson.md) | `confirmed` |
| `ValidateExtraFieldValue` | `unknown` | `read` | `field-value` | реализовано | внутренний или sessionRef | нет | [справочник](reference/ValidateExtraFieldValue.md) | `confirmed` |

Не редактировать таблицу вручную: она создаётся `scripts/gen-catalog.mjs`. Проверка — `npm run docs:check`, обновление — `npm run docs:generate`.
