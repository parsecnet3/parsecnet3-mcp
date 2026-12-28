// Операции ядра, объявленные в src/operations/index.ts (в этой сборке — у всех 156).
// Экспорты: REGISTRY, l0Accepted.
// Потребляет: operations/index.ts (декларации операций v2) и operations/bind.ts (привязка к ядру). Типы — contracts/kernel.d.mts (RegistryEntry, WsdlSpec).
// Запись = имя WSDL + символические ссылки на объявления закреплённого WSDL (SHA-256 35ed7f9c…d71a): портТип и обе привязки, элементы запроса и ответа,
// именованные типы — по именам, не по расположению в файле; соответствие тексту WSDL проверяет второй контур при явном запуске.
// + `operation` у тех, чья декларация есть в operations/index.ts (Operation собирается здесь: декларация + ссылки WSDL ЭТОЙ записи; имя без записи — TypeError при импорте).
// Реестр отвечает за ВАРИАНТЫ ИСПОЛНЕНИЯ, а не за селекторы: область, риск и вид данных
// остаются в базовой таблице меток v2/inventory.ts и в отдельной закреплённой REVISION (kernel/revision.ts).
// Реестр НЕ выбирает операции: выбор вычисляет kernel/config-policy.ts. Порядок записей — алфавитный.
// `types` — имена объявлений именованных типов запроса и ответа: транзитивно типы элементов и базы (extension), включая guid; порядок
// объявления в WSDL, без дублей. Производные типы, не названные в запросе/ответе, сюда не входят (их даёт библиотека типов, WSDL_TYPES).
// `[]` значит «именованных деклараций нет». Имя элемента запроса равно имени операции, элемента ответа — `<имя>Response`.

import type { L0Entry, OperationDeclaration, Registry, RegistryEntry, WsdlSpec } from '../contracts/kernel.d.mts';
import { DECLARATIONS } from './operations/index.ts';
import { bindOperation } from './operations/bind.ts';

/** Строка таблицы реестра: имя операции и именованные типы запроса и ответа. */
type Row = readonly [name: string, types: readonly string[]];


const ACTION_PREFIX = 'http://parsec.ru/Parsec3IntergationService/';
const PORT_TYPE = 'IntegrationServiceSoap';
const BINDING_SOAP11 = 'IntegrationServiceSoap';
const BINDING_SOAP12 = 'IntegrationServiceSoap12';

