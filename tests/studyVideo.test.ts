import {test} from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import {once} from 'node:events';
import {TokenVerifier, TrackSource} from 'livekit-server-sdk';
import {registerStudyVideoRoutes, validVideoConfig, roomBelongsToPilot} from '../api/lib/studyVideoRoutes.js';
import {resolveStudyVideoAccess} from '../api/lib/studyVideoAccess.js';
import {STUDY_VIDEO_PILOT_TENANT as tenant} from '../lib/studyVideoPolicy.js';

const config = {enabled: true, url: 'wss://video.example.org', internalUrl: 'http://127.0.0.1:7880', apiKey: 'test-key', apiSecret: 'a'.repeat(48)};
const host = {tenantId: tenant, userId: tenant, name: 'Zelador', canHost: true};
const member = {...host, userId: 'member-id', name: 'Membro', canHost: false};
async function fixture(run: (request: (path: string, body?: any, user?: string) => Promise<{status: number; data: any}>, state: any) => Promise<void>, overrides: any = {}) {
  const state = {rooms: [] as any[], created: [] as any[], muted: [] as any[]};
  const svc = {listRooms: async () => state.rooms,
    createRoom: async (room: any) => {state.created.push(room); const created = {...room, numParticipants: 0}; state.rooms.push(created); return created;},
    deleteRoom: async (id: string) => {state.rooms = state.rooms.filter(room => room.name !== id);},
    getParticipant: async (_room: string, id: string) => ({identity: id, tracks: [{source: TrackSource.MICROPHONE, muted: false, sid: 'audio'}, {source: TrackSource.CAMERA, muted: false, sid: 'video'}]}),
    mutePublishedTrack: async (...args: any[]) => state.muted.push(args)};
  const app = express(); app.use(express.json());
  registerStudyVideoRoutes(app, {supabaseAdmin: {} as any, config: () => config,
    authenticate: async req => req.headers.authorization ? {user: {id: req.headers.authorization} as any} : {error: 'Não autorizado', status: 401},
    authorize: async (user, requested) => requested !== tenant || user.id === 'stranger' ? null : user.id === 'host' ? host : member,
    service: () => svc as any, ...overrides});
  const server = app.listen(0, '127.0.0.1'); await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + (server.address() as any).port;
  try {await run(async (path, body, user = 'host') => {
    const response = await fetch(origin + '/api/study-video/' + path + (body ? '' : '?tenantId=' + tenant), {method: body ? 'POST' : 'GET',
      headers: {'Content-Type': 'application/json', ...(user ? {Authorization: user} : {})}, ...(body ? {body: JSON.stringify({tenantId: tenant, ...body})} : {})});
    return {status: response.status, data: await response.json()};
  }, state);} finally {server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve()));}
}

