// Исторический состав деклараций и редакция после добавления операций подписок, до следующих добавлений.
import type { Registry, Revision } from '../../contracts/kernel.d.mts';
import { REGISTRY } from '../../src/registry.ts';
import { REVISION_BEFORE_SUBSCRIPTIONS } from './revision-before-subscriptions.ts';

const NAMES = [
  'ActivateVisitorRequest', 'AddBioIdentifier', 'AddPersonIdentifier', 'AddSubAccessGroup', 'AddToBlackList',
  'BlockPerson', 'ChangePersonIdentifier', 'CheckRole', 'CloseAllActiveVisitorRequests', 'CloseEventHistorySession',
  'CloseOrgUnitEditingSession', 'ClosePersonEditingSession', 'CloseSession', 'CloseVisitorRequest', 'ContinueSession',
  'CreateAccessGroup', 'CreateAccessSchedule', 'CreateAdvancedQRGroup', 'CreatePassageRole', 'CreateStockIdentifier',
  'CreateTempAccessGroup', 'CreateVehicleAccessGroup', 'CreateVehicleTempAccessGroup', 'DeleteAccessGroup', 'DeleteAdvancedQRGroup',
  'DeleteBioIdentifier', 'DeleteHolidays', 'DeleteIdentifier', 'DeleteOrgUnit', 'DeletePassageRole', 'DeletePerson',
  'DeletePersonBioIdentifier', 'DeleteSchedule', 'DeleteScheduleDays', 'DeleteStockIdentifier', 'DeleteSubAccessGroup',
  'EventsSubscribe', 'EventsSubscribeCheck', 'EventsUnsubscribe', 'EventsUnsubscribeUrl',
  'GenerateAdvancedParsecQRCode', 'GenerateParsecQRCode', 'GetAllBioIdentifiers', 'GetAllStockIdentifiers',
  'GetAnyData', 'GetCardCodeFromUID', 'GetDomains', 'GetEventHistoryResult', 'GetEventHistoryResultCount', 'GetEvents',
  'GetFreeStockIdentifier', 'GetHardwareEvents', 'GetHardwareEventsResolved', 'GetHardwareState', 'GetIdentifierExtraData',
  'GetLicenseDongleInfo', 'GetMultipleBioIdentifiers', 'GetObjectName', 'GetPersonBioIdentifiers', 'GetPersonExtraFieldValueString',
  'GetPersonIdentifiers', 'GetSubAccessGroups', 'GetTerritoriesHierarhy', 'GetTerritorySubItems', 'GetUnique4bCardCode', 'GetVersion',
  'LicenseGetComponent', 'LicenseGetComponentInfo', 'OpenEventHistorySession', 'OpenOrgUnitEditingSession', 'OpenPersonEditingSession',
  'OpenSession', 'OpenSessionWithInLocale', 'RemoveFromBlackList', 'SaveBioIdentifier', 'SaveOrgUnit', 'SavePassageRole',
  'SavePerson', 'SaveSchedule', 'SaveVisitorRequest', 'SendHardwareCommand', 'SendVerificationCommand', 'SetHolidays',
  'SetIdentifierExtraData', 'SetIdentifierPrivileges', 'SetInheritedAccessGroups', 'SetPersonExtraFieldValue',
  'SetPersonExtraFieldValues', 'SetPersonOrgUnit', 'SetPersonPhoto', 'SetPersonWorktimeSchedule', 'SetScheduleDays', 'SetScheduleFix', 'UnblockPerson',
];

export function registryAfterSubscriptions(extra: readonly string[] = []): Registry {
  const keep = new Set([...NAMES, ...extra]);
  return REGISTRY.map(({ operation, ...entry }) => keep.has(entry.name) && operation !== undefined ? { ...entry, operation } : entry);
}

export const REVISION_AFTER_SUBSCRIPTIONS = Object.freeze({
  ...REVISION_BEFORE_SUBSCRIPTIONS,
  sha256: 'd654fee109650dd45046cf8ee3050aa08b0a09a843d6161d86ccc1876b7909b8',
  rowFor(name: string) {
    const row = REVISION_BEFORE_SUBSCRIPTIONS.rowFor(name);
    return name === 'EventsSubscribe' ? Object.freeze({ ...row!, risk: 'security' as const }) : row;   // `!`: у EventsSubscribe строка есть (редакция до подписок содержит операцию)
  },
} satisfies Revision);