// [имя операции, именованные типы запроса и ответа (транзитивно, включая базы и элементы; порядок объявления в WSDL, без дублей)]
const ROWS: readonly Row[] = [
  ['ActivateVisitorRequest',['BaseResult','guid']],
  ['AddBioIdentifier',['BaseObject','GuidResult','BaseResult','BioIdentifier','guid']],
  ['AddPersonIdentifier',['BaseObject','BaseIdentifier','BaseResult','guid']],
  ['AddPersonScheduleFix',['BaseObject','GuidResult','BaseResult','PersonScheduleFix','guid']],
  ['AddSubAccessGroup',['GuidResult','BaseResult','ArrayOfGuid','guid']],
  ['AddToBlackList',['BaseResult','guid']],
  ['BlockPerson',['BaseResult','guid']],
  ['ChangePersonIdentifier',['BaseObject','BaseIdentifier','BaseResult','guid']],
  ['CheckRole',['BaseResult','guid']],
  ['CloseAllActiveVisitorRequests',['BaseResult','guid']],
  ['CloseEventHistorySession',['guid']],
  ['CloseOrgUnitEditingSession',['guid']],
  ['ClosePersonEditingSession',['guid']],
  ['CloseSession',['guid']],
  ['CloseVisitorRequest',['BaseResult','guid']],
  ['ContinueSession',['guid']],
  ['CreateAccessGroup',['GuidResult','BaseResult','ArrayOfGuid','guid']],
  ['CreateAccessSchedule',['BaseObject','ScheduleDay','ArrayOfTimeInterval','TimeInterval','Schedule','AccessSchedule','GuidResult','BaseResult','ArrayOfScheduleDay','guid']],
  ['CreateAdvancedQRGroup',['BaseResult','ArrayOfGuid','guid']],
  ['CreateOrgUnit',['BaseObject','BaseOrgUnit','OrgUnit','GuidResult','BaseResult','guid']],
  ['CreatePassageRole',['PassageRole','BaseObject','GuidResult','BaseResult','guid']],
  ['CreatePerson',['BaseObject','BasePerson','Person','GuidResult','BaseResult','guid']],
  ['CreateStockIdentifier',['BaseResult','guid']],
  ['CreateTempAccessGroup',['GuidResult','BaseResult','ArrayOfGuid','guid']],
  ['CreateVehicle',['BaseObject','BasePerson','Person','GuidResult','BaseResult','guid']],
  ['CreateVehicleAccessGroup',['GuidResult','BaseResult','ArrayOfGuid','guid']],
  ['CreateVehicleTempAccessGroup',['GuidResult','BaseResult','ArrayOfGuid','guid']],
  ['CreateVisitor',['BaseObject','BasePerson','Person','GuidResult','BaseResult','guid']],
  ['CreateVisitorRequest',['VisitorRequest','guid']],
  ['CreateWorktimeSchedule',['BaseObject','ScheduleDay','ArrayOfTimeInterval','TimeInterval','Schedule','AccessSchedule','WorktimeSchedule','GuidResult','BaseResult','ArrayOfScheduleDay','guid']],
  ['DeleteAccessGroup',['BaseResult','guid']],
  ['DeleteAdvancedQRGroup',['BaseResult','guid']],
  ['DeleteBioIdentifier',['BaseResult','guid']],
  ['DeleteHolidays',['BaseObject','BaseResult','ArrayOfHoliday','Holiday','guid']],
  ['DeleteIdentifier',['BaseResult','guid']],
  ['DeleteIssuedVisitorRequest',['BaseResult','guid']],
  ['DeleteOrgUnit',['BaseResult','guid']],
  ['DeletePassageRole',['BaseResult','guid']],
  ['DeletePerson',['BaseResult','guid']],
  ['DeletePersonBioIdentifier',['BaseResult','guid']],
  ['DeletePersonScheduleFix',['BaseResult','guid']],
  ['DeleteSchedule',['BaseResult','guid']],
  ['DeleteScheduleDays',['BaseResult','ArrayOfDateTime','guid']],
  ['DeleteStockIdentifier',['BaseResult','guid']],
  ['DeleteSubAccessGroup',['BaseResult','guid']],
  ['EventsSubscribe',['GuidResult','BaseResult','EventFilter','ArrayOfUnsignedInt','guid']],
  ['EventsSubscribeCheck',['BaseResult','guid']],
  ['EventsUnsubscribe',['BaseResult','guid']],
  ['EventsUnsubscribeUrl',['BaseResult','guid']],
  ['FindInBlackList',['BaseObject','BasePerson','Person','ArrayOfPerson','guid']],
  ['FindPeople',['BaseObject','BasePerson','Person','ArrayOfPerson','guid']],
  ['FindPersonByIdentifier',['BaseObject','BasePerson','Person','guid']],
  ['FindVehicle',['BaseObject','BasePerson','Person','ArrayOfPerson','guid']],
  ['FindVisitorRequest',['VisitorRequest','guid']],
  ['FindVisitors',['BaseObject','BasePerson','Person','ArrayOfPerson','guid']],
  ['GenerateAdvancedParsecQRCode',['BaseObject','BaseResult','StringResult','QRAdvancedData','ArrayOfShort','guid']],
  ['GenerateParsecQRCode',['BaseResult','StringResult','guid']],
  ['GetAcceptedVisitorRequests',['VisitorRequest','ArrayOfVisitorRequest','guid']],
  ['GetAccessGroups',['BaseObject','ArrayOfAccessGroup','AccessGroup','guid']],
  ['GetAccessSchedules',['BaseObject','Schedule','ArrayOfSchedule','guid']],
  ['GetAdvancedQRGroups',['BaseObject','ArrayOfQRAdvancedGroup','QRAdvancedGroup','guid']],
  ['GetAllBioIdentifiers',['BaseObject','ArrayOfBioIdentifier','BioIdentifier','guid']],
  ['GetAllStockIdentifiers',['BaseObject','BaseIdentifier','Identifier','IdentifierTemp','StockIdentifier','ArrayOfStockIdentifier','guid']],
  ['GetAnyData',['ArrayOfString','guid']],
  ['GetBlackList',['BaseObject','BasePerson','Person','ArrayOfPerson','guid']],
  ['GetCardCodeFromUID',['BaseResult','StringResult','guid']],
  ['GetDomains',['BaseObject','ArrayOfDomain','Domain']],
  ['GetEventHistoryResult',['BaseObject','ArrayOfGuid','ArrayOfAnyType','ArrayOfEventObject','EventObject','guid']],
  ['GetEventHistoryResultCount',['guid']],
  ['GetEvents',['BaseObject','Event','BaseResult','ArrayOfGuid','EventsHistory','ArrayOfEvent','ArrayOfString','EventsHistoryResult','guid']],
  ['GetFreeStockIdentifier',['BaseResult','StringResult','guid']],
  ['GetHardwareEvents',['ArrayOfString','guid']],
  ['GetHardwareEventsResolved',['ArrayOfString','guid']],
  ['GetHardwareState',['BaseObject','ArrayOfGuid','ArrayOfHardwareState','HardwareState','guid']],
  ['GetHolidays',['BaseObject','ArrayOfHoliday','Holiday','guid']],
  ['GetIdentifierExtraData',['BaseObject','IdentifierExData','ArrayOfGuid','guid']],
  ['GetInheritedAccessGroups',['ArrayOfGuid','guid']],
  ['GetIssuedVisitorRequests',['VisitorRequest','ArrayOfVisitorRequest','guid']],
  ['GetLicenseDongleInfo',['guid']],
  ['GetMultipleBioIdentifiers',['BaseObject','ArrayOfGuid','ArrayOfBioIdentifier','BioIdentifier','guid']],
  ['GetMultiplePersons',['BaseObject','BasePerson','Person','ArrayOfGuid','ArrayOfPersonWithPhoto','PersonWithPhoto','guid']],
  ['GetObjectName',['BaseResult','StringResult','guid']],
  ['GetOrgUnit',['BaseObject','BaseOrgUnit','OrgUnit','guid']],
  ['GetOrgUnitSubItems',['BaseObject','ArrayOfBaseObject','guid']],
  ['GetOrgUnitSubItemsHierarhyWithPersons',['BaseObject','ArrayOfBaseObject','guid']],
  ['GetOrgUnitSubItemsHierarhyWithVehicle',['BaseObject','ArrayOfBaseObject','guid']],
  ['GetOrgUnitSubItemsHierarhyWithVisitors',['BaseObject','ArrayOfBaseObject','guid']],
  ['GetOrgUnitsHierarhy',['BaseObject','BaseOrgUnit','OrgUnit','ArrayOfOrgUnit','guid']],
  ['GetOrgUnitsHierarhyWithPersons',['BaseObject','ArrayOfBaseObject','guid']],
  ['GetOrgUnitsHierarhyWithVehicle',['BaseObject','ArrayOfBaseObject','guid']],
  ['GetOrgUnitsHierarhyWithVisitors',['BaseObject','ArrayOfBaseObject','guid']],
  ['GetPassageRoles',['PassageRole','BaseObject','ArrayOfPassageRole','guid']],
  ['GetPerson',['BaseObject','BasePerson','Person','PersonWithPhoto','guid']],
  ['GetPersonBioIdentifiers',['BaseObject','ArrayOfBioIdentifier','BioIdentifier','guid']],
  ['GetPersonExtraFieldTemplates',['PersonExtraFieldTemplate','XmlTypeCode','ArrayOfPersonExtraFieldTemplate','guid']],
  ['GetPersonExtraFieldValue',['BaseResult','ObjectResult','guid']],
  ['GetPersonExtraFieldValueString',['BaseResult','StringResult','guid']],
  ['GetPersonExtraFieldValues',['BaseObject','ArrayOfExtraFieldValue','ExtraFieldValue','guid']],
  ['GetPersonIdentifiers',['BaseObject','BaseIdentifier','Identifier','ArrayOfIdentifier','guid']],
  ['GetPersonScheduleFixes',['BaseObject','ArrayOfPersonScheduleFix','PersonScheduleFix','guid']],
  ['GetPersonVisitorRequests',['VisitorRequest','ArrayOfVisitorRequest','guid']],
  ['GetPersonWorktimeSchedule',['GuidResult','BaseResult','guid']],
  ['GetPersonsChangedAfter',['BaseObject','BasePerson','Person','ArrayOfPerson','guid']],
  ['GetPersonsDeletedAfter',['ArrayOfGuid','guid']],
  ['GetRootOrgUnit',['BaseObject','BaseOrgUnit','OrgUnit','guid']],
  ['GetRootTerritory',['BaseTerritory','Territory','guid']],
  ['GetSchedule',['BaseObject','Schedule','guid']],
  ['GetScheduleDetails',['BaseObject','ScheduleDay','ArrayOfTimeInterval','TimeInterval','ArrayOfScheduleDay','guid']],
  ['GetScheduleIntervals',['BaseObject','ArrayOfTimeInterval','TimeInterval','guid']],
  ['GetSubAccessGroups',['BaseObject','ArrayOfGuid','ArrayOfSubAccessGroup','SubAccessGroup','guid']],
  ['GetTerritoriesHierarhy',['BaseTerritory','Territory','ArrayOfTerritory','guid']],
  ['GetTerritory',['BaseTerritory','Territory','guid']],
  ['GetTerritorySubItems',['BaseTerritory','ArrayOfBaseTerritory','guid']],
  ['GetTransactionClasses',['BaseObject','ArrayOfTransactionClass','TransactionClass','guid']],
  ['GetTransactionTypes',['BaseObject','ArrayOfTransactionType','TransactionType','guid']],
  ['GetUnique4bCardCode',['BaseResult','StringResult','guid']],
  ['GetVehicleExtraFieldTemplates',['PersonExtraFieldTemplate','XmlTypeCode','ArrayOfPersonExtraFieldTemplate','guid']],
  ['GetVersion',[]],
  ['GetVisitorExtraFieldTemplates',['PersonExtraFieldTemplate','XmlTypeCode','ArrayOfPersonExtraFieldTemplate','guid']],
  ['GetVisitorRequest',['VisitorRequest','guid']],
  ['GetVisitorRequestWithAudit',['VisitorRequest','VisitorRequestWithAudit','guid']],
  ['GetVisitorRequests',['VisitorRequest','ArrayOfVisitorRequest','guid']],
  ['GetWorktimeSchedules',['BaseObject','Schedule','ArrayOfSchedule','guid']],
  ['LicenseGetComponent',['BaseResult','StringResult','guid']],
  ['LicenseGetComponentInfo',['BaseResult','StringResult','guid']],
  ['LicenseRegisterFeatureObject',['BaseResult','guid']],
  ['LicenseRegisterServer',['BaseResult','guid']],
  ['OpenEventHistorySession',['GuidResult','BaseResult','ArrayOfGuid','ArrayOfUnsignedInt','EventHistoryQueryParams','guid']],
  ['OpenOrgUnitEditingSession',['GuidResult','BaseResult','guid']],
  ['OpenPersonEditingSession',['GuidResult','BaseResult','guid']],
  ['OpenSession',['BaseResult','Session','SessionResult','guid']],
  ['OpenSessionWithInLocale',['BaseResult','Session','SessionResult','guid']],
  ['PersonSearch',['BaseObject','BasePerson','Person','ArrayOfPerson','guid']],
  ['RemoveFromBlackList',['BaseResult','guid']],
  ['SaveBioIdentifier',['BaseObject','BaseResult','BioIdentifier','guid']],
  ['SaveOrgUnit',['BaseObject','BaseOrgUnit','BaseResult','guid']],
  ['SavePassageRole',['PassageRole','BaseObject','BaseResult','guid']],
  ['SavePerson',['BaseObject','BasePerson','BaseResult','guid']],
  ['SavePersonScheduleFix',['BaseObject','BaseResult','PersonScheduleFix','guid']],
  ['SaveSchedule',['BaseObject','Schedule','BaseResult','guid']],
  ['SaveVisitorRequest',['BaseResult','VisitorRequest','guid']],
  ['SendHardwareCommand',['BaseResult','guid']],
  ['SendVerificationCommand',['BaseResult','guid']],
  ['SetHolidays',['BaseObject','BaseResult','ArrayOfHoliday','Holiday','guid']],
  ['SetIdentifierExtraData',['BaseObject','BaseResult','IdentifierExData','ArrayOfGuid','guid']],
  ['SetIdentifierPrivileges',['BaseResult','guid']],
  ['SetInheritedAccessGroups',['BaseResult','ArrayOfGuid','guid']],
  ['SetPersonExtraFieldValue',['BaseResult','guid']],
  ['SetPersonExtraFieldValues',['BaseObject','BaseResult','ArrayOfExtraFieldValue','ExtraFieldValue','guid']],
  ['SetPersonOrgUnit',['BaseResult','guid']],
  ['SetPersonPhoto',['BaseResult','guid']],
  ['SetPersonWorktimeSchedule',['BaseResult','guid']],
  ['SetScheduleDays',['BaseObject','ScheduleDay','ArrayOfTimeInterval','TimeInterval','BaseResult','ArrayOfScheduleDay','guid']],
  ['SetScheduleFix',['BaseObject','ScheduleDay','ArrayOfTimeInterval','TimeInterval','ScheduleFix','BaseResult','ArrayOfScheduleFix','guid']],
  ['UnblockPerson',['BaseResult','guid']],
  ['ValidateExtraFieldValue',['BaseObject','BaseResult','ExtraFieldValue','guid']],
];

