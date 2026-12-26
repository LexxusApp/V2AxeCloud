import test from 'node:test';import assert from 'node:assert/strict';
import {cancelledMonthlyInPeriod} from '../lib/monthlyCancellation';
import {financeFromServer} from '../design-systems/menu-local-20261029/remote/readModels';
test('a cancelled charge blocks only its original due month, including a receipt posted in another month',()=>{
 const row={categoria:'Mensalidade',status:'cancelado',data:'2026-11-17',data_vencimento:'2026-10-10'};
 assert.equal(cancelledMonthlyInPeriod(row,'2026-10-01','2026-10-31'),true);
 assert.equal(cancelledMonthlyInPeriod(row,'2026-11-01','2026-11-30'),false);
 assert.equal(cancelledMonthlyInPeriod({...row,status:'pendente'},'2026-10-01','2026-10-31'),false);
 assert.equal(cancelledMonthlyInPeriod({...row,categoria:'Cantina'},'2026-10-01','2026-10-31'),false);
 assert.equal(cancelledMonthlyInPeriod({...row,data_vencimento:null},'2026-11-01','2026-11-30'),true);
});
test('cancellation removes pending balances and paid cash from the shared read model without removing the original record',()=>{
 const base={id:'charge',categoria:'Mensalidade',tipo:'entrada',valor:150,data:'2026-11-17',data_vencimento:'2026-11-10',filho_id:'member',descricao:'Mensalidade',status:'pago'};
 assert.equal(financeFromServer([base],[]).cashLedger[0].cents,15000);
 const cancelled={...base,status:'cancelado'};
 const result=financeFromServer([cancelled],[]);
 assert.deepEqual(result.charges,[]);assert.deepEqual(result.cashLedger,[]);
 assert.equal(cancelled.valor,150);assert.equal(cancelled.data_vencimento,'2026-11-10');
});
