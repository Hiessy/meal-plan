/* ============================================================
   Popup — a box that fades in beside its button and fades out
   when you press outside it or press Escape. Plain script: no
   build, no dependencies. Look and motion: popup.css.

   Markup
     <button type="button" data-popup-toggle="menu"
             aria-expanded="false" aria-controls="menu">Menu</button>
     <div class="popup" id="menu" data-popup-placement="below">…</div>
     <button type="button" data-popup-close="menu">Close</button>   (optional)

   · A toggle opens its popup; pressing it again closes the popup.
   · A press outside the popup and its toggles closes it. The press
     still reaches what was pressed, so a checkbox there still ticks.
   · Escape closes the popup opened last and puts focus back on its toggle.
   · data-popup-placement: "below" (the default: under the toggle, above
     it when there is no room), "above", or "center" (the middle of the
     window). A popup with no toggle is centred.
   · A popup keeps its place beside its toggle when the page scrolls or
     resizes, and when something around the toggle finishes a transition.
     A popup taller than the room it has scrolls inside.

   Script
     Popup.open(id)   Popup.close(id)   Popup.toggle(id)   Popup.closeAll()
     Popup.isOpen(id) Popup.place(id)   (place again after its size changes)
     Popup.closedByPress()  true from a press that closed a popup until the
                            click ending it is over; a backdrop can ignore it.
   Events on the popup, bubbling: popup:open and popup:close.
   ============================================================ */
const Popup = (() => {
  const GAP = 8;          // px between a toggle and its popup
  const EDGE = 12;        // px kept clear of the window's edges
  const MIN_ROOM = 96;    // px: a popup is never squeezed shorter than this
  const open = [];        // ids of the open popups, oldest first
  let pressed = false;    // the press under way closed a popup

  const el = id => document.getElementById(id);
  const togglesOf = id => [...document.querySelectorAll('[data-popup-toggle]')]
    .filter(t => t.dataset.popupToggle === id);

  // Puts the popup beside its toggle (or in the middle), inside the window
  function place(id) {
    const pop = el(id);
    if (!pop) return;
    pop.classList.remove('is-above', 'is-center');
    pop.style.maxHeight = '';
    const vw = window.innerWidth, vh = window.innerHeight;
    const w = pop.offsetWidth, natural = pop.offsetHeight;
    const toggle = togglesOf(id)[0];

    if (pop.dataset.popupPlacement === 'center' || !toggle) {
      const h = Math.min(natural, vh - 2 * EDGE);
      pop.classList.add('is-center');
      pop.style.maxHeight = h + 'px';
      pop.style.left = Math.max(EDGE, (vw - w) / 2) + 'px';
      pop.style.top = Math.max(EDGE, (vh - h) / 2) + 'px';
      return;
    }

    const r = toggle.getBoundingClientRect();
    const belowTop = r.bottom + GAP, aboveBottom = r.top - GAP;
    const roomBelow = vh - EDGE - belowTop, roomAbove = aboveBottom - EDGE;
    const up = pop.dataset.popupPlacement === 'above'
      ? roomAbove >= natural || roomAbove > roomBelow
      : roomBelow < natural && roomAbove > roomBelow;
    const h = Math.min(natural, Math.max(up ? roomAbove : roomBelow, MIN_ROOM));
    pop.classList.toggle('is-above', up);
    pop.style.maxHeight = h + 'px';
    pop.style.left = Math.max(EDGE, Math.min(r.left, vw - w - EDGE)) + 'px';
    pop.style.top = Math.max(EDGE, up ? aboveBottom - h : belowTop) + 'px';
  }

  function show(id) {
    const pop = el(id);
    if (!pop || open.includes(id)) return;
    if (!pop.hasAttribute('tabindex')) pop.tabIndex = -1;
    if (!pop.hasAttribute('role')) pop.setAttribute('role', 'dialog');
    place(id);
    pop.classList.add('is-open');
    open.push(id);
    togglesOf(id).forEach(t => t.setAttribute('aria-expanded', 'true'));
    pop.focus({ preventScroll: true });
    pop.dispatchEvent(new CustomEvent('popup:open', { bubbles: true, detail: { id } }));
  }

  function hide(id, { focusToggle = false } = {}) {
    const at = open.indexOf(id);
    if (at < 0) return;
    open.splice(at, 1);
    const pop = el(id);
    if (pop) pop.classList.remove('is-open');
    const toggles = togglesOf(id);
    toggles.forEach(t => t.setAttribute('aria-expanded', 'false'));
    if (focusToggle && toggles[0]) toggles[0].focus({ preventScroll: true });
    if (pop) pop.dispatchEvent(new CustomEvent('popup:close', { bubbles: true, detail: { id } }));
  }

  const toggle = id => (open.includes(id) ? hide(id, { focusToggle: true }) : show(id));

  // A press outside every open popup (and its toggles) closes that popup
  document.addEventListener('pointerdown', e => {
    pressed = false;
    open.slice().forEach(id => {
      const pop = el(id);
      if (!pop || pop.contains(e.target) || togglesOf(id).some(t => t.contains(e.target))) return;
      hide(id);
      pressed = true;
    });
  }, true);

  document.addEventListener('click', e => {
    const closer = e.target.closest && e.target.closest('[data-popup-close]');
    const btn = e.target.closest && e.target.closest('[data-popup-toggle]');
    if (closer) hide(closer.dataset.popupClose, { focusToggle: true });
    else if (btn) toggle(btn.dataset.popupToggle);
  });
  // The click that ends a press has passed by the time the window hears it
  window.addEventListener('click', () => { pressed = false; });

  // Escape closes the popup opened last; the page and any dialog under it never hear it
  window.addEventListener('keydown', e => {
    if (e.key !== 'Escape' || !open.length) return;
    e.stopPropagation();
    hide(open[open.length - 1], { focusToggle: true });
  }, true);

  // Keeps each open popup beside its toggle; a scroll inside a popup is left alone
  let frame = 0;
  const replace = e => {
    if (e && e.target instanceof Element && open.some(id => el(id) && el(id).contains(e.target))) return;
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => open.forEach(id => place(id)));
  };
  window.addEventListener('resize', replace);
  window.addEventListener('scroll', replace, true);
  document.addEventListener('transitionend', replace, true);   // a panel that was sliding in has moved its toggle

  return {
    open: show,
    close: id => hide(id),
    toggle,
    place,
    closeAll: () => open.slice().forEach(id => hide(id)),
    isOpen: id => open.includes(id),
    closedByPress: () => pressed
  };
})();