const DECLARED = new Map<string, (typeof DECLARATIONS)[number]>(DECLARATIONS.map((declaration): [string, (typeof DECLARATIONS)[number]] => [declaration.name, declaration]));
if (DECLARED.size !== DECLARATIONS.length || [...DECLARED.keys()].some((declared) => !ROWS.some(([name]) => name === declared))) throw new TypeError('registry: декларация операции с повторным именем или без записи реестра');

function entry([name, types]: Row): RegistryEntry {
  const action = ACTION_PREFIX + name;
  const wsdl: WsdlSpec = Object.freeze({
    portType: PORT_TYPE, operation: name, request: name, response: `${name}Response`, types: Object.freeze([...types]),
    soap11: BINDING_SOAP11, soap12: BINDING_SOAP12, actions: Object.freeze({ '1.1': action, '1.2': action }),
  });
  return Object.freeze({
    name,
    wsdl,
    // transitional: operations (until the operation modules are typed, the slices O1-O3, the declarations of the index have the callbacks of the untyped modules; typed modules are held by `satisfies Declaration`)
    ...(DECLARED.has(name) ? { operation: bindOperation(DECLARED.get(name)! as OperationDeclaration, wsdl) } : {}),
  });
}

export const REGISTRY: Registry = Object.freeze(ROWS.map(entry));

// Источник допуска набора операторских сеансов (OpenSession, OpenSessionWithInLocale, ContinueSession, CloseSession): атомарное наличие `operation` у ВСЕХ принятых четырёх вариантов. Инвариант реестра,
// а не вывод из argv; пока false — S2-пакеты блокируются с причиной blocked_dependency. В этой сборке все четыре сеанса объявлены в operations/index.ts, результат true, S2 не блокируются.
const L0_NAMES = Object.freeze(['OpenSession', 'OpenSessionWithInLocale', 'ContinueSession', 'CloseSession']);
export function l0Accepted(entries: readonly L0Entry[] = REGISTRY): boolean {
  return L0_NAMES.every((name) => entries.some((entry) => entry.name === name && entry.operation !== undefined));
}
