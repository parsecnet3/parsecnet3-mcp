// Единственный перечень деклараций операций v2: одна строка импорта и одна строка списка на операцию.
// Экспорты: DECLARATIONS.
// Потребляет: модули src/operations/<ИмяSDK>.mjs (ЛИТЕРАЛЬНЫЕ относительные импорты: glob-импорты запрещены, каждый модуль обязан быть достижим от server.mjs — test/distribution.test.mjs).
// Порядок — по алфавиту имён SDK (в обоих местах): правки соседних пакетов не пересекаются; тест test/operations-contract.test.mjs сверяет перечень с записями реестра, у которых есть `operation`.
// Реестр (src/registry.mjs) связывает каждую декларацию с диапазонами WSDL записи того же имени (operations/bind.mjs); записи без декларации остаются без `operation`.

import { declaration as ActivateVisitorRequest } from './ActivateVisitorRequest.mjs';
import { declaration as AddBioIdentifier } from './AddBioIdentifier.mjs';
import { declaration as AddPersonIdentifier } from './AddPersonIdentifier.mjs';
import { declaration as AddPersonScheduleFix } from './AddPersonScheduleFix.mjs';
import { declaration as AddSubAccessGroup } from './AddSubAccessGroup.mjs';
import { declaration as AddToBlackList } from './AddToBlackList.mjs';
import { declaration as BlockPerson } from './BlockPerson.mjs';
import { declaration as ChangePersonIdentifier } from './ChangePersonIdentifier.mjs';
import { declaration as CheckRole } from './CheckRole.mjs';
import { declaration as CloseAllActiveVisitorRequests } from './CloseAllActiveVisitorRequests.mjs';
import { declaration as CloseEventHistorySession } from './CloseEventHistorySession.mjs';
import { declaration as CloseOrgUnitEditingSession } from './CloseOrgUnitEditingSession.mjs';
import { declaration as ClosePersonEditingSession } from './ClosePersonEditingSession.mjs';
import { declaration as CloseSession } from './CloseSession.mjs';
import { declaration as CloseVisitorRequest } from './CloseVisitorRequest.mjs';
import { declaration as ContinueSession } from './ContinueSession.mjs';
import { declaration as CreateAccessGroup } from './CreateAccessGroup.mjs';
import { declaration as CreateAccessSchedule } from './CreateAccessSchedule.mjs';
import { declaration as CreateAdvancedQRGroup } from './CreateAdvancedQRGroup.mjs';
import { declaration as CreateOrgUnit } from './CreateOrgUnit.mjs';
import { declaration as CreatePassageRole } from './CreatePassageRole.mjs';
import { declaration as CreatePerson } from './CreatePerson.mjs';
import { declaration as CreateStockIdentifier } from './CreateStockIdentifier.mjs';
import { declaration as CreateTempAccessGroup } from './CreateTempAccessGroup.mjs';
import { declaration as CreateVehicle } from './CreateVehicle.mjs';
import { declaration as CreateVehicleAccessGroup } from './CreateVehicleAccessGroup.mjs';
import { declaration as CreateVehicleTempAccessGroup } from './CreateVehicleTempAccessGroup.mjs';
import { declaration as CreateVisitor } from './CreateVisitor.mjs';
import { declaration as CreateVisitorRequest } from './CreateVisitorRequest.mjs';
import { declaration as CreateWorktimeSchedule } from './CreateWorktimeSchedule.mjs';
import { declaration as DeleteAccessGroup } from './DeleteAccessGroup.mjs';
import { declaration as DeleteAdvancedQRGroup } from './DeleteAdvancedQRGroup.mjs';
import { declaration as DeleteBioIdentifier } from './DeleteBioIdentifier.mjs';
import { declaration as DeleteHolidays } from './DeleteHolidays.mjs';
import { declaration as DeleteIdentifier } from './DeleteIdentifier.mjs';
import { declaration as DeleteIssuedVisitorRequest } from './DeleteIssuedVisitorRequest.mjs';
import { declaration as DeleteOrgUnit } from './DeleteOrgUnit.mjs';
import { declaration as DeletePassageRole } from './DeletePassageRole.mjs';
import { declaration as DeletePerson } from './DeletePerson.mjs';
import { declaration as DeletePersonBioIdentifier } from './DeletePersonBioIdentifier.mjs';
import { declaration as DeletePersonScheduleFix } from './DeletePersonScheduleFix.mjs';
import { declaration as DeleteSchedule } from './DeleteSchedule.mjs';
import { declaration as DeleteScheduleDays } from './DeleteScheduleDays.mjs';
import { declaration as DeleteStockIdentifier } from './DeleteStockIdentifier.mjs';
import { declaration as DeleteSubAccessGroup } from './DeleteSubAccessGroup.mjs';
import { declaration as EventsSubscribe } from './EventsSubscribe.mjs';
import { declaration as EventsSubscribeCheck } from './EventsSubscribeCheck.mjs';
import { declaration as EventsUnsubscribe } from './EventsUnsubscribe.mjs';
import { declaration as EventsUnsubscribeUrl } from './EventsUnsubscribeUrl.mjs';
import { declaration as FindInBlackList } from './FindInBlackList.mjs';
import { declaration as FindPeople } from './FindPeople.mjs';
import { declaration as FindPersonByIdentifier } from './FindPersonByIdentifier.mjs';
import { declaration as FindVehicle } from './FindVehicle.mjs';
import { declaration as FindVisitorRequest } from './FindVisitorRequest.mjs';
import { declaration as FindVisitors } from './FindVisitors.mjs';
import { declaration as GenerateAdvancedParsecQRCode } from './GenerateAdvancedParsecQRCode.mjs';
import { declaration as GenerateParsecQRCode } from './GenerateParsecQRCode.mjs';
import { declaration as GetAcceptedVisitorRequests } from './GetAcceptedVisitorRequests.mjs';
import { declaration as GetAccessGroups } from './GetAccessGroups.mjs';
import { declaration as GetAccessSchedules } from './GetAccessSchedules.mjs';
import { declaration as GetAdvancedQRGroups } from './GetAdvancedQRGroups.mjs';
import { declaration as GetAllBioIdentifiers } from './GetAllBioIdentifiers.mjs';
import { declaration as GetAllStockIdentifiers } from './GetAllStockIdentifiers.mjs';
import { declaration as GetAnyData } from './GetAnyData.mjs';
import { declaration as GetBlackList } from './GetBlackList.mjs';
import { declaration as GetCardCodeFromUID } from './GetCardCodeFromUID.mjs';
import { declaration as GetDomains } from './GetDomains.mjs';
import { declaration as GetEventHistoryResult } from './GetEventHistoryResult.mjs';
import { declaration as GetEventHistoryResultCount } from './GetEventHistoryResultCount.mjs';
import { declaration as GetEvents } from './GetEvents.mjs';
import { declaration as GetFreeStockIdentifier } from './GetFreeStockIdentifier.mjs';
import { declaration as GetHardwareEvents } from './GetHardwareEvents.mjs';
import { declaration as GetHardwareEventsResolved } from './GetHardwareEventsResolved.mjs';
import { declaration as GetHardwareState } from './GetHardwareState.mjs';
import { declaration as GetHolidays } from './GetHolidays.mjs';
import { declaration as GetIdentifierExtraData } from './GetIdentifierExtraData.mjs';
import { declaration as GetInheritedAccessGroups } from './GetInheritedAccessGroups.mjs';
import { declaration as GetIssuedVisitorRequests } from './GetIssuedVisitorRequests.mjs';
import { declaration as GetLicenseDongleInfo } from './GetLicenseDongleInfo.mjs';
import { declaration as GetMultipleBioIdentifiers } from './GetMultipleBioIdentifiers.mjs';
import { declaration as GetMultiplePersons } from './GetMultiplePersons.mjs';
import { declaration as GetObjectName } from './GetObjectName.mjs';
import { declaration as GetOrgUnit } from './GetOrgUnit.mjs';
import { declaration as GetOrgUnitSubItems } from './GetOrgUnitSubItems.mjs';
import { declaration as GetOrgUnitSubItemsHierarhyWithPersons } from './GetOrgUnitSubItemsHierarhyWithPersons.mjs';
import { declaration as GetOrgUnitSubItemsHierarhyWithVehicle } from './GetOrgUnitSubItemsHierarhyWithVehicle.mjs';
import { declaration as GetOrgUnitSubItemsHierarhyWithVisitors } from './GetOrgUnitSubItemsHierarhyWithVisitors.mjs';
import { declaration as GetOrgUnitsHierarhy } from './GetOrgUnitsHierarhy.mjs';
import { declaration as GetOrgUnitsHierarhyWithPersons } from './GetOrgUnitsHierarhyWithPersons.mjs';
import { declaration as GetOrgUnitsHierarhyWithVehicle } from './GetOrgUnitsHierarhyWithVehicle.mjs';
import { declaration as GetOrgUnitsHierarhyWithVisitors } from './GetOrgUnitsHierarhyWithVisitors.mjs';
import { declaration as GetPassageRoles } from './GetPassageRoles.mjs';
import { declaration as GetPerson } from './GetPerson.mjs';
import { declaration as GetPersonBioIdentifiers } from './GetPersonBioIdentifiers.mjs';
import { declaration as GetPersonExtraFieldTemplates } from './GetPersonExtraFieldTemplates.mjs';
import { declaration as GetPersonExtraFieldValue } from './GetPersonExtraFieldValue.mjs';
import { declaration as GetPersonExtraFieldValueString } from './GetPersonExtraFieldValueString.mjs';
import { declaration as GetPersonExtraFieldValues } from './GetPersonExtraFieldValues.mjs';
import { declaration as GetPersonIdentifiers } from './GetPersonIdentifiers.mjs';
import { declaration as GetPersonScheduleFixes } from './GetPersonScheduleFixes.mjs';
import { declaration as GetPersonVisitorRequests } from './GetPersonVisitorRequests.mjs';
import { declaration as GetPersonWorktimeSchedule } from './GetPersonWorktimeSchedule.mjs';
import { declaration as GetPersonsChangedAfter } from './GetPersonsChangedAfter.mjs';
import { declaration as GetPersonsDeletedAfter } from './GetPersonsDeletedAfter.mjs';
import { declaration as GetRootOrgUnit } from './GetRootOrgUnit.mjs';
import { declaration as GetRootTerritory } from './GetRootTerritory.mjs';
import { declaration as GetSchedule } from './GetSchedule.mjs';
import { declaration as GetScheduleDetails } from './GetScheduleDetails.mjs';
import { declaration as GetScheduleIntervals } from './GetScheduleIntervals.mjs';
import { declaration as GetSubAccessGroups } from './GetSubAccessGroups.mjs';
import { declaration as GetTerritoriesHierarhy } from './GetTerritoriesHierarhy.mjs';
import { declaration as GetTerritory } from './GetTerritory.mjs';
import { declaration as GetTerritorySubItems } from './GetTerritorySubItems.mjs';
import { declaration as GetTransactionClasses } from './GetTransactionClasses.mjs';
import { declaration as GetTransactionTypes } from './GetTransactionTypes.mjs';
import { declaration as GetUnique4bCardCode } from './GetUnique4bCardCode.mjs';
import { declaration as GetVehicleExtraFieldTemplates } from './GetVehicleExtraFieldTemplates.mjs';
import { declaration as GetVersion } from './GetVersion.mjs';
import { declaration as GetVisitorExtraFieldTemplates } from './GetVisitorExtraFieldTemplates.mjs';
import { declaration as GetVisitorRequest } from './GetVisitorRequest.mjs';
import { declaration as GetVisitorRequestWithAudit } from './GetVisitorRequestWithAudit.mjs';
import { declaration as GetVisitorRequests } from './GetVisitorRequests.mjs';
import { declaration as GetWorktimeSchedules } from './GetWorktimeSchedules.mjs';
import { declaration as LicenseGetComponent } from './LicenseGetComponent.mjs';
import { declaration as LicenseGetComponentInfo } from './LicenseGetComponentInfo.mjs';
import { declaration as LicenseRegisterFeatureObject } from './LicenseRegisterFeatureObject.mjs';
import { declaration as LicenseRegisterServer } from './LicenseRegisterServer.mjs';
import { declaration as OpenEventHistorySession } from './OpenEventHistorySession.mjs';
import { declaration as OpenOrgUnitEditingSession } from './OpenOrgUnitEditingSession.mjs';
import { declaration as OpenPersonEditingSession } from './OpenPersonEditingSession.mjs';
import { declaration as OpenSession } from './OpenSession.mjs';
import { declaration as OpenSessionWithInLocale } from './OpenSessionWithInLocale.mjs';
import { declaration as PersonSearch } from './PersonSearch.mjs';
import { declaration as RemoveFromBlackList } from './RemoveFromBlackList.mjs';
import { declaration as SaveBioIdentifier } from './SaveBioIdentifier.mjs';
import { declaration as SaveOrgUnit } from './SaveOrgUnit.mjs';
import { declaration as SavePassageRole } from './SavePassageRole.mjs';
import { declaration as SavePerson } from './SavePerson.mjs';
import { declaration as SavePersonScheduleFix } from './SavePersonScheduleFix.mjs';
import { declaration as SaveSchedule } from './SaveSchedule.mjs';
import { declaration as SaveVisitorRequest } from './SaveVisitorRequest.mjs';
import { declaration as SendHardwareCommand } from './SendHardwareCommand.mjs';
import { declaration as SendVerificationCommand } from './SendVerificationCommand.mjs';
import { declaration as SetHolidays } from './SetHolidays.mjs';
import { declaration as SetIdentifierExtraData } from './SetIdentifierExtraData.mjs';
import { declaration as SetIdentifierPrivileges } from './SetIdentifierPrivileges.mjs';
import { declaration as SetInheritedAccessGroups } from './SetInheritedAccessGroups.mjs';
import { declaration as SetPersonExtraFieldValue } from './SetPersonExtraFieldValue.mjs';
import { declaration as SetPersonExtraFieldValues } from './SetPersonExtraFieldValues.mjs';
import { declaration as SetPersonOrgUnit } from './SetPersonOrgUnit.mjs';
import { declaration as SetPersonPhoto } from './SetPersonPhoto.mjs';
import { declaration as SetPersonWorktimeSchedule } from './SetPersonWorktimeSchedule.mjs';
import { declaration as SetScheduleDays } from './SetScheduleDays.mjs';
import { declaration as SetScheduleFix } from './SetScheduleFix.mjs';
import { declaration as UnblockPerson } from './UnblockPerson.mjs';
import { declaration as ValidateExtraFieldValue } from './ValidateExtraFieldValue.mjs';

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
]);
