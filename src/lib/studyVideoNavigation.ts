import {BookOpen, Video} from 'lucide-react';
import type {ZeladorNavEntry} from '../constants/appNav';
import {isStudyVideoPilot} from '../../lib/studyVideoPolicy';

export function groupStudyLibrary(entries: ZeladorNavEntry[], tenantId: string, isCoAdmin: boolean): ZeladorNavEntry[] {
  if (!isStudyVideoPilot(tenantId) || isCoAdmin) return entries;
  return entries.map(entry => entry.type === 'item' && entry.item.id === 'library' ? {
    type: 'library' as const, label: 'Biblioteca de estudos', icon: BookOpen,
    items: [{...entry.item, label: 'Materiais de estudos'}, {id: 'study-video', label: 'Sessões de estudos', icon: Video}],
  } : entry);
}
