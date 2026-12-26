// Visibility is only a convenience. The API independently checks the authenticated house.
export const STUDY_VIDEO_PILOT_TENANT = 'fad75b91-d2eb-4805-b5a3-c19e8a073bed';
export const STUDY_VIDEO_MAX_PARTICIPANTS = 50;
export function isStudyVideoPilot(tenantId: unknown): boolean {
  return tenantId === STUDY_VIDEO_PILOT_TENANT;
}
