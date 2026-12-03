// Motion for Fetchly. Everything here is polish: the app works the same if any of it is skipped.
//
// Rules this file follows:
// - Animate only transform, opacity and filter, which the graphics card handles without
//   re-laying out or repainting the page.
// - Nothing runs in a loop when nothing is happening: the mouse glow stops when the mouse stops.
// - Mouse effects only on computers with a mouse; no ambient motion on phones.
// - With "reduce motion" turned on in the system, one-off effects are skipped.

const reduceQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
const pointerQuery = window.matchMedia('(hover: hover) and (pointer: fine)');

export const reducedMotion = () => reduceQuery.matches;

const EASE_OUT = 'cubic-bezier(0.22, 1, 0.36, 1)';
const EASE_IN_OUT = 'cubic-bezier(0.65, 0, 0.35, 1)';
const SPRING = 'cubic-bezier(0.34, 1.56, 0.64, 1)';

/** Plays a one-off Web Animation unless motion is reduced. Returns the Animation or null. */
function play(el, keyframes, options) {
  if (!el?.animate || reducedMotion()) return null;
  return el.animate(keyframes, { easing: EASE_OUT, ...options });
}

// ── Page state ──────────────────────────────────────────────────────────

/** While a video is being looked up, the logo arrow keeps "fetching". */
export function setBusy(busy) {
  document.documentElement.toggleAttribute('data-busy', busy);
}

/** A download finished: the logo arrow drops through and a fresh one lands. */
export function logoFetch() {
  play(
    document.querySelector('.brand-arrow'),
    [
      { transform: 'translateY(0)', opacity: 1 },
      { transform: 'translateY(8px)', opacity: 0, offset: 0.42 },
      { transform: 'translateY(-8px)', opacity: 0, offset: 0.43 },
      { transform: 'translateY(0)', opacity: 1 },
    ],
    { duration: 760, easing: EASE_IN_OUT }
  );
}

// ── Link box ────────────────────────────────────────────────────────────

/** Light sweep through the link box after a paste. */
export function sweep(slot) {
  play(
    slot.querySelector('.slot-sweep'),
    [
      { transform: 'translateX(-100%)', opacity: 1 },
      { transform: 'translateX(100%)', opacity: 1 },
    ],
    { duration: 760 }
  );
}

/** Short "no" shake when the link can't be used. */
export function shake(el) {
  play(
    el,
    [
      { transform: 'translateX(0)' },
      { transform: 'translateX(-7px)' },
      { transform: 'translateX(6px)' },
      { transform: 'translateX(-4px)' },
      { transform: 'translateX(2px)' },
      { transform: 'translateX(0)' },
    ],
    { duration: 420, easing: 'ease-out' }
  );
}

// ── Results ─────────────────────────────────────────────────────────────

/** The thumbnail switches on like an old TV: a bright line that opens into the picture. */
export function tuneIn(img) {
  play(
    img,
    [
      { transform: 'scale(1, 0.01)', filter: 'brightness(2.6)' },
      { transform: 'scale(1, 0.01)', filter: 'brightness(2.6)', offset: 0.16 },
      { transform: 'scale(1, 1.03)', filter: 'brightness(1.3)', offset: 0.62 },
      { transform: 'none', filter: 'none' },
    ],
    { duration: 620 }
  );
}

/** Download options arrive one after another. Rows in a hidden tab finish unseen, so
 *  switching tabs later shows them straight away. */
export function cascade(list) {
  [...list.children].forEach((row, index) => {
    play(row, [{ opacity: 0, transform: 'translateY(10px)' }, { opacity: 1, transform: 'none' }], {
      duration: 380,
      delay: Math.min(index * 45, 300),
      fill: 'backwards',
    });
  });
}

/** Download finished: the bars flash, the row glows green once, the logo fetches. */
export function celebrate(row) {
  if (reducedMotion()) return;
  row.setAttribute('data-flash', '');
  const clear = (event) => {
    if (event.target !== row || event.animationName !== 'row-flash') return;
    row.removeAttribute('data-flash');
    row.removeEventListener('animationend', clear);
  };
  row.addEventListener('animationend', clear);
  play(row.querySelector('.track-bars'), [{ filter: 'brightness(1.9) saturate(1.3)' }, { filter: 'none' }], {
    duration: 900,
    easing: 'ease-out',
  });
  logoFetch();
}

/** Download failed: the message flickers like a lost signal. */
export function glitch(el) {
  play(
    el,
    [
      { transform: 'translateX(0)', opacity: 1 },
      { transform: 'translateX(-3px)', opacity: 0.35, offset: 0.14 },
      { transform: 'translateX(3px)', opacity: 1, offset: 0.28 },
      { transform: 'translateX(-2px)', opacity: 0.55, offset: 0.44 },
      { transform: 'translateX(1px)', opacity: 1, offset: 0.62 },
      { transform: 'translateX(0)', opacity: 1 },
    ],
    { duration: 420, easing: 'linear' }
  );
}

// ── Theme ───────────────────────────────────────────────────────────────

