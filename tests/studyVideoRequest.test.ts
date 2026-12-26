import {test} from 'node:test';
import assert from 'node:assert/strict';
import {requestStudyVideo, StudyVideoRequestError} from '../lib/studyVideoRequest';
import {groupStudyLibrary} from '../src/lib/studyVideoNavigation';
import {buildZeladorNavEntries, flattenZeladorNavEntries} from '../src/constants/appNav';
import {STUDY_VIDEO_PILOT_TENANT as tenant} from '../lib/studyVideoPolicy';

const defaults = {getToken: async () => 'verified-token', refreshToken: async () => null};
test('a stalled auth lock releases the caller within the deadline without sending a request', async () => {
  let calls = 0;
  await assert.rejects(requestStudyVideo(tenant, 'rooms', {title: 'Estudo'}, undefined, {
    ...defaults, timeoutMs: 15, getToken: () => new Promise(() => {}), fetcher: async () => {calls++; return Response.json({});},
  }), error => error instanceof StudyVideoRequestError && error.status === 408);
  assert.equal(calls, 0);
});
test('timeout aborts a stalled transport and never repeats a room creation', async () => {
  let calls = 0, aborted = false;
  await assert.rejects(requestStudyVideo(tenant, 'rooms', {title: 'Estudo'}, undefined, {
    ...defaults, timeoutMs: 15, fetcher: async (_url, init) => {calls++; init.signal.addEventListener('abort', () => {aborted = true;}); return new Promise(() => {});},
  }), error => error instanceof StudyVideoRequestError && error.status === 408);
  assert.equal(calls, 1); assert.equal(aborted, true);
});
test('expired authentication refreshes once and uses the refreshed bearer', async () => {
  const tokens: string[] = []; let refreshes = 0;
  const result = await requestStudyVideo<{room: string}>(tenant, 'rooms', {title: 'Estudo'}, undefined, {
    ...defaults, refreshToken: async () => {refreshes++; return 'renewed-token';}, fetcher: async (_url, init) => {
      tokens.push(new Headers(init.headers).get('Authorization')!);
      assert.equal(JSON.parse(String(init.body)).tenantId, tenant);
      return tokens.length === 1 ? Response.json({error: 'expired'}, {status: 401}) : Response.json({room: 'created'});
    },
  });
  assert.equal(result.room, 'created'); assert.equal(refreshes, 1); assert.deepEqual(tokens, ['Bearer verified-token', 'Bearer renewed-token']);
});
test('a stalled token renewal also times out and never sends a second mutation', async () => {
  let calls = 0;
  await assert.rejects(requestStudyVideo(tenant, 'rooms', {title: 'Estudo'}, undefined, {
    ...defaults, timeoutMs: 15, refreshToken: () => new Promise(() => {}), fetcher: async () => {calls++; return Response.json({}, {status: 401});},
  }), error => error instanceof StudyVideoRequestError && error.status === 408);
  assert.equal(calls, 1);
});
test('leaving the page cancels an operation before delayed authentication can send it', async () => {
  const controller = new AbortController(); let calls = 0, resolveToken: (value: string) => void;
  const promise = requestStudyVideo(tenant, 'rooms', {title: 'Estudo'}, controller.signal, {
    ...defaults, getToken: () => new Promise(resolve => {resolveToken = resolve;}), fetcher: async () => {calls++; return Response.json({});},
  });
  controller.abort(); await assert.rejects(promise, {name: 'AbortError'}); resolveToken!('late-token');
  await new Promise(resolve => setTimeout(resolve, 0)); assert.equal(calls, 0);
});
test('an HTML gateway failure returns a useful error instead of a JSON parsing error', async () => {
  await assert.rejects(requestStudyVideo(tenant, 'access', undefined, undefined, {
    ...defaults, fetcher: async () => new Response('<html>Bad Gateway</html>', {status: 502}),
  }), error => error instanceof StudyVideoRequestError && error.status === 502 && error.message.includes('servidor'));
});
test('library groups both study destinations only in the pilot and preserves existing hashes', () => {
  const entries = buildZeladorNavEntries();
  const grouped = groupStudyLibrary(entries, tenant, false);
  const library = grouped.find(entry => entry.type === 'library');
  assert.ok(library && library.type === 'library');
  assert.deepEqual(library.items.map(item => item.id), ['library', 'study-video']);
  assert.equal(grouped.length, entries.length);
  assert.ok(flattenZeladorNavEntries(grouped).some(item => item.id === 'study-video'));
  assert.equal(groupStudyLibrary(entries, 'other-house', false), entries);
  assert.equal(groupStudyLibrary(entries, tenant, true), entries);
});
