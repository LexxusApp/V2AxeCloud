import type {Express, Request, Response} from 'express';
import type {SupabaseClient, User} from '@supabase/supabase-js';
import {randomUUID} from 'node:crypto';
import {AccessToken, RoomServiceClient, TrackSource} from 'livekit-server-sdk';
import {requireAuthUser} from './requireAuth.js';
import {resolveStudyVideoAccess, type StudyVideoAccess} from './studyVideoAccess.js';
import {STUDY_VIDEO_MAX_PARTICIPANTS, STUDY_VIDEO_PILOT_TENANT} from '../../lib/studyVideoPolicy.js';

export type VideoConfig = {enabled: boolean; url: string; internalUrl: string; apiKey: string; apiSecret: string};
export function studyVideoConfig(): VideoConfig {
  return {enabled: process.env.STUDY_VIDEO_ENABLED === 'true', url: process.env.LIVEKIT_URL || '',
    internalUrl: process.env.LIVEKIT_INTERNAL_URL || 'http://127.0.0.1:7880',
    apiKey: process.env.LIVEKIT_API_KEY || '', apiSecret: process.env.LIVEKIT_API_SECRET || ''};
}
export function validVideoConfig(config: VideoConfig) {
  return config.enabled && /^wss:\/\/[a-z0-9.-]+(?::\d+)?\/?$/i.test(config.url) && !!config.apiKey && config.apiSecret.length >= 32;
}
export function roomBelongsToPilot(room: {name: string; metadata: string}) {
  try {
    const info = JSON.parse(room.metadata);
    return room.name.startsWith(`axe-study-${STUDY_VIDEO_PILOT_TENANT}-`) && info.tenantId === STUDY_VIDEO_PILOT_TENANT
      && info.hostId === STUDY_VIDEO_PILOT_TENANT && typeof info.title === 'string' && info.title.length <= 100;
  } catch { return false; }
}
function roomView(room: any) {
  const metadata = JSON.parse(room.metadata);
  return {id: room.name, title: metadata.title, participants: room.numParticipants, openedAt: metadata.openedAt, maxParticipants: STUDY_VIDEO_MAX_PARTICIPANTS};
}

type Dependencies = {supabaseAdmin: SupabaseClient; config?: () => VideoConfig;
  authenticate?: (req: Request) => Promise<{user: User} | {error: string; status: number}>;
  authorize?: (user: User, tenant: unknown) => Promise<StudyVideoAccess | null>;
  service?: (config: VideoConfig) => RoomServiceClient};

