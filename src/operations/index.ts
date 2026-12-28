// Единственный перечень деклараций операций v2: одна строка импорта и одна строка списка на операцию.
// Экспорты: DECLARATIONS.
// Потребляет: модули src/operations/<ИмяSDK>.ts (ЛИТЕРАЛЬНЫЕ относительные импорты: glob-импорты запрещены, каждый модуль обязан быть достижим от server.ts — test/distribution.test.ts).
// Порядок — по алфавиту имён SDK (в обоих местах): правки соседних пакетов не пересекаются; тест test/operations-contract.test.ts сверяет перечень с записями реестра, у которых есть `operation`.
// Реестр (src/registry.ts) связывает каждую декларацию с диапазонами WSDL записи того же имени (operations/bind.ts); записи без декларации остаются без `operation`.

import { declaration as ActivateVisitorRequest } from './ActivateVisitorRequest.ts';
import { declaration as AddBioIdentifier } from './AddBioIdentifier.ts';
import { declaration as AddPersonIdentifier } from './AddPersonIdentifier.ts';
import { declaration as AddPersonScheduleFix } from './AddPersonScheduleFix.ts';
import { declaration as AddSubAccessGroup } from './AddSubAccessGroup.ts';
import { declaration as AddToBlackList } from './AddToBlackList.ts';
import { declaration as BlockPerson } from './BlockPerson.ts';
import { declaration as ChangePersonIdentifier } from './ChangePersonIdentifier.ts';
import { declaration as CheckRole } from './CheckRole.ts';
import { declaration as CloseAllActiveVisitorRequests } from './CloseAllActiveVisitorRequests.ts';
import { declaration as CloseEventHistorySession } from './CloseEventHistorySession.ts';
import { declaration as CloseOrgUnitEditingSession } from './CloseOrgUnitEditingSession.ts';
import { declaration as ClosePersonEditingSession } from './ClosePersonEditingSession.ts';
import { declaration as CloseSession } from './CloseSession.ts';
import { declaration as CloseVisitorRequest } from './CloseVisitorRequest.ts';
import { declaration as ContinueSession } from './ContinueSession.ts';
import { declaration as CreateAccessGroup } from './CreateAccessGroup.ts';
import { declaration as CreateAccessSchedule } from './CreateAccessSchedule.ts';
import { declaration as CreateAdvancedQRGroup } from './CreateAdvancedQRGroup.ts';
import { declaration as CreateOrgUnit } from './CreateOrgUnit.ts';
import { declaration as CreatePassageRole } from './CreatePassageRole.ts';
import { declaration as CreatePerson } from './CreatePerson.ts';
import { declaration as CreateStockIdentifier } from './CreateStockIdentifier.ts';
import { declaration as CreateTempAccessGroup } from './CreateTempAccessGroup.ts';
import { declaration as CreateVehicle } from './CreateVehicle.ts';
import { declaration as CreateVehicleAccessGroup } from './CreateVehicleAccessGroup.ts';
import { declaration as CreateVehicleTempAccessGroup } from './CreateVehicleTempAccessGroup.ts';
import { declaration as CreateVisitor } from './CreateVisitor.ts';
import { declaration as CreateVisitorRequest } from './CreateVisitorRequest.ts';
import { declaration as CreateWorktimeSchedule } from './CreateWorktimeSchedule.ts';
import { declaration as DeleteAccessGroup } from './DeleteAccessGroup.ts';
import { declaration as DeleteAdvancedQRGroup } from './DeleteAdvancedQRGroup.ts';
import { declaration as DeleteBioIdentifier } from './DeleteBioIdentifier.ts';
import { declaration as DeleteHolidays } from './DeleteHolidays.ts';
import { declaration as DeleteIdentifier } from './DeleteIdentifier.ts';
import { declaration as DeleteIssuedVisitorRequest } from './DeleteIssuedVisitorRequest.ts';
import { declaration as DeleteOrgUnit } from './DeleteOrgUnit.ts';
import { declaration as DeletePassageRole } from './DeletePassageRole.ts';
import { declaration as DeletePerson } from './DeletePerson.ts';
import { declaration as DeletePersonBioIdentifier } from './DeletePersonBioIdentifier.ts';
import { declaration as DeletePersonScheduleFix } from './DeletePersonScheduleFix.ts';
import { declaration as DeleteSchedule } from './DeleteSchedule.ts';
import { declaration as DeleteScheduleDays } from './DeleteScheduleDays.ts';
import { declaration as DeleteStockIdentifier } from './DeleteStockIdentifier.ts';
import { declaration as DeleteSubAccessGroup } from './DeleteSubAccessGroup.ts';
import { declaration as EventsSubscribe } from './EventsSubscribe.ts';
import { declaration as EventsSubscribeCheck } from './EventsSubscribeCheck.ts';
import { declaration as EventsUnsubscribe } from './EventsUnsubscribe.ts';
import { declaration as EventsUnsubscribeUrl } from './EventsUnsubscribeUrl.ts';
import { declaration as FindInBlackList } from './FindInBlackList.ts';
import { declaration as FindPeople } from './FindPeople.ts';
import { declaration as FindPersonByIdentifier } from './FindPersonByIdentifier.ts';
import { declaration as FindVehicle } from './FindVehicle.ts';
import { declaration as FindVisitorRequest } from './FindVisitorRequest.ts';
import { declaration as FindVisitors } from './FindVisitors.ts';
import { declaration as GenerateAdvancedParsecQRCode } from './GenerateAdvancedParsecQRCode.ts';
import { declaration as GenerateParsecQRCode } from './GenerateParsecQRCode.ts';
import { declaration as GetAcceptedVisitorRequests } from './GetAcceptedVisitorRequests.ts';
import { declaration as GetAccessGroups } from './GetAccessGroups.ts';
import { declaration as GetAccessSchedules } from './GetAccessSchedules.ts';
import { declaration as GetAdvancedQRGroups } from './GetAdvancedQRGroups.ts';
import { declaration as GetAllBioIdentifiers } from './GetAllBioIdentifiers.ts';
import { declaration as GetAllStockIdentifiers } from './GetAllStockIdentifiers.ts';
import { declaration as GetAnyData } from './GetAnyData.ts';
import { declaration as GetBlackList } from './GetBlackList.ts';
import { declaration as GetCardCodeFromUID } from './GetCardCodeFromUID.ts';
import { declaration as GetDomains } from './GetDomains.ts';
import { declaration as GetEventHistoryResult } from './GetEventHistoryResult.ts';
import { declaration as GetEventHistoryResultCount } from './GetEventHistoryResultCount.ts';
import { declaration as GetEvents } from './GetEvents.ts';
import { declaration as GetFreeStockIdentifier } from './GetFreeStockIdentifier.ts';
import { declaration as GetHardwareEvents } from './GetHardwareEvents.ts';
import { declaration as GetHardwareEventsResolved } from './GetHardwareEventsResolved.ts';
import { declaration as GetHardwareState } from './GetHardwareState.ts';
import { declaration as GetHolidays } from './GetHolidays.ts';
import { declaration as GetIdentifierExtraData } from './GetIdentifierExtraData.ts';
import { declaration as GetInheritedAccessGroups } from './GetInheritedAccessGroups.ts';
import { declaration as GetIssuedVisitorRequests } from './GetIssuedVisitorRequests.ts';
import { declaration as GetLicenseDongleInfo } from './GetLicenseDongleInfo.ts';
import { declaration as GetMultipleBioIdentifiers } from './GetMultipleBioIdentifiers.ts';
import { declaration as GetMultiplePersons } from './GetMultiplePersons.ts';
import { declaration as GetObjectName } from './GetObjectName.ts';
import { declaration as GetOrgUnit } from './GetOrgUnit.ts';
import { declaration as GetOrgUnitSubItems } from './GetOrgUnitSubItems.ts';
import { declaration as GetOrgUnitSubItemsHierarhyWithPersons } from './GetOrgUnitSubItemsHierarhyWithPersons.ts';
import { declaration as GetOrgUnitSubItemsHierarhyWithVehicle } from './GetOrgUnitSubItemsHierarhyWithVehicle.ts';
import { declaration as GetOrgUnitSubItemsHierarhyWithVisitors } from './GetOrgUnitSubItemsHierarhyWithVisitors.ts';
import { declaration as GetOrgUnitsHierarhy } from './GetOrgUnitsHierarhy.ts';
import { declaration as GetOrgUnitsHierarhyWithPersons } from './GetOrgUnitsHierarhyWithPersons.ts';
import { declaration as GetOrgUnitsHierarhyWithVehicle } from './GetOrgUnitsHierarhyWithVehicle.ts';
import { declaration as GetOrgUnitsHierarhyWithVisitors } from './GetOrgUnitsHierarhyWithVisitors.ts';
import { declaration as GetPassageRoles } from './GetPassageRoles.ts';
import { declaration as GetPerson } from './GetPerson.ts';
import { declaration as GetPersonBioIdentifiers } from './GetPersonBioIdentifiers.ts';
import { declaration as GetPersonExtraFieldTemplates } from './GetPersonExtraFieldTemplates.ts';
import { declaration as GetPersonExtraFieldValue } from './GetPersonExtraFieldValue.ts';
import { declaration as GetPersonExtraFieldValueString } from './GetPersonExtraFieldValueString.ts';
import { declaration as GetPersonExtraFieldValues } from './GetPersonExtraFieldValues.ts';
import { declaration as GetPersonIdentifiers } from './GetPersonIdentifiers.ts';
import { declaration as GetPersonScheduleFixes } from './GetPersonScheduleFixes.ts';
import { declaration as GetPersonVisitorRequests } from './GetPersonVisitorRequests.ts';
import { declaration as GetPersonWorktimeSchedule } from './GetPersonWorktimeSchedule.ts';
import { declaration as GetPersonsChangedAfter } from './GetPersonsChangedAfter.ts';
import { declaration as GetPersonsDeletedAfter } from './GetPersonsDeletedAfter.ts';
import { declaration as GetRootOrgUnit } from './GetRootOrgUnit.ts';
import { declaration as GetRootTerritory } from './GetRootTerritory.ts';
import { declaration as GetSchedule } from './GetSchedule.ts';
import { declaration as GetScheduleDetails } from './GetScheduleDetails.ts';
import { declaration as GetScheduleIntervals } from './GetScheduleIntervals.ts';
import { declaration as GetSubAccessGroups } from './GetSubAccessGroups.ts';
import { declaration as GetTerritoriesHierarhy } from './GetTerritoriesHierarhy.ts';
import { declaration as GetTerritory } from './GetTerritory.ts';
import { declaration as GetTerritorySubItems } from './GetTerritorySubItems.ts';
import { declaration as GetTransactionClasses } from './GetTransactionClasses.ts';
import { declaration as GetTransactionTypes } from './GetTransactionTypes.ts';
import { declaration as GetUnique4bCardCode } from './GetUnique4bCardCode.ts';
import { declaration as GetVehicleExtraFieldTemplates } from './GetVehicleExtraFieldTemplates.ts';
import { declaration as GetVersion } from './GetVersion.ts';
import { declaration as GetVisitorExtraFieldTemplates } from './GetVisitorExtraFieldTemplates.ts';
import { declaration as GetVisitorRequest } from './GetVisitorRequest.ts';
import { declaration as GetVisitorRequestWithAudit } from './GetVisitorRequestWithAudit.ts';
import { declaration as GetVisitorRequests } from './GetVisitorRequests.ts';
import { declaration as GetWorktimeSchedules } from './GetWorktimeSchedules.ts';
import { declaration as LicenseGetComponent } from './LicenseGetComponent.ts';
import { declaration as LicenseGetComponentInfo } from './LicenseGetComponentInfo.ts';
import { declaration as LicenseRegisterFeatureObject } from './LicenseRegisterFeatureObject.ts';
import { declaration as LicenseRegisterServer } from './LicenseRegisterServer.ts';
import { declaration as OpenEventHistorySession } from './OpenEventHistorySession.ts';
import { declaration as OpenOrgUnitEditingSession } from './OpenOrgUnitEditingSession.ts';
import { declaration as OpenPersonEditingSession } from './OpenPersonEditingSession.ts';
import { declaration as OpenSession } from './OpenSession.ts';
import { declaration as OpenSessionWithInLocale } from './OpenSessionWithInLocale.ts';
import { declaration as PersonSearch } from './PersonSearch.ts';
import { declaration as RemoveFromBlackList } from './RemoveFromBlackList.ts';
import { declaration as SaveBioIdentifier } from './SaveBioIdentifier.ts';
import { declaration as SaveOrgUnit } from './SaveOrgUnit.ts';
import { declaration as SavePassageRole } from './SavePassageRole.ts';
import { declaration as SavePerson } from './SavePerson.ts';
import { declaration as SavePersonScheduleFix } from './SavePersonScheduleFix.ts';
import { declaration as SaveSchedule } from './SaveSchedule.ts';
import { declaration as SaveVisitorRequest } from './SaveVisitorRequest.ts';
import { declaration as SendHardwareCommand } from './SendHardwareCommand.ts';
import { declaration as SendVerificationCommand } from './SendVerificationCommand.ts';
import { declaration as SetHolidays } from './SetHolidays.ts';
import { declaration as SetIdentifierExtraData } from './SetIdentifierExtraData.ts';
import { declaration as SetIdentifierPrivileges } from './SetIdentifierPrivileges.ts';
import { declaration as SetInheritedAccessGroups } from './SetInheritedAccessGroups.ts';
import { declaration as SetPersonExtraFieldValue } from './SetPersonExtraFieldValue.ts';
import { declaration as SetPersonExtraFieldValues } from './SetPersonExtraFieldValues.ts';
import { declaration as SetPersonOrgUnit } from './SetPersonOrgUnit.ts';
import { declaration as SetPersonPhoto } from './SetPersonPhoto.ts';
import { declaration as SetPersonWorktimeSchedule } from './SetPersonWorktimeSchedule.ts';
import { declaration as SetScheduleDays } from './SetScheduleDays.ts';
import { declaration as SetScheduleFix } from './SetScheduleFix.ts';
import { declaration as UnblockPerson } from './UnblockPerson.ts';
import { declaration as ValidateExtraFieldValue } from './ValidateExtraFieldValue.ts';

