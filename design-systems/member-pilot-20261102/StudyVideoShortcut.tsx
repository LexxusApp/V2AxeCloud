import {useEffect, useState} from 'react';
import {Video} from 'lucide-react';
import {getAccessToken} from '../../src/lib/authenticatedFetch';
import {supabase} from '../../src/lib/supabase';
import {isStudyVideoPilot} from '../../lib/studyVideoPolicy';
import {requestStudyVideo} from '../../lib/studyVideoRequest';
import {watchStudySession, type StudySessionStatus} from '../../lib/studyVideoStatus';
import './study-video-shortcut.css';

export default function StudyVideoShortcut({tenantId, onOpen}: {tenantId: string; onOpen: () => void}) {
  const [open, setOpen] = useState<boolean | null>(null);
  useEffect(() => {
    setOpen(null);
    return watchStudySession({tenantId, onChange: setOpen, load: signal => requestStudyVideo<StudySessionStatus>(tenantId, 'access', undefined, signal, {
      getToken: getAccessToken,
      refreshToken: async () => {const {data, error} = await supabase.auth.refreshSession(); return error ? null : data.session?.access_token || null;},
    })});
  }, [tenantId]);
  if (!isStudyVideoPilot(tenantId)) return null;
  return <>
    <button type="button" className="mp-icon mp-study-shortcut" data-session-open={open === true}
      aria-label={open ? 'Sessão de estudos aberta. Ver opções para entrar' : 'Consultar sessões de estudos'}
      title={open ? 'Sessão de estudos aberta. Toque para participar.' : 'Sessões de estudos'} onClick={onOpen}>
      <Video className="mp-study-shortcut-camera" size={21} aria-hidden="true"/>
      {open && <span className="mp-study-shortcut-dot" aria-hidden="true"/>}
    </button>
    <span className="mp-sr" role="status" aria-live="polite" aria-atomic="true">{open === null ? '' : open ? 'Há uma sessão de estudos aberta na sua casa.' : 'Nenhuma sessão de estudos aberta.'}</span>
  </>;
}
