# SDK operations available through MCP: catalog

[Русский](../ru/catalog.md)

Catalog `2026.09`, selector revision hash `38e58e70c211393303e42b6433d7c68689495dd1bc3d5dc5055fd2f9ed6d2d10`. The table is built from the registry (`src/registry.mjs`), the pinned selector revision and the admission compiler. Risk classes of the SDK: [data/function-risk.json](../../data/function-risk.json). See [operation selection](operation-selection.md) and [adding operations](adding-operations.md).

Admission state: `implemented` — the operation has an adapter (see the reference in the Reference column); `blocked` — the operation depends on something that is not available; `no adapter` — there is no code. Naming an operation without an adapter or a blocked one in an exact `name` rule **stops the launch**; a broad rule (`all`, labels) selects only what can run and lists the rest in the preview without stopping the launch, but a broad selection requires a pin (the `expect-selection` key of the settings file). The selection is explicit: no operation is selected by default. ParsecNET rights of the operator are assigned by the ParsecNET administrator independently of MCP.

Risk, domain and data kind come from the pinned selector revision; the data kind is a label for selection, not a response filter. Session: `no ready session needed` — S0 (the call does not take an operator session; the operations that open one are here too); `internal or sessionRef` — S1 (an internal sign-in when the settings file has `"internal-session": "allow"`, otherwise a session reference); `explicit: …` — S2 (every listed reference of the declaration is required); `edit reference: …` — S3 (the listed reference of an opened editing resource is required). "Changes data": `not established` — not confirmed by the documentation. "Session" and "Changes data" describe the EXECUTABLE variant (by admission); a blocked or missing one shows a dash.

Verification: the status of the laboratory check from [data/verification.json](../../data/verification.json) — `confirmed`, `conditional` or `not_called`; see [what was verified](verification.md). A dash means that there is no status for the name in the data.

