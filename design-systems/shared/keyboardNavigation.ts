let initialized = false;

// A restored/programmatic focus can match :focus-visible after a page reload.
// Reveal skip links only after actual keyboard navigation in this document.
export function initKeyboardNavigation(): void {
  if (initialized || typeof window === 'undefined') return;
  initialized = true;
  const set = (keyboard: boolean) => {
    document.documentElement.dataset.keyboardNavigation = String(keyboard);
  };
  set(false);
  window.addEventListener('keydown', event => {
    if (event.key === 'Tab' && !event.altKey && !event.ctrlKey && !event.metaKey) set(true);
  }, {capture:true});
  window.addEventListener('pointerdown', () => set(false), {capture:true, passive:true});
}