export function registerStudyVideoRoutes(app: Express, deps: Dependencies) {
  const getConfig = deps.config || studyVideoConfig;
  const authenticate = deps.authenticate || ((req: Request) => requireAuthUser(deps.supabaseAdmin, req));
  const authorize = deps.authorize || ((user: User, tenant: unknown) => resolveStudyVideoAccess(deps.supabaseAdmin, user, tenant));
  const service = deps.service || ((c: VideoConfig) => new RoomServiceClient(c.internalUrl, c.apiKey, c.apiSecret, {requestTimeout: 5}));
  // Production uses one API worker. Serialize room lifecycle and token issuance in this pilot.
  let queue: Promise<unknown> = Promise.resolve();
  const serial = <T,>(work: () => Promise<T>): Promise<T> => {
    const result = queue.then(work); queue = result.catch(() => {}); return result;
  };
  const attempts = new Map<string, {count: number; until: number}>();
  const route = (path: string, method: 'get' | 'post', hostOnly: boolean, handler: (req: Request, res: Response, access: StudyVideoAccess, config: VideoConfig, svc: RoomServiceClient) => Promise<unknown>) => {
    app[method]('/api/study-video' + path, async (req: Request, res: Response) => {
      res.setHeader('Cache-Control', 'private, no-store');
      try {
        const auth = await authenticate(req);
        if ('error' in auth) return res.status(auth.status).json({error: auth.error});
        const tenant = method === 'get' ? req.query.tenantId : req.body?.tenantId;
        const access = await authorize(auth.user, tenant);
        if (!access) return res.status(403).json({error: 'As sessões de estudos não estão liberadas para esta conta e casa.'});
        if (hostOnly && !access.canHost) return res.status(403).json({error: 'Somente o zelador pode gerenciar esta sessão.'});
        const config = getConfig();
        if (!validVideoConfig(config)) return res.status(503).json({error: 'As sessões de estudos estão temporariamente indisponíveis.'});
        if (method === 'post') {
          const now = Date.now(), key = auth.user.id;
          if (attempts.size > 200) for (const [id, value] of attempts) if (value.until <= now) attempts.delete(id);
          const count = attempts.get(key);
          if (count && count.until > now && count.count >= 30) {res.setHeader('Retry-After', '60'); return res.status(429).json({error: 'Aguarde um minuto antes de tentar novamente.'});}
          attempts.set(key, count && count.until > now ? {...count, count: count.count + 1} : {count: 1, until: now + 60_000});
        }
        return await handler(req, res, access, config, service(config));
      } catch (error: any) {
        // Do not log tokens, service credentials, or SDK request bodies.
        console.error('[study-video]', error?.code || error?.name || 'service_error');
        if (!res.headersSent) return res.status(503).json({error: 'Não foi possível acessar a sala. Aguarde alguns instantes e tente novamente.'});
      }
    });
  };
  async function rooms(svc: RoomServiceClient) {return (await svc.listRooms()).filter(roomBelongsToPilot);}
  async function find(svc: RoomServiceClient, id: unknown) {
    if (typeof id !== 'string' || id.length > 120) return undefined;
    return (await rooms(svc)).find(room => room.name === id);
  }
  route('/access', 'get', false, async (_req, res, access, _config, svc) => {
    res.json({enabled: true, canHost: access.canHost, maxParticipants: STUDY_VIDEO_MAX_PARTICIPANTS, room: (await rooms(svc)).map(roomView)[0] || null});
  });
  route('/rooms', 'post', true, async (req, res, access, _config, svc) => serial(async () => {
    const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
    if (!title || title.length > 100) return res.status(400).json({error: 'Informe um tema de até 100 caracteres.'});
    const existing = await rooms(svc);
    if (existing.length) return res.status(409).json({error: 'Já existe uma sessão aberta. Entre nela ou encerre antes de criar outra.'});
    const room = await svc.createRoom({name: `axe-study-${access.tenantId}-${randomUUID()}`, emptyTimeout: 900, departureTimeout: 120,
      maxParticipants: STUDY_VIDEO_MAX_PARTICIPANTS,
      metadata: JSON.stringify({tenantId: access.tenantId, hostId: access.userId, title, openedAt: new Date().toISOString()})});
    res.status(201).json({room: roomView(room)});
  }));
  route('/join', 'post', false, async (req, res, access, config, svc) => serial(async () => {
    const room = await find(svc, req.body?.roomId);
    if (!room) return res.status(404).json({error: 'Esta sessão já foi encerrada. Atualize a lista de sessões.'});
    if (room.numParticipants >= STUDY_VIDEO_MAX_PARTICIPANTS) return res.status(409).json({error: 'A sala atingiu o limite de participantes. Tente novamente quando alguém sair.'});
    const token = new AccessToken(config.apiKey, config.apiSecret, {identity: access.userId, name: access.name, ttl: '2m'});
    token.addGrant({roomJoin: true, room: room.name, canSubscribe: true, canPublish: true, canPublishData: true,
      canPublishSources: [TrackSource.CAMERA, TrackSource.MICROPHONE, TrackSource.SCREEN_SHARE, TrackSource.SCREEN_SHARE_AUDIO],
      canUpdateOwnMetadata: false});
    res.json({token: await token.toJwt(), url: config.url, room: roomView(room), canHost: access.canHost});
  }));
  route('/end', 'post', true, async (req, res, _access, _config, svc) => serial(async () => {
    const room = await find(svc, req.body?.roomId);
    if (!room) return res.status(404).json({error: 'Esta sessão já foi encerrada.'});
    await svc.deleteRoom(room.name);
    res.json({ended: true});
  }));
  route('/mute', 'post', true, async (req, res, _access, _config, svc) => serial(async () => {
    const room = await find(svc, req.body?.roomId);
    if (!room) return res.status(404).json({error: 'Esta sessão já foi encerrada.'});
    if (typeof req.body?.participantId !== 'string') return res.status(400).json({error: 'Escolha um participante.'});
    const participant = await svc.getParticipant(room.name, req.body.participantId);
    for (const track of participant.tracks) if (track.source === TrackSource.MICROPHONE && !track.muted) await svc.mutePublishedTrack(room.name, participant.identity, track.sid, true);
    res.json({muted: true});
  }));
}
