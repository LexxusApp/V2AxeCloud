import {spawnSync} from 'node:child_process';
const suites = [
  'financialTransactions','financialOverview','transactionReadRoute','financeiroInvariants',
  'manualFinance','manualFinanceRoutes','monthlyCancellation','mensalidadeSyncBatch','mensalidadeRefresh',
  'pilotMonthlyReview','pilotReceiptFlow','receiptWhatsApp','pixPayload','pixConfigValidation',
  'pilotCantinaSettlement','cantinaRoutes','pilotAutomaticCantina','efiPilotOwnerConfig','efiMonthlyIntegrity',
  'delegatedAccess','tenantDispatchPolicy',
];
const result = spawnSync(process.execPath,['--import','tsx','--test','--test-concurrency=2',...suites.map(name=>`tests/${name}.test.ts`)],{stdio:'inherit'});
if(result.error) console.error(result.error.message);
process.exitCode = result.status ?? 1;
