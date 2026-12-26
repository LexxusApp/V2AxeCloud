import test from 'node:test';import assert from 'node:assert/strict';
import {automationJobs} from '../scripts/vps-automation.mjs';
test('daily WhatsApp runs at noon in Brazil, with bounded monthly catch-ups instead of duplicate full dispatches',()=>{
 const jobs=(date:string)=>automationJobs('dispatch',new Date(date));
 assert.deepEqual(jobs('2026-11-16T15:00:00Z'),['birthdays','whatsapp-jobs']);
 assert.deepEqual(jobs('2026-11-16T15:30:00Z'),['birthdays','mensalidades']);
 assert.deepEqual(jobs('2026-11-16T16:00:00Z'),['birthdays','mensalidades']);
 assert.deepEqual(jobs('2026-11-16T14:30:00Z'),['birthdays']);
 assert.deepEqual(jobs('2026-11-16T23:30:00Z'),['mensalidades']);
 assert.deepEqual(jobs('2026-11-17T00:00:00Z'),[]);
 assert.deepEqual(jobs('2026-11-16T16:10:00Z'),['birthdays']);
 assert.deepEqual(automationJobs('maintenance'),['subscription-access','self-healing']);
});
