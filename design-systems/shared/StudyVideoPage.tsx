import React, {useCallback, useEffect, useRef, useState} from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import {LiveKitRoom, RoomAudioRenderer, VideoTrack, useChat, useConnectionState, useLocalParticipant, useParticipants, useRoomContext, useSpeakingParticipants, useStartAudio, useTracks} from '@livekit/components-react';
import {ConnectionState, DisconnectReason, Track, VideoPresets, type RemoteTrackPublication} from 'livekit-client';
import {ArrowLeft, ChevronLeft, ChevronRight, Headphones, MessageCircle, Mic, MicOff, MonitorUp, PhoneOff, RefreshCw, Send, Users, Video, VideoOff, X} from 'lucide-react';
import {getAccessToken} from '../../src/lib/authenticatedFetch';
import {supabase} from '../../src/lib/supabase';
import {requestStudyVideo, StudyVideoRequestError} from '../../lib/studyVideoRequest';
import {isStudyVideoPilot} from '../../lib/studyVideoPolicy';
import './study-video.css';

type StudyRoom = {id: string; title: string; participants: number; openedAt: string; maxParticipants: number};
type Access = {enabled: boolean; canHost: boolean; maxParticipants: number; room: StudyRoom | null};
type Join = {token: string; url: string; room: StudyRoom; canHost: boolean};
type Props = {tenantId: string};
const roomOptions = {adaptiveStream: true, dynacast: true,
  videoCaptureDefaults: {resolution: VideoPresets.h540.resolution},
  publishDefaults: {simulcast: true, videoCodec: 'vp8' as const, dtx: true},
  audioCaptureDefaults: {echoCancellation: true, noiseSuppression: true, autoGainControl: true}};
const roomConnectOptions = {autoSubscribe: false};
const request = <T,>(tenantId: string, path: string, body?: Record<string, unknown>, signal?: AbortSignal) => requestStudyVideo<T>(tenantId, path, body, signal, {
  getToken: getAccessToken,
  refreshToken: async () => {const {data, error} = await supabase.auth.refreshSession(); if (error) return null; return data.session?.access_token || null;},
});