export const DECLARATIONS = Object.freeze([
  ActivateVisitorRequest,
  AddBioIdentifier,
  AddPersonIdentifier,
  AddPersonScheduleFix,
  AddSubAccessGroup,
  AddToBlackList,
  BlockPerson,
  ChangePersonIdentifier,
  CheckRole,
  CloseAllActiveVisitorRequests,
  CloseEventHistorySession,
  CloseOrgUnitEditingSession,
  ClosePersonEditingSession,
  CloseSession,
  CloseVisitorRequest,
  ContinueSession,
  CreateAccessGroup,
  CreateAccessSchedule,
  CreateAdvancedQRGroup,
  CreateOrgUnit,
  CreatePassageRole,
  CreatePerson,
  CreateStockIdentifier,
  CreateTempAccessGroup,
  CreateVehicle,
  CreateVehicleAccessGroup,
  CreateVehicleTempAccessGroup,
  CreateVisitor,
  CreateVisitorRequest,
  CreateWorktimeSchedule,
  DeleteAccessGroup,
  DeleteAdvancedQRGroup,
  DeleteBioIdentifier,
  DeleteHolidays,
  DeleteIdentifier,
  DeleteIssuedVisitorRequest,
  DeleteOrgUnit,
  DeletePassageRole,
  DeletePerson,
  DeletePersonBioIdentifier,
  DeletePersonScheduleFix,
  DeleteSchedule,
  DeleteScheduleDays,
  DeleteStockIdentifier,
  DeleteSubAccessGroup,
  EventsSubscribe,
  EventsSubscribeCheck,
  EventsUnsubscribe,
  EventsUnsubscribeUrl,
  FindInBlackList,
  FindPeople,
  FindPersonByIdentifier,
  FindVehicle,
  FindVisitorRequest,
  FindVisitors,
  GenerateAdvancedParsecQRCode,
  GenerateParsecQRCode,
  GetAcceptedVisitorRequests,
  GetAccessGroups,
  GetAccessSchedules,
  GetAdvancedQRGroups,
  GetAllBioIdentifiers,
  GetAllStockIdentifiers,
  GetAnyData,
  GetBlackList,
  GetCardCodeFromUID,
  GetDomains,
  GetEventHistoryResult,
  GetEventHistoryResultCount,
  GetEvents,
  GetFreeStockIdentifier,
  GetHardwareEvents,
  GetHardwareEventsResolved,
  GetHardwareState,
  GetHolidays,
  GetIdentifierExtraData,
  GetInheritedAccessGroups,
  GetIssuedVisitorRequests,
  GetLicenseDongleInfo,
  GetMultipleBioIdentifiers,
  GetMultiplePersons,
  GetObjectName,
  GetOrgUnit,
  GetOrgUnitSubItems,
  GetOrgUnitSubItemsHierarhyWithPersons,
  GetOrgUnitSubItemsHierarhyWithVehicle,
  GetOrgUnitSubItemsHierarhyWithVisitors,
  GetOrgUnitsHierarhy,
  GetOrgUnitsHierarhyWithPersons,
  GetOrgUnitsHierarhyWithVehicle,
  GetOrgUnitsHierarhyWithVisitors,
  GetPassageRoles,
  GetPerson,
  GetPersonBioIdentifiers,
  GetPersonExtraFieldTemplates,
  GetPersonExtraFieldValue,
  GetPersonExtraFieldValueString,
  GetPersonExtraFieldValues,
  GetPersonIdentifiers,
  GetPersonScheduleFixes,
  GetPersonVisitorRequests,
  GetPersonWorktimeSchedule,
  GetPersonsChangedAfter,
  GetPersonsDeletedAfter,
  GetRootOrgUnit,
  GetRootTerritory,
  GetSchedule,
  GetScheduleDetails,
  GetScheduleIntervals,
  GetSubAccessGroups,
  GetTerritoriesHierarhy,
  GetTerritory,
  GetTerritorySubItems,
  GetTransactionClasses,
  GetTransactionTypes,
  GetUnique4bCardCode,
  GetVehicleExtraFieldTemplates,
  GetVersion,
  GetVisitorExtraFieldTemplates,
  GetVisitorRequest,
  GetVisitorRequestWithAudit,
  GetVisitorRequests,
  GetWorktimeSchedules,
  LicenseGetComponent,
  LicenseGetComponentInfo,
  LicenseRegisterFeatureObject,
  LicenseRegisterServer,
  OpenEventHistorySession,
  OpenOrgUnitEditingSession,
  OpenPersonEditingSession,
  OpenSession,
  OpenSessionWithInLocale,
  PersonSearch,
  RemoveFromBlackList,
  SaveBioIdentifier,
  SaveOrgUnit,
  SavePassageRole,
  SavePerson,
  SavePersonScheduleFix,
  SaveSchedule,
  SaveVisitorRequest,
  SendHardwareCommand,
  SendVerificationCommand,
  SetHolidays,
  SetIdentifierExtraData,
  SetIdentifierPrivileges,
  SetInheritedAccessGroups,
  SetPersonExtraFieldValue,
  SetPersonExtraFieldValues,
  SetPersonOrgUnit,
  SetPersonPhoto,
  SetPersonWorktimeSchedule,
  SetScheduleDays,
  SetScheduleFix,
  UnblockPerson,
  ValidateExtraFieldValue,
] as const);
