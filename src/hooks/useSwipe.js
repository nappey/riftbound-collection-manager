import { useMemo, useRef } from 'react';

const START = 12;   // px before a drag counts as a swipe
const COMMIT = 56;  // px to act on release

/**
 * Sideways swipes on any child marked data-swipe, for touch screens. Returns
 * props for the container; `actRef.current(id, dir)` gets the marked element's
 * data-swipe value and 1 (right) or -1 (left). Vertical drags still scroll.
 */
export function useSwipe(enabled, actRef) {
  const st = useRef(null);
  const swipedAt = useRef(null);
  return useMemo(() => {
    if (!enabled) return {};
    const reset = (el) => { el.style.transform = ''; el.style.transition = ''; delete el.dataset.swiping; };
    const end = (e, commit) => {
      const s = st.current;
      if (!s || e.pointerId !== s.id) return;
      st.current = null;
      if (!s.on) return;
      s.el.style.transition = 'transform .16s ease';
      s.el.style.transform = '';
      setTimeout(() => reset(s.el), 170);
      const dx = e.clientX - s.x;
      if (commit && Math.abs(dx) >= COMMIT) actRef.current?.(s.el.dataset.swipe, dx > 0 ? 1 : -1);
      swipedAt.current = e.timeStamp;
    };
    return {
      onPointerDown: (e) => {
        const el = e.pointerType === 'mouse' ? null : e.target.closest('[data-swipe]');
        st.current = el ? { el, id: e.pointerId, x: e.clientX, y: e.clientY, on: false } : null;
      },
      onPointerMove: (e) => {
        const s = st.current;
        if (!s || e.pointerId !== s.id) return;
        const dx = e.clientX - s.x, dy = e.clientY - s.y;
        if (!s.on) {
          if (Math.abs(dy) > START) { st.current = null; return; }
          if (Math.abs(dx) < START) return;
          s.on = true;
          try { s.el.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
        }
        s.el.style.transform = `translateX(${Math.max(-84, Math.min(84, dx))}px)`;
        s.el.dataset.swiping = Math.abs(dx) < COMMIT ? 'no' : dx > 0 ? 'add' : 'remove';
      },
      onPointerUp: (e) => end(e, true),
      onPointerCancel: (e) => end(e, false),
      // The tap that ends a swipe isn't a click on the card.
      onClickCapture: (e) => { if (swipedAt.current != null && e.timeStamp - swipedAt.current < 400) { e.stopPropagation(); e.preventDefault(); swipedAt.current = null; } },
    };
  }, [enabled, actRef]);
}