export default function StudyVideoPage({tenantId}: Props) {
  const [access, setAccess] = useState<Access | null>(null), [joined, setJoined] = useState<Join | null>(null);
  const [title, setTitle] = useState(''), [busy, setBusy] = useState(false), [loading, setLoading] = useState(true);
  const [error, setError] = useState(''), [notice, setNotice] = useState('');
  const mounted = useRef(true);
  const lifecycle = useRef<AbortController | null>(null), actionPending = useRef(false);
  const refresh = useCallback(async (signal?: AbortSignal) => {
    try {const result = await request<Access>(tenantId, 'access', undefined, signal); if (!signal?.aborted && mounted.current) {setAccess(result); setError('');}}
    catch (error) {if (!signal?.aborted && mounted.current) {setError(error instanceof Error ? error.message : 'Não foi possível consultar as sessões.'); if (error instanceof StudyVideoRequestError && [401, 403].includes(error.status)) {setJoined(null); setAccess(null);}}}
    finally {if (!signal?.aborted && mounted.current) setLoading(false);}
  }, [tenantId]);
  useEffect(() => {
    mounted.current = true;
    if (!isStudyVideoPilot(tenantId)) {setLoading(false); return;}
    const controller = new AbortController(); lifecycle.current = controller; void refresh(controller.signal);
    const timer = setInterval(() => {if (document.visibilityState === 'visible') void refresh(controller.signal);}, 15_000);
    return () => {mounted.current = false; controller.abort(); clearInterval(timer);};
  }, [refresh, tenantId]);
  async function act(action: (signal: AbortSignal) => Promise<void>) {
    if (actionPending.current || !lifecycle.current) return; actionPending.current = true; setBusy(true); setError(''); setNotice('');
    const signal = lifecycle.current.signal;
    try {await action(signal);} catch (error) {if (mounted.current && !signal.aborted) setError(error instanceof Error ? error.message : 'Não foi possível concluir. Tente novamente.');}
    finally {actionPending.current = false; if (mounted.current) setBusy(false);}
  }
  async function join(room: StudyRoom) {
    await act(async signal => {const result = await request<Join>(tenantId, 'join', {roomId: room.id}, signal); if (mounted.current) setJoined(result);});
  }
  if (!isStudyVideoPilot(tenantId)) return <section className="sv-page"><p>As sessões de estudos ainda não estão disponíveis para esta casa.</p></section>;
  if (joined) return <section className="sv-page sv-in-call" aria-label="Sessão de estudos">
    {error && <p className="sv-error" role="alert">{error}</p>}
    <LiveKitRoom className="sv-room" token={joined.token} serverUrl={joined.url} audio={false} video={false} options={roomOptions} connectOptions={roomConnectOptions}
      onError={() => setError('A conexão com a sala falhou. Verifique sua internet e tente entrar novamente.')}
      onMediaDeviceFailure={() => setError('Não foi possível acessar câmera ou microfone. Verifique as permissões do navegador. Você pode continuar ouvindo.')}
      onDisconnected={reason => {setJoined(null); setNotice(reason === DisconnectReason.ROOM_DELETED ? 'A sessão foi encerrada pelo zelador.' : 'Você saiu da sessão.'); void refresh();}}>
      <StudyCall tenantId={tenantId} session={joined} onError={setError} onEnded={() => {setJoined(null); setNotice('Sessão encerrada para todos.'); void refresh();}}/>
    </LiveKitRoom>
  </section>;
  return <section className="sv-page" aria-labelledby="sv-heading">
    <header className="sv-intro"><div className="sv-intro-icon"><Video size={30}/></div><div><h2 id="sv-heading">A corrente também se encontra aqui.</h2><p>Converse, compartilhe ensinamentos e estude com a sua casa, por áudio e vídeo.</p></div></header>
    {error && <div className="sv-error" role="alert">{error}<button type="button" onClick={() => void refresh()}><RefreshCw size={15}/>Tentar novamente</button></div>}
    {notice && <p className="sv-notice" role="status">{notice}</p>}
    {loading ? <p className="sv-loading" role="status">Consultando as sessões da casa…</p> : access && <div className="sv-lobby">
      <div className="sv-main-panel">
        {access.room ? <><span className="sv-live"><span/>Sessão aberta</span><h3>{access.room.title}</h3><p className="sv-room-count"><Users size={17}/>{access.room.participants} {access.room.participants === 1 ? 'pessoa na sala' : 'pessoas na sala'}</p><div className="sv-prejoin"><MicOff size={23}/><VideoOff size={23}/><p>Você entra com câmera e microfone desligados. Ative quando quiser participar.</p></div><button type="button" className="sv-button sv-primary" disabled={busy} onClick={() => void join(access.room!)}><Video size={18}/>{busy ? 'Entrando…' : 'Entrar na sessão'}</button></>
          : access.canHost ? <><h3>Qual será o estudo de hoje?</h3><p>Abra uma sala para os membros da sua casa. Eles encontram a sessão nesta mesma área.</p><form onSubmit={event => {event.preventDefault(); void act(async signal => {await request(tenantId, 'rooms', {title}, signal); setTitle(''); await refresh(signal);});}}><label htmlFor="sv-title">Tema da sessão</label><input id="sv-title" value={title} onChange={event => setTitle(event.target.value)} placeholder="Ex.: Estudos sobre a nossa tradição" maxLength={100} required aria-describedby="sv-theme-help"/><p id="sv-theme-help" className="sv-theme-help">{title.trim() ? "Os membros da casa poderão entrar assim que a sala abrir." : "Informe o tema para habilitar a abertura da sessão."}</p><button type="submit" className="sv-button sv-primary" disabled={busy || !title.trim()}><Video size={18}/>{busy ? 'Abrindo sala…' : 'Abrir sessão de estudos'}</button></form></>
          : <><div className="sv-empty-icon"><Headphones size={36}/></div><h3>Em breve, um novo encontro.</h3><p>Quando o zelador abrir uma sessão, ela aparecerá aqui. Esta página atualiza automaticamente.</p><button type="button" className="sv-button" onClick={() => void refresh()}><RefreshCw size={16}/>Atualizar sessões</button></>}
      </div>
      <aside className="sv-guidance"><h3>Um espaço para aprender juntos</h3><ul><li><Headphones size={20}/><span><strong>Participe do seu jeito</strong>Você pode apenas ouvir, falar ou ligar a câmera.</span></li><li><MonitorUp size={20}/><span><strong>Compartilhe o estudo</strong>Apresente sua tela pelo computador.</span></li><li><Users size={20}/><span><strong>Somente a sua casa</strong>A sala é reservada ao zelador e aos membros vinculados.</span></li></ul><p>Use fones de ouvido para evitar eco. As sessões não são gravadas.</p></aside>
    </div>}
  </section>;
}