/** Switches the theme with the new one growing out of the toggle as a circle. */
export function switchTheme(apply, origin) {
  const spinIcon = () =>
    play(
      [...origin.querySelectorAll('.theme-icon')].find((icon) => icon.getClientRects().length),
      [
        { transform: 'rotate(-180deg) scale(0.45)', opacity: 0.25 },
        { transform: 'none', opacity: 1 },
      ],
      { duration: 520, easing: SPRING }
    );

  if (!document.startViewTransition || reducedMotion()) {
    apply();
    spinIcon();
    return;
  }
  const rect = origin.getBoundingClientRect();
  const x = rect.left + rect.width / 2;
  const y = rect.top + rect.height / 2;
  const radius = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y));
  const transition = document.startViewTransition(() => {
    apply();
    spinIcon();
  });
  transition.ready
    .then(() => {
      document.documentElement.animate(
        { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${radius}px at ${x}px ${y}px)`] },
        { duration: 560, easing: EASE_OUT, pseudoElement: '::view-transition-new(root)' }
      );
    })
    .catch(() => {
      // Skipped (for example, another transition started): the theme has still changed.
    });
}

// ── Toasts ──────────────────────────────────────────────────────────────

/**
 * Swipe a toast sideways to dismiss it, or tap it. `onHold(true/false)` pauses its timer
 * while a finger or the mouse is on it; `onDismiss(direction)` is called once.
 */
export function swipeable(el, { onHold, onDismiss }) {
  let drag = null;

  el.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || el.hasAttribute('data-leaving')) return;
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY, t: performance.now(), dx: 0, moving: false };
    onHold(true);
  });

  el.addEventListener('pointermove', (event) => {
    if (!drag || event.pointerId !== drag.id) return;
    const dx = event.clientX - drag.x;
    const dy = event.clientY - drag.y;
    if (!drag.moving) {
      if (Math.abs(dx) < 8 || Math.abs(dx) < Math.abs(dy)) return;
      drag.moving = true;
      el.setPointerCapture?.(event.pointerId);
      el.style.transition = 'none';
    }
    drag.dx = dx;
    el.style.transform = `translateX(${dx}px)`;
    el.style.opacity = String(Math.max(0.15, 1 - Math.abs(dx) / 240));
  });

  const finish = (event) => {
    if (!drag || event.pointerId !== drag.id) return;
    const { dx, moving, t } = drag;
    drag = null;
    const elapsed = performance.now() - t;

    if (!moving) {
      onHold(false);
      if (event.type === 'pointerup' && elapsed < 600) onDismiss(0);
      return;
    }
    const fast = Math.abs(dx) / Math.max(elapsed, 1) > 0.5;
    if (Math.abs(dx) > 80 || (Math.abs(dx) > 30 && fast)) {
      const direction = Math.sign(dx);
      el.style.transition = 'transform 0.24s ease-out, opacity 0.24s ease-out';
      el.style.transform = `translateX(${direction * 110}%)`;
      el.style.opacity = '0';
      onDismiss(direction);
    } else {
      el.style.transition = '';
      el.style.transform = '';
      el.style.opacity = '';
      onHold(false);
    }
  };
  el.addEventListener('pointerup', finish);
  el.addEventListener('pointercancel', finish);
}

// ── Mouse effects (computers only) ──────────────────────────────────────

/** Glow that trails the mouse across the background. Runs only while it is catching up. */
function trailGlow(signal) {
  const glow = document.querySelector('.aurora-glow');
  if (!glow) return;
  const root = document.documentElement;
  let targetX = 0;
  let targetY = 0;
  let x = 0;
  let y = 0;
  let frame = 0;

  const step = () => {
    x += (targetX - x) * 0.12;
    y += (targetY - y) * 0.12;
    glow.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`;
    frame = Math.abs(targetX - x) + Math.abs(targetY - y) > 0.5 ? requestAnimationFrame(step) : 0;
  };

  window.addEventListener(
    'pointermove',
    (event) => {
      if (event.pointerType !== 'mouse') return;
      targetX = event.clientX;
      targetY = event.clientY;
      if (!root.hasAttribute('data-pointer')) {
        x = targetX;
        y = targetY;
        root.setAttribute('data-pointer', '');
      }
      if (!frame) frame = requestAnimationFrame(step);
    },
    { passive: true, signal }
  );
  // Mouse left the window.
  document.addEventListener(
    'mouseout',
    (event) => {
      if (!event.relatedTarget) root.removeAttribute('data-pointer');
    },
    { signal }
  );
  signal.addEventListener('abort', () => {
    cancelAnimationFrame(frame);
    root.removeAttribute('data-pointer');
  });
}

/** Light on the glass border that follows the mouse. One read and one write per frame, no layout thrashing. */
function edgeLight(card, signal) {
  const spot = card.querySelector('.edge-spot');
  if (!spot) return;
  let pointer = null;
  let frame = 0;

  const paint = () => {
    frame = 0;
    if (!pointer) return;
    const rect = card.getBoundingClientRect();
    spot.style.transform = `translate3d(${(pointer.x - rect.left).toFixed(1)}px, ${(pointer.y - rect.top).toFixed(1)}px, 0)`;
  };
  card.addEventListener(
    'pointerenter',
    (event) => {
      if (event.pointerType !== 'mouse') return;
      card.setAttribute('data-glow', '');
    },
    { signal }
  );
  card.addEventListener(
    'pointermove',
    (event) => {
      if (event.pointerType !== 'mouse') return;
      pointer = { x: event.clientX, y: event.clientY };
      if (!frame) frame = requestAnimationFrame(paint);
    },
    { passive: true, signal }
  );
  card.addEventListener(
    'pointerleave',
    () => {
      pointer = null;
      card.removeAttribute('data-glow');
    },
    { signal }
  );
}

/** Turns the mouse effects on for computers with a mouse, and off again if that changes. */
export function initPointerEffects(cards) {
  let controller = null;
  const update = () => {
    controller?.abort();
    controller = null;
    if (!pointerQuery.matches || reducedMotion()) return;
    controller = new AbortController();
    trailGlow(controller.signal);
    for (const card of cards) edgeLight(card, controller.signal);
  };
  pointerQuery.addEventListener('change', update);
  reduceQuery.addEventListener('change', update);
  update();
}
