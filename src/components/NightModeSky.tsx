import {Clock3} from 'lucide-react';
import GravityStars from './NightGravityStars';

/** Sky motion inspired by DHxWhy's Sun Moon Theme Toggle on 21st.dev.
 * This scene follows the server's schedule; it is not a theme switch.
 */
export default function NightModeSky({active}:{active:boolean}) {
 return <div className="night-sky" aria-hidden="true" key={active?'night':'day'}>
  {active&&<GravityStars className="night-starfield" count={90} connect={false} speed={.22} gravity={.12} starSize={1.5} glow={5.5} color="#f4ecd4"/>}
  <span className="night-sky-eyebrow">{active?'A casa desacelera':'Cada cuidado tem seu tempo'}</span>
  <div className="night-orbit"><div className="night-celestial"><span className="night-orb"><i/><i/><i/></span></div></div>
  <div className="night-cloud night-cloud-far"/><div className="night-cloud night-cloud-near"/>
  <svg className="night-landscape" viewBox="0 0 480 110" preserveAspectRatio="none">
   <path className="night-hill-far" d="M0 71Q62 6 139 54T291 47T480 60V110H0Z"/>
   <path className="night-hill-near" d="M0 83Q93 42 184 80T348 72T480 80V110H0Z"/>
  </svg>
  <span className="night-hours"><Clock3 size={13}/>Pausa das 22h às 08h<span>·</span>Brasília</span>
 </div>;
}