function StudyCall({tenantId, session, onError, onEnded}: {tenantId: string; session: Join; onError: (value: string) => void; onEnded: () => void}) {
  const room = useRoomContext(), state = useConnectionState(), participants = useParticipants();
  const speakers = useSpeakingParticipants();
  const speaking = new Set(speakers.map(person => person.identity));
  const local = useLocalParticipant(), {canPlayAudio, mergedProps} = useStartAudio({props: {}});
  const tracks = useTracks([
    {source: Track.Source.Camera, withPlaceholder: true},
    {source: Track.Source.ScreenShare, withPlaceholder: false},
    {source: Track.Source.Microphone, withPlaceholder: false},
    {source: Track.Source.ScreenShareAudio, withPlaceholder: false},
  ], {onlySubscribed: false});
  const [page, setPage] = useState(0), [side, setSide] = useState<'chat' | 'people' | null>(null), [confirmEnd, setConfirmEnd] = useState(false), [busy, setBusy] = useState(false);
  const cameraTracks = tracks.filter(track => track.source === Track.Source.Camera), screens = tracks.filter(track => track.source === Track.Source.ScreenShare);
  const pages = Math.max(1, Math.ceil(cameraTracks.length / 6)), currentPage = Math.min(page, pages - 1);
  const visible = cameraTracks.slice(currentPage * 6, currentPage * 6 + 6), screen = screens[0];
  const visibleKey = visible.map(track => track.participant.identity).join(',') + '|' + (screen?.participant.identity || '');
  useEffect(() => {
    const identities = new Set(visible.map(track => track.participant.identity));
    const subscriptions: RemoteTrackPublication[] = [];
    for (const track of tracks) {
      if (track.participant.isLocal || !track.publication) continue;
      const publication = track.publication as RemoteTrackPublication;
      const visibleVideo = track.source === Track.Source.Camera ? identities.has(track.participant.identity) : track === screen;
      const desired = publication.kind === Track.Kind.Audio || visibleVideo;
      if (publication.isDesired === desired) continue;
      if (desired) subscriptions.push(publication);
      else publication.setSubscribed(false);
    }
    for (const publication of subscriptions) publication.setSubscribed(true);
  }, [visibleKey, tracks]);
  useEffect(() => {const warn = (event: BeforeUnloadEvent) => {event.preventDefault(); event.returnValue = '';}; window.addEventListener('beforeunload', warn); return () => window.removeEventListener('beforeunload', warn);}, []);
  async function action(work: () => Promise<unknown>) {
    if (busy) return; setBusy(true); onError('');
    try {await work();} catch {onError('Não foi possível concluir. Confira as permissões do navegador e tente novamente.');} finally {setBusy(false);}
  }
  const connected = state === ConnectionState.Connected;
  return <div className="sv-call">
    <RoomAudioRenderer/>
    <header className="sv-call-header"><div><h2>{session.room.title}</h2><p role="status"><span className={connected ? 'sv-dot' : 'sv-dot sv-dot-wait'}/>{connected ? 'Conectado' : state === ConnectionState.Reconnecting || state === ConnectionState.SignalReconnecting ? 'Reconectando…' : 'Conectando…'}<span>{participants.length} {participants.length === 1 ? 'pessoa' : 'pessoas'}</span></p></div><button type="button" className="sv-call-link" onClick={() => void room.disconnect()}><ArrowLeft size={17}/>Voltar</button></header>
    {!canPlayAudio && <button type="button" {...mergedProps} className="sv-audio-unlock"><Headphones size={18}/>Clique para ouvir a sessão</button>}
    <div className={`sv-call-body ${side ? 'sv-has-side' : ''}`}><div className={`sv-stage ${screen ? "sv-stage-sharing" : ""}`}>
      {screen?.publication && <div className="sv-screen"><VideoTrack trackRef={screen as any} manageSubscription={false}/><span>Tela de {screen.participant.name || 'Participante'}</span></div>}
      <div className={`sv-grid ${screen ? 'sv-grid-small' : ''}`} data-count={visible.length}>{visible.map(track => {
        const person = track.participant, cameraOn = !!track.publication && !track.publication.isMuted;
        return <article key={person.identity} className={`sv-tile ${speaking.has(person.identity) ? 'sv-speaking' : ''}`}>
          {cameraOn ? <VideoTrack trackRef={track as any} manageSubscription={false}/> : <div className="sv-avatar" aria-label="Câmera desligada">{(person.name || 'M').slice(0, 1).toLocaleUpperCase('pt-BR')}</div>}
          <footer><span>{person.name || 'Membro da casa'}{person.isLocal ? ' (você)' : ''}</span>{person.isMicrophoneEnabled ? <Mic size={15}/> : <MicOff size={15}/>}</footer>
        </article>;
      })}</div>
      {pages > 1 && <nav className="sv-pagination" aria-label="Páginas de participantes"><button type="button" disabled={currentPage === 0} onClick={() => setPage(currentPage - 1)} aria-label="Participantes anteriores"><ChevronLeft size={18}/></button><span>{currentPage + 1} de {pages}</span><button type="button" disabled={currentPage + 1 >= pages} onClick={() => setPage(currentPage + 1)} aria-label="Próximos participantes"><ChevronRight size={18}/></button></nav>}
    </div>
    {/* Keep chat mounted so opening/closing the panel never discards current messages. */}
    <aside className="sv-side" hidden={!side}><header><h3>{side === 'people' ? 'Na sessão' : 'Conversa do estudo'}</h3><button type="button" onClick={() => setSide(null)} aria-label="Fechar painel"><X size={19}/></button></header><div hidden={side !== 'chat'} className="sv-chat-wrapper"><StudyChat onError={onError}/></div><div hidden={side !== 'people'} className="sv-people">{participants.map(person => <div key={person.identity}><span>{person.name || 'Membro da casa'}{person.isLocal ? ' (você)' : ''}</span>{session.canHost && !person.isLocal && person.isMicrophoneEnabled ? <button type="button" disabled={busy} aria-label={`Silenciar ${person.name || 'participante'}`} onClick={() => void action(() => request(tenantId, 'mute', {roomId: session.room.id, participantId: person.identity}))}><MicOff size={17}/></button> : person.isMicrophoneEnabled ? <Mic size={16}/> : <MicOff size={16}/>}</div>)}</div></aside></div>
    <footer className="sv-controls"><div className="sv-device-controls"><button type="button" disabled={busy || !connected} aria-label={local.isMicrophoneEnabled ? "Desligar microfone" : "Ligar microfone"} aria-pressed={local.isMicrophoneEnabled} onClick={() => void action(() => local.localParticipant.setMicrophoneEnabled(!local.isMicrophoneEnabled))}>{local.isMicrophoneEnabled ? <Mic/> : <MicOff/>}<span>{local.isMicrophoneEnabled ? 'Desligar microfone' : 'Ligar microfone'}</span></button><button type="button" disabled={busy || !connected} aria-label={local.isCameraEnabled ? "Desligar câmera" : "Ligar câmera"} aria-pressed={local.isCameraEnabled} onClick={() => void action(() => local.localParticipant.setCameraEnabled(!local.isCameraEnabled))}>{local.isCameraEnabled ? <Video/> : <VideoOff/>}<span>{local.isCameraEnabled ? 'Desligar câmera' : 'Ligar câmera'}</span></button>{!!navigator.mediaDevices?.getDisplayMedia && <button type="button" disabled={busy || !connected} aria-label={local.isScreenShareEnabled ? "Parar apresentação" : "Compartilhar tela"} aria-pressed={local.isScreenShareEnabled} onClick={() => void action(() => local.localParticipant.setScreenShareEnabled(!local.isScreenShareEnabled))}><MonitorUp/><span>{local.isScreenShareEnabled ? 'Parar apresentação' : 'Compartilhar tela'}</span></button>}</div><div className="sv-panel-controls"><button type="button" aria-label="Pessoas" aria-pressed={side === 'people'} onClick={() => setSide(side === 'people' ? null : 'people')}><Users/><span>Pessoas</span></button><button type="button" aria-label="Chat" aria-pressed={side === 'chat'} onClick={() => setSide(side === 'chat' ? null : 'chat')}><MessageCircle/><span>Chat</span></button><button type="button" className="sv-leave" aria-label="Sair" onClick={() => void room.disconnect()}><PhoneOff/><span>Sair</span></button>{session.canHost && <button type="button" className="sv-end" onClick={() => setConfirmEnd(true)}>Encerrar para todos</button>}</div></footer>
    <Dialog.Root open={confirmEnd} onOpenChange={setConfirmEnd}><Dialog.Portal><Dialog.Overlay className="sv-dialog-overlay"/><Dialog.Content className="sv-dialog"><Dialog.Title>Encerrar a sessão?</Dialog.Title><Dialog.Description>Todos sairão da sala. Para continuar os estudos depois, abra uma nova sessão.</Dialog.Description><div><Dialog.Close className="sv-button" disabled={busy}>Continuar sessão</Dialog.Close><button type="button" className="sv-button sv-danger" disabled={busy} onClick={() => void action(async () => {await request(tenantId, 'end', {roomId: session.room.id}); await room.disconnect(); onEnded();})}>{busy ? 'Encerrando…' : 'Encerrar para todos'}</button></div></Dialog.Content></Dialog.Portal></Dialog.Root>
  </div>;
}

