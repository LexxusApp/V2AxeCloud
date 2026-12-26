import { Clock3, Wrench } from 'lucide-react';
import { maintenanceWindowLabel, type MaintenanceNotice } from '../../../lib/maintenanceNotice';
import './maintenance-notice.css';

export default function MaintenanceNoticeBanner({ notice }: { notice: MaintenanceNotice }) {
  return <aside className="ac-maintenance-banner" role="status" aria-live="polite" aria-atomic="true">
    <span className="ac-maintenance-icon" aria-hidden="true"><Wrench size={19} /></span>
    <div className="ac-maintenance-copy">
      <div className="ac-maintenance-heading"><span className="ac-maintenance-dot" aria-hidden="true" /><strong>{notice.title}</strong></div>
      <p className="ac-maintenance-window"><Clock3 size={14} aria-hidden="true" />{maintenanceWindowLabel(notice)}</p>
      <p className="ac-maintenance-message">{notice.message}</p>
    </div>
  </aside>;
}