test('requires real authentication and rejects users outside the pilot', async () => fixture(async request => {
  assert.equal((await request('access', undefined, '')).status, 401);
  assert.equal((await request('access', undefined, 'stranger')).status, 403);
  assert.equal((await request('rooms', {title: 'Teste', tenantId: 'other-house'})).status, 403);
}));
test('members cannot create, end or mute even when the body claims host privileges', async () => fixture(async request => {
  for (const path of ['rooms', 'end', 'mute']) assert.equal((await request(path, {title: 'Teste', canHost: true, role: 'admin'}, 'member')).status, 403);
  assert.equal((await request('access', undefined, 'member')).data.canHost, false);
}));
test('creates a bounded room and serializes simultaneous creation requests', async () => fixture(async (request, state) => {
  const results = await Promise.all([request('rooms', {title: 'Estudo da casa'}), request('rooms', {title: 'Outro estudo'})]);
  assert.deepEqual(results.map(result => result.status).sort(), [201, 409]);
  assert.equal(state.created.length, 1); assert.equal(state.created[0].maxParticipants, 50);
  assert.match(state.created[0].name, new RegExp('^axe-study-' + tenant + '-'));
}));
test('validates the title and fails closed when the video configuration is disabled', async () => {
  await fixture(async request => {assert.equal((await request('rooms', {title: ' '})).status, 400); assert.equal((await request('rooms', {title: 'a'.repeat(101)})).status, 400);});
  await fixture(async request => {assert.equal((await request('access')).status, 503);}, {config: () => ({...config, enabled: false})});
  assert.equal(validVideoConfig({...config, url: 'ws://insecure.example.org'}), false);
  assert.equal(validVideoConfig({...config, apiSecret: ''}), false);
});
test('issues short-lived participant-only tokens bound to the authenticated identity and exact room', async () => fixture(async request => {
  const created = await request('rooms', {title: 'Estudo'});
  const joined = await request('join', {roomId: created.data.room.id, identity: 'host', name: 'Admin', roomAdmin: true}, 'member');
  assert.equal(joined.status, 200);
  const claims = await new TokenVerifier(config.apiKey, config.apiSecret).verify(joined.data.token);
  assert.equal(claims.sub, member.userId); assert.equal(claims.name, member.name);
  assert.equal(claims.video?.room, created.data.room.id); assert.equal(claims.video?.roomJoin, true);
  assert.ok(!claims.video?.roomAdmin && !claims.video?.roomCreate && !claims.video?.roomList && !claims.video?.roomRecord);
  assert.ok(Number(claims.exp) - Number(claims.nbf) <= 120);
}));
test('checks capacity, ignores foreign rooms and refuses entry to ended rooms', async () => fixture(async (request, state) => {
  const created = await request('rooms', {title: 'Estudo'}), id = created.data.room.id;
  state.rooms[0].numParticipants = 50;
  assert.equal((await request('join', {roomId: id}, 'member')).status, 409);
  assert.equal((await request('join', {roomId: 'foreign-room'}, 'member')).status, 404);
  assert.equal((await request('end', {roomId: id})).status, 200);
  assert.equal((await request('join', {roomId: id}, 'member')).status, 404);
  assert.equal((await request('access')).data.room, null);
  assert.equal(roomBelongsToPilot({name: id, metadata: JSON.stringify({tenantId: 'other'})}), false);
}));
test('host silences only the chosen microphone track', async () => fixture(async (request, state) => {
  const {data} = await request('rooms', {title: 'Estudo'});
  assert.equal((await request('mute', {roomId: data.room.id, participantId: 'member-id'})).status, 200);
  assert.deepEqual(state.muted, [[data.room.id, 'member-id', 'audio', true]]);
}));

function database(owner: any, members: any[] = [], fail = false) {
  return {from(table: string) {const result = table === 'perfil_lider' ? {data: owner, error: fail ? new Error('database') : null} : {data: members, error: null};
    const builder: any = {select: () => builder, eq: () => builder, or: () => builder, limit: () => builder, maybeSingle: async () => result, then: (resolve: any) => Promise.resolve(result).then(resolve)}; return builder;}} as any;
}
const owner = {id: tenant, tenant_id: tenant, nome_terreiro: 'Teste', is_blocked: false, deleted_at: null};
const activeMember = {id: 'child-id', user_id: 'member-id', nome: 'Membro', status: 'Ativo', lider_id: tenant, tenant_id: tenant};
test('pilot authorization checks the owner and current active member links', async () => {
  assert.equal((await resolveStudyVideoAccess(database(owner), {id: tenant}, tenant))?.canHost, true);
  assert.equal((await resolveStudyVideoAccess(database(owner, [activeMember]), {id: 'member-id'}, tenant))?.canHost, false);
  assert.equal(await resolveStudyVideoAccess(database(owner), {id: 'other'}, 'other-house'), null);
  assert.equal(await resolveStudyVideoAccess(database({...owner, is_blocked: true}), {id: tenant}, tenant), null);
  assert.equal(await resolveStudyVideoAccess(database({...owner, deleted_at: '2026-01-01'}), {id: tenant}, tenant), null);
  assert.equal(await resolveStudyVideoAccess(database(owner, [{...activeMember, status: 'Inativo'}]), {id: 'member-id'}, tenant), null);
  assert.equal(await resolveStudyVideoAccess(database(owner, [{...activeMember, tenant_id: 'other-house'}]), {id: 'member-id'}, tenant), null);
  assert.equal(await resolveStudyVideoAccess(database(owner, [{...activeMember, user_id: 'other-user'}]), {id: 'member-id'}, tenant), null);
  assert.equal(await resolveStudyVideoAccess(database(owner, [activeMember, activeMember]), {id: 'member-id'}, tenant), null);
  await assert.rejects(() => resolveStudyVideoAccess(database(owner, [], true), {id: tenant}, tenant));
});