function StudyChat({onError}: {onError: (value: string) => void}) {
  const {chatMessages, send, isSending} = useChat(), [message, setMessage] = useState('');
  const bottom = useRef<HTMLDivElement>(null);
  useEffect(() => {bottom.current?.scrollIntoView({block: 'nearest'});}, [chatMessages.length]);
  return <div className="sv-chat"><p className="sv-chat-note">As mensagens ficam disponíveis durante sua participação nesta sessão.</p><div className="sv-messages" role="log" aria-label="Mensagens da sessão" aria-live="polite">{chatMessages.slice(-200).map((entry, index) => <div key={entry.id || index}><strong>{entry.from?.name || 'Membro da casa'}</strong><p>{entry.message.slice(0, 2000)}</p><time>{new Date(entry.timestamp).toLocaleTimeString('pt-BR', {hour: '2-digit', minute: '2-digit'})}</time></div>)}<div ref={bottom}/></div><form onSubmit={event => {event.preventDefault(); const text = message.trim(); if (!text || isSending) return; void send(text).then(() => setMessage('')).catch(() => onError('Não foi possível enviar a mensagem. Tente novamente.'));}}><label className="sv-sr" htmlFor="sv-message">Mensagem para a sessão</label><input id="sv-message" maxLength={2000} value={message} onChange={event => setMessage(event.target.value)} placeholder="Compartilhe uma mensagem…" autoComplete="off"/><button type="submit" aria-label="Enviar mensagem" disabled={!message.trim() || isSending}><Send size={19}/></button></form></div>;
}
