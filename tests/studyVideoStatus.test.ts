import {test} from 'node:test';
import assert from 'node:assert/strict';
import {watchStudySession, type StudySessionStatus} from '../lib/studyVideoStatus';
import {STUDY_VIDEO_PILOT_TENANT as tenantId} from '../lib/studyVideoPolicy';

const tick = () => new Promise<void>(resolve => setImmediate(resolve));
function surfaces(visibilityState = 'visible') {
  const page = Object.assign(new EventTarget(), {visibilityState}), events = new EventTarget();
  return {page: page as any, events: events as any};
}
test('the shortcut status is private to the pilot and never queries other houses', async () => {
  const environment = surfaces(); let calls = 0;
  const stop = watchStudySession({...environment, tenantId: 'another-house', load: async () => {calls++; return {enabled: true, room: null};}, onChange: () => assert.fail('Non-pilot status leaked')});
  environment.events.dispatchEvent(new Event('focus')); await tick(); stop(); assert.equal(calls, 0);
});
test('the status changes with room opening and closing, including online and focus refreshes', async () => {
  const environment = surfaces(), states: (boolean | null)[] = [];
  let status: StudySessionStatus = {enabled: true, room: null};
  const stop = watchStudySession({...environment, tenantId, load: async () => status, onChange: value => states.push(value)});
  try {
    await tick(); status = {enabled: true, room: {id: 'room'}}; environment.events.dispatchEvent(new Event('focus')); await tick();
    status = {enabled: true, room: null}; environment.events.dispatchEvent(new Event('online')); await tick();
    assert.deepEqual(states, [false, true, false]);
  } finally {stop();}
});
test('background tabs pause polling and check immediately when visible again', async () => {
  const environment = surfaces('hidden'); let calls = 0;
  const stop = watchStudySession({...environment, tenantId, intervalMs: 10, load: async () => {calls++; return {enabled: true, room: null};}, onChange: () => {}});
  try {
    await tick(); assert.equal(calls, 0);
    environment.page.visibilityState = 'visible'; environment.page.dispatchEvent(new Event('visibilitychange')); await tick(); assert.equal(calls, 1);
    environment.page.visibilityState = 'hidden'; environment.page.dispatchEvent(new Event('visibilitychange'));
    await new Promise(resolve => setTimeout(resolve, 25)); assert.equal(calls, 1);
    environment.page.visibilityState = 'visible'; environment.page.dispatchEvent(new Event('visibilitychange')); await tick(); assert.equal(calls, 2);
  } finally {stop();}
});
test('slow responses never overlap and a stopped monitor ignores late results', async () => {
  const environment = surfaces(), states: (boolean | null)[] = [];
  let calls = 0, signal: AbortSignal, finish: (result: StudySessionStatus) => void;
  const stop = watchStudySession({...environment, tenantId, load: incoming => {calls++; signal = incoming; return new Promise(resolve => {finish = resolve;});}, onChange: value => states.push(value)});
  environment.events.dispatchEvent(new Event('focus')); environment.events.dispatchEvent(new Event('online')); await tick(); assert.equal(calls, 1);
  stop(); assert.equal(signal!.aborted, true); finish!({enabled: true, room: {id: 'late'}}); await tick();
  environment.events.dispatchEvent(new Event('focus')); await tick(); assert.equal(calls, 1); assert.deepEqual(states, []);
});
test('a failed check clears the live indication and a successful retry restores it', async () => {
  const environment = surfaces(), states: (boolean | null)[] = []; let fail = false;
  const stop = watchStudySession({...environment, tenantId, load: async () => {if (fail) throw Error('offline'); return {enabled: true, room: {id: 'room'}};}, onChange: value => states.push(value)});
  try {
    await tick(); fail = true; environment.events.dispatchEvent(new Event('focus')); await tick();
    fail = false; environment.events.dispatchEvent(new Event('online')); await tick(); assert.deepEqual(states, [true, null, true]);
  } finally {stop();}
});
test('a visible page notices a newly opened room on the next scheduled check', async () => {
  const environment = surfaces(); let calls = 0, stop: () => void = () => {};
  const deadline = setTimeout(() => {stop();}, 1000);
  try {
    await new Promise<void>((resolve, reject) => {
      stop = watchStudySession({...environment, tenantId, intervalMs: 10, load: async () => ({enabled: true, room: ++calls > 1 ? {id: 'new'} : null}), onChange: open => {if (open) {stop(); resolve();}}});
      setTimeout(() => {if (calls < 2) reject(Error('No periodic refresh'));}, 300).unref();
    });
    assert.equal(calls, 2);
  } finally {clearTimeout(deadline); stop();}
});