| SDK name | Domain | Risk | Data kind | State | Session | Changes data | Reference | Verification |
|---|---|---|---|---|---|---|---|---|
| `ActivateVisitorRequest` | `visitor` | `security` | `visitor-request` | implemented | internal or sessionRef | yes | [reference](reference/ActivateVisitorRequest.md) | `confirmed` |
| `AddBioIdentifier` | `biometrics` | `write` | `biometrics` | implemented | internal or sessionRef | yes | [reference](reference/AddBioIdentifier.md) | `confirmed` |
| `AddPersonIdentifier` | `identifier` | `security` | `identifier` | implemented | edit reference: `personEditRef` | yes | [reference](reference/AddPersonIdentifier.md) | `confirmed` |
| `AddPersonScheduleFix` | `schedule` | `write` | `worktime` | implemented | internal or sessionRef | yes | [reference](reference/AddPersonScheduleFix.md) | `confirmed` |
| `AddSubAccessGroup` | `access-group` | `security` | `access-policy` | implemented | internal or sessionRef | yes | [reference](reference/AddSubAccessGroup.md) | `confirmed` |
| `AddToBlackList` | `blacklist` | `security` | `personal` | implemented | internal or sessionRef | yes | [reference](reference/AddToBlackList.md) | `confirmed` |
| `BlockPerson` | `person` | `security` | `access-policy` | implemented | edit reference: `personEditRef` | yes | [reference](reference/BlockPerson.md) | `confirmed` |
| `ChangePersonIdentifier` | `identifier` | `security` | `identifier` | implemented | edit reference: `personEditRef` | yes | [reference](reference/ChangePersonIdentifier.md) | `confirmed` |
| `CheckRole` | `session` | `read` | `operator-role` | implemented | internal or sessionRef | no | [reference](reference/CheckRole.md) | `confirmed` |
| `CloseAllActiveVisitorRequests` | `visitor` | `security` | `visitor-request` | implemented | internal or sessionRef | yes | [reference](reference/CloseAllActiveVisitorRequests.md) | `confirmed` |
| `CloseEventHistorySession` | `events` | `read` | `event-history` | implemented | explicit: `sessionRef`, `reportRef` | no | [reference](reference/CloseEventHistorySession.md) | `confirmed` |
| `CloseOrgUnitEditingSession` | `org-unit` | `write` | `editing-session` | implemented | edit reference: `orgUnitEditRef` | no | [reference](reference/CloseOrgUnitEditingSession.md) | `confirmed` |
| `ClosePersonEditingSession` | `person` | `write` | `editing-session` | implemented | edit reference: `personEditRef` | no | [reference](reference/ClosePersonEditingSession.md) | `confirmed` |
| `CloseSession` | `session` | `session` | `session` | implemented | explicit: `sessionRef` | no | [reference](reference/CloseSession.md) | `confirmed` |
| `CloseVisitorRequest` | `visitor` | `security` | `visitor-request` | implemented | internal or sessionRef | yes | [reference](reference/CloseVisitorRequest.md) | `confirmed` |
| `ContinueSession` | `session` | `session` | `session` | implemented | explicit: `sessionRef` | no | [reference](reference/ContinueSession.md) | `confirmed` |
| `CreateAccessGroup` | `access-group` | `write` | `access-policy` | implemented | internal or sessionRef | yes | [reference](reference/CreateAccessGroup.md) | `confirmed` |
| `CreateAccessSchedule` | `schedule` | `write` | `access-schedule` | implemented | internal or sessionRef | yes | [reference](reference/CreateAccessSchedule.md) | `confirmed` |
| `CreateAdvancedQRGroup` | `identifier` | `write` | `access-policy` | implemented | internal or sessionRef | yes | [reference](reference/CreateAdvancedQRGroup.md) | `confirmed` |
| `CreateOrgUnit` | `org-unit` | `write` | `organization` | implemented | internal or sessionRef | yes | [reference](reference/CreateOrgUnit.md) | `confirmed` |
| `CreatePassageRole` | `identifier` | `write` | `access-policy` | implemented | internal or sessionRef | yes | [reference](reference/CreatePassageRole.md) | `confirmed` |
| `CreatePerson` | `person` | `write` | `personal` | implemented | internal or sessionRef | yes | [reference](reference/CreatePerson.md) | `confirmed` |
| `CreateStockIdentifier` | `identifier` | `security` | `identifier` | implemented | internal or sessionRef | yes | [reference](reference/CreateStockIdentifier.md) | `confirmed` |
| `CreateTempAccessGroup` | `access-group` | `write` | `access-policy` | implemented | internal or sessionRef | yes | [reference](reference/CreateTempAccessGroup.md) | `confirmed` |
| `CreateVehicle` | `vehicle` | `write` | `vehicle` | implemented | internal or sessionRef | yes | [reference](reference/CreateVehicle.md) | `confirmed` |
| `CreateVehicleAccessGroup` | `access-group` | `write` | `access-policy` | implemented | internal or sessionRef | yes | [reference](reference/CreateVehicleAccessGroup.md) | `confirmed` |
| `CreateVehicleTempAccessGroup` | `access-group` | `write` | `access-policy` | implemented | internal or sessionRef | yes | [reference](reference/CreateVehicleTempAccessGroup.md) | `confirmed` |
| `CreateVisitor` | `visitor` | `write` | `personal` | implemented | internal or sessionRef | yes | [reference](reference/CreateVisitor.md) | `confirmed` |
| `CreateVisitorRequest` | `visitor` | `write` | `visitor-request` | implemented | internal or sessionRef | yes | [reference](reference/CreateVisitorRequest.md) | `confirmed` |
| `CreateWorktimeSchedule` | `schedule` | `write` | `worktime` | implemented | internal or sessionRef | yes | [reference](reference/CreateWorktimeSchedule.md) | `confirmed` |
| `DeleteAccessGroup` | `access-group` | `destructive` | `access-policy` | implemented | internal or sessionRef | yes | [reference](reference/DeleteAccessGroup.md) | `confirmed` |
| `DeleteAdvancedQRGroup` | `identifier` | `destructive` | `access-policy` | implemented | internal or sessionRef | yes | [reference](reference/DeleteAdvancedQRGroup.md) | `confirmed` |
| `DeleteBioIdentifier` | `biometrics` | `destructive` | `biometrics` | implemented | internal or sessionRef | yes | [reference](reference/DeleteBioIdentifier.md) | `confirmed` |
| `DeleteHolidays` | `schedule` | `destructive` | `holiday` | implemented | internal or sessionRef | yes | [reference](reference/DeleteHolidays.md) | `confirmed` |
| `DeleteIdentifier` | `identifier` | `destructive` | `identifier` | implemented | internal or sessionRef | yes | [reference](reference/DeleteIdentifier.md) | `confirmed` |
| `DeleteIssuedVisitorRequest` | `visitor` | `destructive` | `visitor-request` | implemented | internal or sessionRef | yes | [reference](reference/DeleteIssuedVisitorRequest.md) | `confirmed` |
| `DeleteOrgUnit` | `org-unit` | `destructive` | `organization` | implemented | internal or sessionRef | yes | [reference](reference/DeleteOrgUnit.md) | `confirmed` |
| `DeletePassageRole` | `identifier` | `destructive` | `access-policy` | implemented | internal or sessionRef | yes | [reference](reference/DeletePassageRole.md) | `confirmed` |
| `DeletePerson` | `person` | `destructive` | `personal` | implemented | internal or sessionRef | yes | [reference](reference/DeletePerson.md) | `confirmed` |
| `DeletePersonBioIdentifier` | `biometrics` | `destructive` | `biometrics` | implemented | internal or sessionRef | yes | [reference](reference/DeletePersonBioIdentifier.md) | `confirmed` |
| `DeletePersonScheduleFix` | `schedule` | `destructive` | `worktime` | implemented | internal or sessionRef | yes | [reference](reference/DeletePersonScheduleFix.md) | `confirmed` |
| `DeleteSchedule` | `schedule` | `destructive` | `schedule` | implemented | internal or sessionRef | yes | [reference](reference/DeleteSchedule.md) | `confirmed` |
| `DeleteScheduleDays` | `schedule` | `destructive` | `schedule` | implemented | internal or sessionRef | yes | [reference](reference/DeleteScheduleDays.md) | `confirmed` |
| `DeleteStockIdentifier` | `identifier` | `destructive` | `identifier` | implemented | internal or sessionRef | yes | [reference](reference/DeleteStockIdentifier.md) | `confirmed` |
| `DeleteSubAccessGroup` | `access-group` | `destructive` | `access-policy` | implemented | internal or sessionRef | yes | [reference](reference/DeleteSubAccessGroup.md) | `confirmed` |
| `EventsSubscribe` | `events` | `security` | `event-subscription` | implemented | explicit: `sessionRef` | yes | [reference](reference/EventsSubscribe.md) | `confirmed` |
| `EventsSubscribeCheck` | `events` | `read` | `event-subscription` | implemented | internal or sessionRef | no | [reference](reference/EventsSubscribeCheck.md) | `confirmed` |
| `EventsUnsubscribe` | `events` | `destructive` | `event-subscription` | implemented | explicit: `sessionRef` | yes | [reference](reference/EventsUnsubscribe.md) | `confirmed` |
| `EventsUnsubscribeUrl` | `events` | `destructive` | `event-subscription` | implemented | explicit: `sessionRef` | yes | [reference](reference/EventsUnsubscribeUrl.md) | `confirmed` |
| `FindInBlackList` | `blacklist` | `read` | `personal` | implemented | internal or sessionRef | no | [reference](reference/FindInBlackList.md) | `confirmed` |
| `FindPeople` | `person` | `read` | `personal` | implemented | internal or sessionRef | no | [reference](reference/FindPeople.md) | `confirmed` |
| `FindPersonByIdentifier` | `person` | `read` | `personal` | implemented | internal or sessionRef | no | [reference](reference/FindPersonByIdentifier.md) | `confirmed` |
| `FindVehicle` | `vehicle` | `read` | `vehicle` | implemented | internal or sessionRef | no | [reference](reference/FindVehicle.md) | `confirmed` |
| `FindVisitorRequest` | `visitor` | `read` | `visitor-request` | implemented | internal or sessionRef | no | [reference](reference/FindVisitorRequest.md) | `confirmed` |
| `FindVisitors` | `visitor` | `read` | `personal` | implemented | internal or sessionRef | no | [reference](reference/FindVisitors.md) | `confirmed` |
| `GenerateAdvancedParsecQRCode` | `identifier` | `security` | `credentials` | implemented | internal or sessionRef | not established | [reference](reference/GenerateAdvancedParsecQRCode.md) | `conditional` |
| `GenerateParsecQRCode` | `identifier` | `security` | `credentials` | implemented | internal or sessionRef | not established | [reference](reference/GenerateParsecQRCode.md) | `conditional` |
| `GetAcceptedVisitorRequests` | `visitor` | `read` | `visitor-request` | implemented | internal or sessionRef | no | [reference](reference/GetAcceptedVisitorRequests.md) | `confirmed` |
| `GetAccessGroups` | `access-group` | `read` | `access-policy` | implemented | internal or sessionRef | no | [reference](reference/GetAccessGroups.md) | `confirmed` |
| `GetAccessSchedules` | `schedule` | `read` | `access-schedule` | implemented | internal or sessionRef | no | [reference](reference/GetAccessSchedules.md) | `confirmed` |
| `GetAdvancedQRGroups` | `identifier` | `read` | `access-policy` | implemented | internal or sessionRef | no | [reference](reference/GetAdvancedQRGroups.md) | `confirmed` |
| `GetAllBioIdentifiers` | `biometrics` | `read` | `biometrics` | implemented | internal or sessionRef | no | [reference](reference/GetAllBioIdentifiers.md) | `confirmed` |
| `GetAllStockIdentifiers` | `identifier` | `read` | `identifier` | implemented | internal or sessionRef | no | [reference](reference/GetAllStockIdentifiers.md) | `confirmed` |
| `GetAnyData` | `unknown` | `write` | `unknown` | implemented | internal or sessionRef | not established | [reference](reference/GetAnyData.md) | `not_called` |
| `GetBlackList` | `blacklist` | `read` | `personal` | implemented | internal or sessionRef | no | [reference](reference/GetBlackList.md) | `confirmed` |
| `GetCardCodeFromUID` | `identifier` | `read` | `identifier` | implemented | internal or sessionRef | no | [reference](reference/GetCardCodeFromUID.md) | `confirmed` |
| `GetDomains` | `service` | `read` | `metadata` | implemented | no ready session needed | no | [reference](reference/GetDomains.md) | `confirmed` |
| `GetEventHistoryResult` | `events` | `read` | `event-history` | implemented | explicit: `sessionRef`, `reportRef` | no | [reference](reference/GetEventHistoryResult.md) | `confirmed` |
| `GetEventHistoryResultCount` | `events` | `read` | `event-history` | implemented | explicit: `sessionRef`, `reportRef` | no | [reference](reference/GetEventHistoryResultCount.md) | `confirmed` |
| `GetEvents` | `events` | `read` | `event-history` | implemented | internal or sessionRef | no | [reference](reference/GetEvents.md) | `confirmed` |
| `GetFreeStockIdentifier` | `identifier` | `read` | `identifier` | implemented | internal or sessionRef | no | [reference](reference/GetFreeStockIdentifier.md) | `confirmed` |
| `GetHardwareEvents` | `events` | `read` | `event-stream` | implemented | explicit: `sessionRef` | no | [reference](reference/GetHardwareEvents.md) | `confirmed` |
| `GetHardwareEventsResolved` | `events` | `read` | `event-stream` | implemented | explicit: `sessionRef` | no | [reference](reference/GetHardwareEventsResolved.md) | `confirmed` |
| `GetHardwareState` | `hardware` | `read` | `hardware-state` | implemented | internal or sessionRef | no | [reference](reference/GetHardwareState.md) | `confirmed` |
| `GetHolidays` | `schedule` | `read` | `holiday` | implemented | internal or sessionRef | no | [reference](reference/GetHolidays.md) | `confirmed` |
| `GetIdentifierExtraData` | `identifier` | `read` | `access-policy` | implemented | internal or sessionRef | no | [reference](reference/GetIdentifierExtraData.md) | `confirmed` |
| `GetInheritedAccessGroups` | `access-group` | `read` | `access-policy` | implemented | internal or sessionRef | no | [reference](reference/GetInheritedAccessGroups.md) | `confirmed` |
| `GetIssuedVisitorRequests` | `visitor` | `read` | `visitor-request` | implemented | internal or sessionRef | no | [reference](reference/GetIssuedVisitorRequests.md) | `confirmed` |
| `GetLicenseDongleInfo` | `license` | `read` | `license` | implemented | internal or sessionRef | no | [reference](reference/GetLicenseDongleInfo.md) | `confirmed` |
| `GetMultipleBioIdentifiers` | `biometrics` | `read` | `biometrics` | implemented | internal or sessionRef | no | [reference](reference/GetMultipleBioIdentifiers.md) | `confirmed` |
| `GetMultiplePersons` | `person` | `read` | `personal` | implemented | internal or sessionRef | no | [reference](reference/GetMultiplePersons.md) | `confirmed` |
| `GetObjectName` | `unknown` | `read` | `unknown` | implemented | internal or sessionRef | no | [reference](reference/GetObjectName.md) | `confirmed` |
| `GetOrgUnit` | `org-unit` | `read` | `organization` | implemented | internal or sessionRef | no | [reference](reference/GetOrgUnit.md) | `confirmed` |
| `GetOrgUnitSubItems` | `org-unit` | `read` | `personal` | implemented | internal or sessionRef | no | [reference](reference/GetOrgUnitSubItems.md) | `confirmed` |
| `GetOrgUnitSubItemsHierarhyWithPersons` | `org-unit` | `read` | `personal` | implemented | internal or sessionRef | no | [reference](reference/GetOrgUnitSubItemsHierarhyWithPersons.md) | `confirmed` |
| `GetOrgUnitSubItemsHierarhyWithVehicle` | `org-unit` | `read` | `vehicle` | implemented | internal or sessionRef | no | [reference](reference/GetOrgUnitSubItemsHierarhyWithVehicle.md) | `confirmed` |
| `GetOrgUnitSubItemsHierarhyWithVisitors` | `org-unit` | `read` | `personal` | implemented | internal or sessionRef | no | [reference](reference/GetOrgUnitSubItemsHierarhyWithVisitors.md) | `confirmed` |
| `GetOrgUnitsHierarhy` | `org-unit` | `read` | `organization` | implemented | internal or sessionRef | no | [reference](reference/GetOrgUnitsHierarhy.md) | `confirmed` |
| `GetOrgUnitsHierarhyWithPersons` | `org-unit` | `read` | `personal` | implemented | internal or sessionRef | no | [reference](reference/GetOrgUnitsHierarhyWithPersons.md) | `confirmed` |
| `GetOrgUnitsHierarhyWithVehicle` | `org-unit` | `read` | `vehicle` | implemented | internal or sessionRef | no | [reference](reference/GetOrgUnitsHierarhyWithVehicle.md) | `confirmed` |
| `GetOrgUnitsHierarhyWithVisitors` | `org-unit` | `read` | `personal` | implemented | internal or sessionRef | no | [reference](reference/GetOrgUnitsHierarhyWithVisitors.md) | `confirmed` |
| `GetPassageRoles` | `identifier` | `read` | `access-policy` | implemented | internal or sessionRef | no | [reference](reference/GetPassageRoles.md) | `confirmed` |
| `GetPerson` | `person` | `read` | `personal` | implemented | internal or sessionRef | no | [reference](reference/GetPerson.md) | `confirmed` |
| `GetPersonBioIdentifiers` | `biometrics` | `read` | `biometrics` | implemented | internal or sessionRef | no | [reference](reference/GetPersonBioIdentifiers.md) | `confirmed` |
| `GetPersonExtraFieldTemplates` | `person` | `read` | `metadata` | implemented | internal or sessionRef | no | [reference](reference/GetPersonExtraFieldTemplates.md) | `confirmed` |
| `GetPersonExtraFieldValue` | `person` | `read` | `field-value` | implemented | internal or sessionRef | no | [reference](reference/GetPersonExtraFieldValue.md) | `confirmed` |
| `GetPersonExtraFieldValueString` | `person` | `read` | `field-value` | implemented | internal or sessionRef | no | [reference](reference/GetPersonExtraFieldValueString.md) | `confirmed` |
| `GetPersonExtraFieldValues` | `person` | `read` | `field-value` | implemented | internal or sessionRef | no | [reference](reference/GetPersonExtraFieldValues.md) | `confirmed` |
| `GetPersonIdentifiers` | `identifier` | `read` | `identifier` | implemented | internal or sessionRef | no | [reference](reference/GetPersonIdentifiers.md) | `confirmed` |
| `GetPersonScheduleFixes` | `schedule` | `read` | `worktime` | implemented | internal or sessionRef | no | [reference](reference/GetPersonScheduleFixes.md) | `confirmed` |
| `GetPersonVisitorRequests` | `visitor` | `read` | `visitor-request` | implemented | internal or sessionRef | no | [reference](reference/GetPersonVisitorRequests.md) | `confirmed` |
| `GetPersonWorktimeSchedule` | `schedule` | `read` | `worktime` | implemented | internal or sessionRef | no | [reference](reference/GetPersonWorktimeSchedule.md) | `confirmed` |
| `GetPersonsChangedAfter` | `person` | `read` | `personal` | implemented | internal or sessionRef | no | [reference](reference/GetPersonsChangedAfter.md) | `confirmed` |
| `GetPersonsDeletedAfter` | `person` | `read` | `personal` | implemented | internal or sessionRef | no | [reference](reference/GetPersonsDeletedAfter.md) | `confirmed` |
| `GetRootOrgUnit` | `org-unit` | `read` | `organization` | implemented | internal or sessionRef | no | [reference](reference/GetRootOrgUnit.md) | `confirmed` |
| `GetRootTerritory` | `territory` | `read` | `topology` | implemented | internal or sessionRef | no | [reference](reference/GetRootTerritory.md) | `confirmed` |
| `GetSchedule` | `schedule` | `read` | `schedule` | implemented | internal or sessionRef | no | [reference](reference/GetSchedule.md) | `confirmed` |
| `GetScheduleDetails` | `schedule` | `read` | `schedule` | implemented | internal or sessionRef | no | [reference](reference/GetScheduleDetails.md) | `confirmed` |
| `GetScheduleIntervals` | `schedule` | `read` | `schedule` | implemented | internal or sessionRef | no | [reference](reference/GetScheduleIntervals.md) | `confirmed` |
| `GetSubAccessGroups` | `access-group` | `read` | `access-policy` | implemented | internal or sessionRef | no | [reference](reference/GetSubAccessGroups.md) | `confirmed` |
| `GetTerritoriesHierarhy` | `territory` | `read` | `topology` | implemented | internal or sessionRef | no | [reference](reference/GetTerritoriesHierarhy.md) | `confirmed` |
| `GetTerritory` | `territory` | `read` | `topology` | implemented | internal or sessionRef | no | [reference](reference/GetTerritory.md) | `confirmed` |
| `GetTerritorySubItems` | `territory` | `read` | `topology` | implemented | internal or sessionRef | no | [reference](reference/GetTerritorySubItems.md) | `confirmed` |
| `GetTransactionClasses` | `events` | `read` | `metadata` | implemented | internal or sessionRef | no | [reference](reference/GetTransactionClasses.md) | `confirmed` |
| `GetTransactionTypes` | `events` | `read` | `metadata` | implemented | internal or sessionRef | no | [reference](reference/GetTransactionTypes.md) | `confirmed` |
| `GetUnique4bCardCode` | `identifier` | `read` | `identifier` | implemented | internal or sessionRef | no | [reference](reference/GetUnique4bCardCode.md) | `confirmed` |
| `GetVehicleExtraFieldTemplates` | `vehicle` | `read` | `metadata` | implemented | internal or sessionRef | no | [reference](reference/GetVehicleExtraFieldTemplates.md) | `confirmed` |
| `GetVersion` | `service` | `read` | `metadata` | implemented | no ready session needed | no | [reference](reference/GetVersion.md) | `confirmed` |
| `GetVisitorExtraFieldTemplates` | `visitor` | `read` | `metadata` | implemented | internal or sessionRef | no | [reference](reference/GetVisitorExtraFieldTemplates.md) | `confirmed` |
| `GetVisitorRequest` | `visitor` | `read` | `visitor-request` | implemented | internal or sessionRef | no | [reference](reference/GetVisitorRequest.md) | `confirmed` |
| `GetVisitorRequestWithAudit` | `visitor` | `read` | `visitor-request` | implemented | internal or sessionRef | no | [reference](reference/GetVisitorRequestWithAudit.md) | `confirmed` |
| `GetVisitorRequests` | `visitor` | `read` | `visitor-request` | implemented | internal or sessionRef | no | [reference](reference/GetVisitorRequests.md) | `confirmed` |
| `GetWorktimeSchedules` | `schedule` | `read` | `worktime` | implemented | internal or sessionRef | no | [reference](reference/GetWorktimeSchedules.md) | `confirmed` |
| `LicenseGetComponent` | `license` | `read` | `license` | implemented | internal or sessionRef | no | [reference](reference/LicenseGetComponent.md) | `conditional` |
| `LicenseGetComponentInfo` | `license` | `read` | `license` | implemented | internal or sessionRef | no | [reference](reference/LicenseGetComponentInfo.md) | `conditional` |
| `LicenseRegisterFeatureObject` | `license` | `security` | `license` | implemented | internal or sessionRef | yes | [reference](reference/LicenseRegisterFeatureObject.md) | `conditional` |
| `LicenseRegisterServer` | `license` | `security` | `license` | implemented | internal or sessionRef | yes | [reference](reference/LicenseRegisterServer.md) | `conditional` |
| `OpenEventHistorySession` | `events` | `read` | `event-history` | implemented | explicit: `sessionRef` | no | [reference](reference/OpenEventHistorySession.md) | `confirmed` |
| `OpenOrgUnitEditingSession` | `org-unit` | `write` | `editing-session` | implemented | explicit: `sessionRef` | no | [reference](reference/OpenOrgUnitEditingSession.md) | `confirmed` |
| `OpenPersonEditingSession` | `person` | `write` | `editing-session` | implemented | explicit: `sessionRef` | no | [reference](reference/OpenPersonEditingSession.md) | `confirmed` |
| `OpenSession` | `session` | `session` | `credentials` | implemented | no ready session needed | no | [reference](reference/OpenSession.md) | `confirmed` |
| `OpenSessionWithInLocale` | `session` | `session` | `credentials` | implemented | no ready session needed | no | [reference](reference/OpenSessionWithInLocale.md) | `confirmed` |
| `PersonSearch` | `person` | `read` | `personal` | implemented | internal or sessionRef | no | [reference](reference/PersonSearch.md) | `confirmed` |
| `RemoveFromBlackList` | `blacklist` | `security` | `personal` | implemented | internal or sessionRef | yes | [reference](reference/RemoveFromBlackList.md) | `confirmed` |
| `SaveBioIdentifier` | `biometrics` | `write` | `biometrics` | implemented | internal or sessionRef | yes | [reference](reference/SaveBioIdentifier.md) | `confirmed` |
| `SaveOrgUnit` | `org-unit` | `write` | `organization` | implemented | edit reference: `orgUnitEditRef` | yes | [reference](reference/SaveOrgUnit.md) | `confirmed` |
| `SavePassageRole` | `identifier` | `write` | `access-policy` | implemented | internal or sessionRef | yes | [reference](reference/SavePassageRole.md) | `confirmed` |
| `SavePerson` | `person` | `write` | `personal` | implemented | edit reference: `personEditRef` | yes | [reference](reference/SavePerson.md) | `confirmed` |
| `SavePersonScheduleFix` | `schedule` | `write` | `worktime` | implemented | internal or sessionRef | yes | [reference](reference/SavePersonScheduleFix.md) | `confirmed` |
| `SaveSchedule` | `schedule` | `security` | `schedule` | implemented | internal or sessionRef | yes | [reference](reference/SaveSchedule.md) | `confirmed` |
| `SaveVisitorRequest` | `visitor` | `write` | `visitor-request` | implemented | internal or sessionRef | yes | [reference](reference/SaveVisitorRequest.md) | `confirmed` |
| `SendHardwareCommand` | `hardware` | `hardware` | `hardware-command` | implemented | internal or sessionRef | yes | [reference](reference/SendHardwareCommand.md) | `conditional` |
| `SendVerificationCommand` | `hardware` | `hardware` | `hardware-command` | implemented | internal or sessionRef | yes | [reference](reference/SendVerificationCommand.md) | `not_called` |
| `SetHolidays` | `schedule` | `security` | `holiday` | implemented | internal or sessionRef | yes | [reference](reference/SetHolidays.md) | `confirmed` |
| `SetIdentifierExtraData` | `identifier` | `security` | `access-policy` | implemented | internal or sessionRef | yes | [reference](reference/SetIdentifierExtraData.md) | `confirmed` |
| `SetIdentifierPrivileges` | `identifier` | `security` | `access-policy` | implemented | internal or sessionRef | yes | [reference](reference/SetIdentifierPrivileges.md) | `confirmed` |
| `SetInheritedAccessGroups` | `access-group` | `security` | `access-policy` | implemented | internal or sessionRef | yes | [reference](reference/SetInheritedAccessGroups.md) | `confirmed` |
| `SetPersonExtraFieldValue` | `person` | `write` | `field-value` | implemented | edit reference: `personEditRef` | yes | [reference](reference/SetPersonExtraFieldValue.md) | `confirmed` |
| `SetPersonExtraFieldValues` | `person` | `write` | `field-value` | implemented | edit reference: `personEditRef` | yes | [reference](reference/SetPersonExtraFieldValues.md) | `confirmed` |
| `SetPersonOrgUnit` | `person` | `write` | `personal` | implemented | edit reference: `personEditRef` | yes | [reference](reference/SetPersonOrgUnit.md) | `confirmed` |
| `SetPersonPhoto` | `person` | `write` | `photo` | implemented | edit reference: `personEditRef` | yes | [reference](reference/SetPersonPhoto.md) | `confirmed` |
| `SetPersonWorktimeSchedule` | `schedule` | `write` | `worktime` | implemented | edit reference: `personEditRef` | yes | [reference](reference/SetPersonWorktimeSchedule.md) | `confirmed` |
| `SetScheduleDays` | `schedule` | `security` | `schedule` | implemented | internal or sessionRef | yes | [reference](reference/SetScheduleDays.md) | `confirmed` |
| `SetScheduleFix` | `schedule` | `security` | `schedule` | implemented | internal or sessionRef | yes | [reference](reference/SetScheduleFix.md) | `confirmed` |
| `UnblockPerson` | `person` | `security` | `access-policy` | implemented | edit reference: `personEditRef` | yes | [reference](reference/UnblockPerson.md) | `confirmed` |
| `ValidateExtraFieldValue` | `unknown` | `read` | `field-value` | implemented | internal or sessionRef | no | [reference](reference/ValidateExtraFieldValue.md) | `confirmed` |

Do not edit the table by hand: it is generated by `scripts/gen-catalog.mjs`. Check with `npm run docs:check`, regenerate with `npm run docs:generate`.
