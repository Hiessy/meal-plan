/* ============================================================
   UI — draws the planner and handles everything the user does.
   Needs the data/ files, js/planner.js, js/lists.js, js/diets.js,
   js/i18n.js and js/tooltip.js loaded first.

   Buttons carry data-action="…"; one click handler runs them.
   Other layers can follow along through events on document:
     plan:action   { name, el }   a data-action button was used
     plan:week     { n }          another tab is showing: 0 Today, 1–4 the weeks
     plan:rendered { n, why, k }  week n was redrawn: 'shuffle' | 'reset' | 'swap'
     plan:tick     { checked, complete, pill, el }  a saved checkbox (el) changed;
                                  complete: its list just got fully ticked
     plan:modal    { open }       the recipe sheet opened or closed
     plan:lang     { lang }       the language changed
     plan:config   { excluded, experimental }  the recipe choices changed
     plan:panel    { open }       the recipe-choice panel opened or closed
     plan:focus    { n, facet, on, picked }  a balance chip was toggled: its meals are highlighted
     plan:deck     { n, i, dir }  card i of week n's prep deck came to the front (dir -1 back, 1 on)
     plan:vote     { id, v }      a recipe was voted on: 1 liked, -1 not again, 0 vote taken back
   js/fx.js turns these into sounds and motion.
   ============================================================ */
(() => {

/* ============================================================
   Saved state — language, price offset, ticks, votes and menu
   swaps survive a reload (localStorage, this browser only)
   ============================================================ */
const STORE_KEY = 'meal-plan';
const OLD_STORE_KEY = 'meal-plan-2026-05';   // the fixed May plan — language and offset carry over

function readStore() {
  try {
    const saved = localStorage.getItem(STORE_KEY) || localStorage.getItem(OLD_STORE_KEY);
    return JSON.parse(saved) || {};
  }
  catch (e) { return {}; }
}
function saveStore() {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(store));
    localStorage.removeItem(OLD_STORE_KEY);
  }
  catch (e) { /* private mode / storage full — the page still works */ }
}

const store = Object.assign({ ticks: {}, shopOpen: {}, prepOpen: {}, menus: {} }, readStore());
['votes', 'received'].forEach(key => { if (!store[key] || typeof store[key] !== 'object') store[key] = {}; });
delete store.hintOff;   // that hint described the old fixed plan

let lang = store.lang ||
  ((navigator.language || '').toLowerCase().startsWith('es') ? 'es' : 'en');
const t = k => i18n[lang][k];

if (typeof store.offset === 'number') {
  priceConfig.globalOffset = Math.max(-0.5, Math.min(2.0, store.offset));
}

const canHover = window.matchMedia('(hover: hover)').matches;
const isPhone  = window.matchMedia('(max-width: 600px)').matches;
const byId = id => document.getElementById(id);
const esc = s => String(s)
  .replace(/&/g, '&amp;').replace(/"/g, '&quot;')
  .replace(/</g, '&lt;').replace(/>/g, '&gt;');
const fmtPct = f => { const p = Math.round(f * 100); return (p >= 0 ? '+' : '') + p + '%'; };
const money = v => priceConfig.currencySymbol + v.toFixed(2);
const emit = (name, detail = {}) => document.dispatchEvent(new CustomEvent('plan:' + name, { detail }));


/* ============================================================
   Dates — the plan always starts with the current week
   (on Saturday and Sunday, with the coming one). Add
   ?date=2026-12-24 to the address to see another date's plan,
   and &time=19:30 for another time of day.
   ============================================================ */
const addDays  = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const mondayOf = d => addDays(d, -((d.getDay() + 6) % 7));
const isoDate  = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');

const dateParam = /^(\d{4})-(\d{2})-(\d{2})$/.exec(new URLSearchParams(location.search).get('date') || '');
const today = (() => {
  const d = dateParam ? new Date(+dateParam[1], +dateParam[2] - 1, +dateParam[3]) : new Date();
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
})();
const todayIso    = isoDate(today);
const thisMonday  = mondayOf(today);
const firstMonday = [0, 6].includes(today.getDay()) ? addDays(thisMonday, 7) : thisMonday;
// Today counted from that Monday: -2 Saturday, -1 Sunday, 0–4 Monday to Friday
const todayDay = Math.round((today - firstMonday) / 864e5);

// The hour of the day, as a number; ?time=19:30 pretends it is that time
const timeParam = /^(\d{1,2}):(\d{2})$/.exec(new URLSearchParams(location.search).get('time') || '');
function nowHour() {
  if (timeParam) return +timeParam[1] + +timeParam[2] / 60;
  const now = new Date();
  return now.getHours() + now.getMinutes() / 60;
}

const weeks = [0, 1, 2, 3].map(i => {
  const monday = addDays(firstMonday, 7 * i);
  return { n: i + 1, monday, iso: isoDate(monday), num: Planner.weekNumber(monday),
           rel: Math.round((monday - thisMonday) / 6048e5) };
});

function fmtDay(d) {
  const mon = t('monthsShort')[d.getMonth()];
  return lang === 'es' ? `${d.getDate()} ${mon}` : `${mon} ${d.getDate()}`;
}

// "November 16"  /  "16 de noviembre"
const fmtDateLong = d => lang === 'es' ? `${d.getDate()} de ${t('months')[d.getMonth()]}` : `${t('months')[d.getMonth()]} ${d.getDate()}`;

// "Oct 12–16" · "Sep 28–Oct 2"  /  "12–16 oct" · "28 sep–2 oct"
function fmtRangeShort(monday) {
  const fri = addDays(monday, 4);
  if (fri.getMonth() === monday.getMonth()) {
    const mon = t('monthsShort')[monday.getMonth()];
    return lang === 'es' ? `${monday.getDate()}–${fri.getDate()} ${mon}` : `${mon} ${monday.getDate()}–${fri.getDate()}`;
  }
  return fmtDay(monday) + '–' + fmtDay(fri);
}

// "October 12–16, 2026"  /  "12–16 de octubre de 2026"
function fmtRangeLong(monday) {
  const fri = addDays(monday, 4), M = t('months'), es = lang === 'es';
  const day = (d, year) => es
    ? `${d.getDate()} de ${M[d.getMonth()]}${year ? ' de ' + d.getFullYear() : ''}`
    : `${M[d.getMonth()]} ${d.getDate()}${year ? ', ' + d.getFullYear() : ''}`;
  if (fri.getFullYear() !== monday.getFullYear()) return day(monday, true) + ' – ' + day(fri, true);
  if (fri.getMonth() !== monday.getMonth()) return day(monday) + ' – ' + day(fri, true);
  return es ? `${monday.getDate()}–${day(fri, true)}`
            : `${M[monday.getMonth()]} ${monday.getDate()}–${fri.getDate()}, ${fri.getFullYear()}`;
}

// The four weeks on screen: "Oct 12 – Nov 6, 2026"
function fmtPlanRange() {
  const first = weeks[0].monday, last = addDays(weeks[3].monday, 4);
  const year = d => (lang === 'es' ? ' ' : ', ') + d.getFullYear();
  return fmtDay(first) + (first.getFullYear() === last.getFullYear() ? '' : year(first)) +
         ' – ' + fmtDay(last) + year(last);
}

/* ============================================================
   Menus — Planner draws them; a shuffle or swap is saved here
   for that week only
   ============================================================ */
const isoOfWeek = num => isoDate(Planner.mondayOfWeek(num));
// A saved shuffle or swap counts only while it fits the recipe choices and
// the rules (one saved before they changed is drawn again). A menu that
// came by link (store.received) is kept as it was sent.
const savedMenu = iso =>
  (store.received[iso] ? Planner.isMenu(store.menus[iso]) : Planner.fits(store.menus[iso])) ? store.menus[iso] : null;
const menuOf    = num => savedMenu(isoOfWeek(num)) || Planner.baseMenu(num);
// The weeks a shuffle or swap stays away from: three either side, so
// no recipe repeats among the four weeks on screen
const neighbours = num => [-3, -2, -1, 1, 2, 3].map(d => menuOf(num + d));
const newSeed   = () => Math.floor(Math.random() * 4294967296);

function weekMeals(w) {
  return menuOf(w.num).map((id, k) => ({ recipe: Planner.recipe(id), di: Math.floor(k / Planner.SLOTS), k }));
}
const prepTick = (w, key) => `p:${w.iso}:${key}`;
const lowerFirst = text => text.charAt(0).toLowerCase() + text.slice(1);
const mealLabel = m => t('daysShort')[m.di] + ' · ' + t('mealTypes')[m.recipe.type].label;

function shuffleWeek(n) {
  const w = weeks[n - 1];
  store.menus[w.iso] = Planner.shuffleMenu(newSeed(), neighbours(w.num));
  delete store.received[w.iso];
  saveStore();
  Tooltip.hide();
  buildWeek(n);
  emit('rendered', { n, why: 'shuffle' });
  showToast(t('toastShuffled'));
}

function resetWeek(n) {
  delete store.menus[weeks[n - 1].iso];
  delete store.received[weeks[n - 1].iso];
  saveStore();
  Tooltip.hide();
  buildWeek(n);
  emit('rendered', { n, why: 'reset' });
  showToast(t('toastReset'));
}

function swapMeal() {
  if (!modalAt) return;
  const { n, k } = modalAt, w = weeks[n - 1];
  const ids = Planner.swapMeal(menuOf(w.num), k, newSeed(), neighbours(w.num));
  store.menus[w.iso] = ids;
  saveStore();
  buildWeek(n);
  renderModal();
  emit('rendered', { n, why: 'swap', k });
  showToast(t('toastSwapped'));
}

/* ============================================================
   Language
   ============================================================ */
function toggleLang() {
  lang = lang === 'en' ? 'es' : 'en';
  store.lang = lang;
  saveStore();
  applyLang();
}

function applyLang() {
  document.documentElement.lang = lang;
  document.title = t('pageTitle');

  // Static elements with data-i18n
  document.querySelectorAll('[data-i18n]').forEach(el => {
    const key = el.dataset.i18n;
    if (typeof i18n[lang][key] === 'string') el.textContent = i18n[lang][key];
  });

  // Static elements with a tooltip (data-label → icon-only, needs a spoken name too)
  document.querySelectorAll('[data-tip-key]').forEach(el => {
    el.dataset.tip = t(el.dataset.tipKey);
    if ('label' in el.dataset) el.setAttribute('aria-label', el.dataset.tip);
  });

  byId('lang-btn').textContent = t('langBtn');
  byId('header-dates').textContent = t('headerDates')(fmtPlanRange(), Planner.count);

  byId('hint-text').textContent = t(canHover ? 'hintMouse' : 'hintTouch')(Planner.count);
  byId('hint').hidden = !!store.hint2Off;
  buildPlanBar();
  if (draft) renderPanel();

  buildTabs();
  [1,2,3,4].forEach(buildWeek);

  if (modalAt) renderModal();
  Tooltip.refresh();
  emit('lang', { lang });
}

function dismissHint() {
  store.hint2Off = true;
  saveStore();
  Tooltip.hide();
  byId('hint').hidden = true;
}

/* ============================================================
   Navigation — the Today screen (view 0) and the four weeks
   (1–4). The page opens on Today unless the address says #w2.
   ============================================================ */
const viewOf = hash => { const m = /^#(?:w([1-4])|today)$/.exec(hash); return m ? +(m[1] || 0) : null; };
let currentView = viewOf(location.hash) || 0;

function buildTabs() {
  const tab = (n, top, sub, tip, cls = '') =>
    `<button type="button" class="tab-btn${cls}${n === currentView ? ' active' : ''}" aria-current="${n === currentView}"
      data-action="week" data-n="${n}" data-tip="${esc(tip)}">
      <span class="tab-top${top.length > 10 ? ' long' : ''}">${top}</span><span class="tab-sub">${sub}</span>
    </button>`;
  byId('tabs-nav').innerHTML = tab(0, t('todayTab'), fmtDay(today), t('tipTodayTab'), ' tab-today') +
    weeks.map(w => tab(w.n, fmtRangeShort(w.monday), t('relWeek')(w.rel), t('tipTab')(fmtRangeLong(w.monday)))).join('');
  // Five tabs on a phone: the weeks show only their Monday
  weeks.forEach(w => {
    const top = document.querySelector(`.tab-btn[data-n="${w.n}"] .tab-top`);
    top.innerHTML = `<span class="tab-range">${top.textContent}</span><span class="tab-start">${fmtDay(w.monday)}</span>`;
  });
}

function showView(n, initial) {
  byId('today').classList.toggle('active', n === 0);
  weeks.forEach(w => byId('w' + w.n).classList.toggle('active', w.n === n));
  document.querySelectorAll('.tab-btn').forEach((b, i) => {
    b.classList.toggle('active', i === n);
    b.setAttribute('aria-current', i === n);
  });
  document.querySelector('main').dataset.view = n ? 'week' : 'today';
  currentView = n;
  if (initial) return;

  try { history.replaceState(history.state, '', n ? '#w' + n : '#today'); } catch (e) {}

  // The tab bar is sticky — bring the top of the new view back into sight
  const top = document.querySelector('header').offsetHeight;
  if (window.scrollY > top) window.scrollTo(0, top);
  emit('week', { n });
}

window.addEventListener('hashchange', () => {
  if (/^#plan=/.test(location.hash)) return openPlanLink();
  const n = viewOf(location.hash);
  if (n != null && n !== currentView) showView(n);
});

function jumpToday() {
  const el = document.querySelector('.week-section.active .day-col.today');
  if (el) el.scrollIntoView({ block: 'start' });
}

// From the Today screen to this week's prep or shopping list, opened
function goTo(part) {
  showView(1);
  const open = part === 'prep' ? !byId('prep-list-1').hidden : byId('shop-body-1').classList.contains('open');
  if (!open) (part === 'prep' ? togglePrep : toggleShopping)(1);
  byId(part === 'prep' ? 'prep-toggle-1' : 'shop-toggle-1').scrollIntoView({ block: 'start' });
  window.scrollBy(0, -(byId('tabs-nav').offsetHeight + 8));
}

/* ============================================================
   Recipe sheet — previous / next through the week, swap
   ============================================================ */
const modalEl = byId('modal');
let modalAt = null;     // { n, k } — week tab and slot (0–19) in its menu
let lastFocus = null;

function openModal(n, k) {
  const wasOpen = !!modalAt;
  modalAt = { n, k };
  renderModal();
  if (wasOpen) return;

  lastFocus = document.activeElement;
  Tooltip.hide();
  modalEl.classList.add('open');
  document.body.classList.add('modal-open');
  // A history entry lets the phone's Back button close the recipe
  try { history.pushState({ modal: true }, ''); } catch (e) {}
  byId('m-close').focus({ preventScroll: true });
  emit('modal', { open: true });
}

function renderModal() {
  const w = weeks[modalAt.n - 1];
  const meals = weekMeals(w);
  const { recipe: d, di } = meals[modalAt.k];
  const mt = t('mealTypes')[d.type];

  byId('m-name').textContent = d.name[lang];
  byId('m-meta').innerHTML =
    `<span class="meal-badge badge-${d.type}">${mt.icon} ${mt.label}</span>` + marksHtml(d, true) +
    `<span class="m-when">${t('days')[di]} · ${fmtDay(addDays(w.monday, di))}</span>`;

  const swapBtn = byId('m-swap');
  swapBtn.innerHTML = `<span class="ico">🔄</span> ${t('swap')}`;
  swapBtn.dataset.tip = t('tipSwap')[d.type];
  byId('m-votes').innerHTML = voteButtons(d);

  // Each line: what the ingredient is, then what to use instead, if there is one
  byId('m-ing').innerHTML = d.ing[lang].map((line, i) => {
    const en = d.ing.en[i] || '', alt = Lists.substitute(en, lang), info = Lists.info(en, lang);
    const tip = [info, alt && '⇄ ' + t('orUse') + ': ' + alt].filter(Boolean).join('\n');
    if (!tip) return `<li><label class="check"><input type="checkbox"><span>${line}</span></label></li>`;
    return `<li><label class="check ${alt ? 'has-alt' : 'has-tip'}" data-tip="${esc(tip)}"><input type="checkbox">` +
      `<span>${line}${alt ? ` <span class="alt-mark" aria-hidden="true">⇄</span><span class="sr-only">(${t('orUse')}: ${alt})</span>` : ''}</span></label></li>`;
  }).join('');
  byId('m-steps').innerHTML = d.steps[lang].map(s => t('kidTip').test(s)
    ? `<li class="kid-tip">👶 <strong>${t('kidTipLabel')}</strong> ${s.replace(t('kidTip'), '')}</li>`
    : `<li>${s}</li>`).join('');

  const tip = d.tip && d.tip[lang];
  const tipEl = byId('m-tip');
  tipEl.textContent = tip ? '💚 ' + tip : '';
  tipEl.hidden = !tip;

  // For the picked ages: how to serve it; for the picked blood types: that it fits
  const { ages, blood } = store.filters;
  const notes = ageGroups.filter(g => ages.includes(g.id)).map(g => `👶 <strong>${t('ageFor')(g.name[lang])}</strong> ${g.how[lang]}`);
  if (blood.length) notes.push(`🩸 ${t('suitsBlood')(blood.map(b => bloodTypes[b].name[lang]).join(', '))}`);
  const dietEl = byId('m-diet');
  dietEl.innerHTML = notes.map(n => `<p>${n}</p>`).join('');
  dietEl.hidden = !notes.length;

  [['m-prev', -1], ['m-next', 1]].forEach(([id, delta]) => {
    const btn = byId(id);
    const other = meals[modalAt.k + delta];
    btn.disabled = !other;
    if (other) btn.dataset.tip = mealLabel(other) + ': ' + other.recipe.name[lang];
    else delete btn.dataset.tip;
  });
  byId('m-pos').textContent = (modalAt.k + 1) + ' / ' + meals.length;
  byId('m-body').scrollTop = 0;
}

function stepModal(delta) {
  if (!modalAt || modalAt.k + delta < 0 || modalAt.k + delta >= 5 * Planner.SLOTS) return;
  modalAt.k += delta;
  Tooltip.hide();
  renderModal();
}

function closeModal() {
  if (history.state && history.state.modal) history.back();   // → popstate → hideModal
  else hideModal();
}

function hideModal() {
  if (!modalAt) return;
  modalAt = null;
  modalEl.classList.remove('open');
  document.body.classList.remove('modal-open');
  if (lastFocus && lastFocus.isConnected) lastFocus.focus({ preventScroll: true });
  emit('modal', { open: false });
}

window.addEventListener('popstate', hideModal);
modalEl.addEventListener('click', e => { if (e.target === modalEl) closeModal(); });

document.addEventListener('keydown', e => {
  if (e.key === 'Escape') {
    Tooltip.hide();
    if (draft) run('close-panel', byId('p-close'));
    else if (modalAt) run('close', byId('m-close'));
    return;
  }
  const deck = !modalAt && e.target.closest && e.target.closest('.deck, .deck-nav');
  const turn = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[e.key];
  if (deck && turn) {
    e.preventDefault();
    return turnDeck(+deck.closest('.week-section').id.slice(1), { step: turn });
  }
  if (!modalAt) return;
  if (e.key === 'ArrowLeft' && !byId('m-prev').disabled) run('step', byId('m-prev'));
  else if (e.key === 'ArrowRight' && !byId('m-next').disabled) run('step', byId('m-next'));
  else if (e.key === 'Tab') {
    // Keep keyboard focus inside the open recipe
    const items = [...modalEl.querySelectorAll('button:not(:disabled), input')];
    const first = items[0], last = items[items.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  }
});

/* ============================================================
   Ticks — Sunday prep tasks (p:{monday}:{task}) and shopping rows
   (s:{monday}:{ingredient}) share one saved map
   ============================================================ */
document.addEventListener('change', e => {
  const input = e.target;
  if (!input.dataset) return;
  if (input.dataset.pref === 'experimental') return setExperimental(input.checked);
  if (input.dataset.filter === 'ai' && draftFilters) return setFilter('ai', input.checked);
  if (input.dataset.pick && draft) {
    if (input.checked) draft.delete(input.dataset.pick); else draft.add(input.dataset.pick);
    return updatePanelCounts();
  }
  const key = input.dataset.tick;
  if (!key) return;
  if (input.checked) store.ticks[key] = 1;
  else delete store.ticks[key];
  saveStore();
  // the Sunday checklist shows in the rolodex and on the Today screen
  document.querySelectorAll('input[data-tick]').forEach(other => { if (other.dataset.tick === key) other.checked = input.checked; });
  const w = weeks.find(x => key.startsWith(key[0] + ':' + x.iso + ':'));
  if (!w) return;
  const done = updateProgress(w.n);
  const list = key[0] === 'p' ? 'prep' : 'shop';
  emit('tick', { checked: input.checked, complete: input.checked && done[list], pill: byId(`${list}-count-${w.n}`), el: input });
});

function setPill(id, done, total) {
  const el = byId(id);
  if (!el) return;
  el.textContent = done === total ? '✓ ' + t('allDone') : done + ' / ' + total;
  el.classList.toggle('done', done === total);
}

// Updates the counters and "still to buy"; → which lists are fully ticked
function updateProgress(n) {
  const { w, rows, portions } = weekData[n];
  const tasks = [...new Set(portions.filter(p => p.store !== 'fresh').map(p => prepTick(w, p.key)))];
  const prepDone = tasks.filter(key => store.ticks[key]).length;
  setPill(`prep-count-${n}`, prepDone, tasks.length);

  let done = 0, left = 0;
  rows.forEach(row => {
    if (store.ticks[`s:${w.iso}:${row.key}`]) done++;
    else left += Lists.price(row, priceConfig.globalOffset) || 0;
  });
  setPill(`shop-count-${n}`, done, rows.length);

  const leftEl = byId(`shop-left-${n}`);
  if (leftEl) {
    leftEl.hidden = done === 0;
    leftEl.querySelector('strong').textContent = '~' + money(left);
  }
  if (n === 1) todayCounts(prepDone, tasks.length, rows.length - done);
  return { prep: prepDone === tasks.length, shop: done === rows.length };
}

/* ============================================================
   Prep & Shopping Toggles
   ============================================================ */
function togglePrep(n) {
  const list = byId(`prep-list-${n}`);
  list.hidden = !list.hidden;
  const toggle = byId(`prep-toggle-${n}`);
  toggle.classList.toggle('open', !list.hidden);
  toggle.setAttribute('aria-expanded', !list.hidden);
  store.prepOpen[n] = !list.hidden;
  saveStore();
}

/* ============================================================
   Prep deck — a rolodex: the prep cards turn on a rod, one per prep
   day. p is where the deck stands (card index, a fraction while it
   moves) and each card sits at d = its index − p, wrapped round the
   loop: 0 in front, 1, 2… standing behind, between −1 and 0 flipping
   forward over the rod. A drag turns it with the pointer; a flick
   keeps it spinning until friction and a spring settle it on a card.
   It opens on today's card. With reduced motion it jumps instead.
   ============================================================ */
const decks  = {};      // n → { p, v, target, coast, raf, cards, front }
const deckAt = {};      // n → the card in front, kept across redraws
const still  = window.matchMedia('(prefers-reduced-motion: reduce)');
const wrapIn = (x, len) => ((x % len) + len) % len;

// The first card whose day is today or later; the last when all are past
function todayCard(n) {
  const { w, deck } = weekData[n];
  const i = deck.findIndex(day => isoDate(addDays(w.monday, day)) >= todayIso);
  return i < 0 ? deck.length - 1 : i;
}

// Puts every card where p says
function placeDeck(n) {
  const k = decks[n], len = k.cards.length;
  k.cards.forEach((card, i) => {
    const d = len > 1 ? wrapIn(i - k.p + 1, len) - 1 : i - k.p;
    card.style.setProperty('--d', d.toFixed(3));
    card.style.zIndex = d < 0 ? 200 : 100 - Math.round(d * 10);
    card.classList.toggle('far', d > 3.6);
    const front = Math.abs(d) < .5;
    card.classList.toggle('focus', front);
    card.setAttribute('aria-hidden', String(!front));
    card.querySelectorAll('input').forEach(input => { input.tabIndex = front ? 0 : -1; });
  });
  const front = wrapIn(Math.round(k.p), len);
  if (front !== k.front) {
    if (k.front != null) emit('deck', { n, i: front, dir: Math.sign(k.v || 1) });
    k.front = front;
    deckAt[n] = front;
    byId('deck-count-' + n).textContent = `${front + 1} / ${len}`;
  }
}

// Runs the deck until it rests on a card: coasting after a flick, then a
// spring onto `target`
function runDeck(n) {
  const k = decks[n];
  if (still.matches) {
    k.p = Math.round(k.coast ? k.p + Math.sign(k.v) : k.target);
    k.v = 0; k.coast = false;
    return placeDeck(n);
  }
  if (k.raf) return;
  let last = performance.now();
  const frame = now => {
    const dt = Math.min(.04, (now - last) / 1000);
    last = now;
    if (k.coast) {
      k.p += k.v * dt;
      k.v *= Math.exp(-dt * 2.2);                    // friction
      if (Math.abs(k.v) < 3) { k.coast = false; k.target = Math.round(k.p + k.v * .25); }
    } else {
      k.v += (180 * (k.target - k.p) - 25 * k.v) * dt;   // spring, nearly critically damped
      k.p += k.v * dt;
      if (Math.abs(k.target - k.p) < .002 && Math.abs(k.v) < .02) {
        k.p = k.target = wrapIn(k.target, k.cards.length);
        k.v = 0;
        k.raf = 0;
        return placeDeck(n);
      }
    }
    placeDeck(n);
    k.raf = requestAnimationFrame(frame);
  };
  k.raf = requestAnimationFrame(frame);
}

// Turns the deck by `step` cards, or to card `to` the short way round
function turnDeck(n, { step, to }) {
  const k = decks[n];
  if (!k) return;
  const len = k.cards.length, from = k.coast ? Math.round(k.p) : k.target;
  k.coast = false;
  if (to != null) {
    let delta = wrapIn(to - from, len);
    if (delta > len / 2) delta -= len;
    k.target = from + delta;
  } else k.target = from + step;
  runDeck(n);
}

function startDeck(n) {
  const el = byId('deck-' + n);
  if (!el) { delete decks[n]; return; }
  const old = decks[n];
  if (old && old.raf) cancelAnimationFrame(old.raf);
  const at = n in deckAt ? Math.min(deckAt[n], weekData[n].deck.length - 1) : todayCard(n);
  decks[n] = { p: at, v: 0, target: at, coast: false, raf: 0, cards: [...el.querySelectorAll('.pcard')], front: null };
  placeDeck(n);
}

// Dragging: the deck follows the pointer (sideways, or up and down with a
// mouse); letting go fast flicks it. The click that ends a drag is dropped
// so no checkbox flips by accident.
let drag = null, dropClick = false;
document.addEventListener('pointerdown', e => {
  const el = e.target.closest && e.target.closest('.deck');
  if (!el || e.button > 0 || !decks[+el.dataset.n]) return;
  drag = { el, n: +el.dataset.n, x: e.clientX, y: e.clientY, id: e.pointerId, axis: null, samples: [] };
});
document.addEventListener('pointermove', e => {
  if (!drag || e.pointerId !== drag.id) return;
  const k = decks[drag.n], dx = e.clientX - drag.x, dy = e.clientY - drag.y;
  if (!drag.axis) {
    if (Math.hypot(dx, dy) < 8) return;
    drag.axis = Math.abs(dx) >= Math.abs(dy) ? 'x' : 'y';
    if (drag.axis === 'y' && e.pointerType === 'touch') { drag = null; return; }   // let the page scroll
    if (k.raf) { cancelAnimationFrame(k.raf); k.raf = 0; }
    k.coast = false;
    drag.p0 = k.p;
    try { drag.el.setPointerCapture(e.pointerId); } catch (err) {}
  }
  const box = drag.el.querySelector('.pcard.focus') || drag.el;
  k.p = drag.p0 + (drag.axis === 'x' ? -dx / (box.offsetWidth * .55) : dy / (box.offsetHeight * .6));
  drag.samples.push({ t: e.timeStamp, p: k.p });
  drag.samples = drag.samples.filter(s => e.timeStamp - s.t < 120);
  k.v = 0;
  placeDeck(drag.n);
});
function endDrag(e) {
  if (!drag || e.pointerId !== drag.id) return;
  const { n, axis, samples } = drag, k = decks[n];
  drag = null;
  if (!axis) return;
  const first = samples[0], lastS = samples[samples.length - 1];
  const v = first && lastS && lastS.t > first.t ? (lastS.p - first.p) / ((lastS.t - first.t) / 1000) : 0;
  k.v = Math.max(-24, Math.min(24, v));
  if (Math.abs(k.v) > 3) k.coast = true;
  else { k.coast = false; k.target = Math.round(k.p + k.v * .15); }
  runDeck(n);
  dropClick = true;
  setTimeout(() => { dropClick = false; }, 80);
}
document.addEventListener('pointerup', endDrag);
document.addEventListener('pointercancel', endDrag);
document.addEventListener('click', e => {
  if (dropClick) { e.preventDefault(); e.stopPropagation(); dropClick = false; }
}, true);

function toggleShopping(n) {
  const open = byId(`shop-body-${n}`).classList.toggle('open');
  const toggle = byId(`shop-toggle-${n}`);
  toggle.classList.toggle('open', open);
  toggle.setAttribute('aria-expanded', open);
  store.shopOpen[n] = open;
  saveStore();
}

/* ============================================================
   Price offset control
   ============================================================ */
function changeOffset(delta) {
  priceConfig.globalOffset = +(
    Math.max(-0.5, Math.min(2.0, priceConfig.globalOffset + delta / 100)).toFixed(2)
  );
  store.offset = priceConfig.globalOffset;
  saveStore();
  document.querySelectorAll('.offset-value').forEach(el => {
    el.textContent = fmtPct(priceConfig.globalOffset);
  });
  // Refresh all shopping lists with new prices
  [1,2,3,4].forEach(n => {
    const el = byId(`shop-list-${n}`);
    if (el) el.innerHTML = buildShopList(n);
    updateProgress(n);
  });
}

/* ============================================================
   Shopping list actions — copy / share / clear
   ============================================================ */
const sortedRows = (rows, cat) => rows.filter(row => row.cat === cat)
  .sort((a, b) => Lists.name(a, lang).localeCompare(Lists.name(b, lang), lang));

function amountText(row) {
  const a = Lists.amount(row, lang);
  return a.text + (a.partial ? ' + ' + t('more') : '');
}

function listText(n) {
  const { w, rows } = weekData[n];
  const shopCats = t('shopCats');
  const lines = [];
  shopCategories.forEach(cat => {
    const left = sortedRows(rows, cat).filter(row => !store.ticks[`s:${w.iso}:${row.key}`]);
    if (left.length) lines.push('', (shopCats[cat] || cat).toUpperCase(), ...left.map(row => {
      const amount = amountText(row);
      return '☐ ' + Lists.name(row, lang) + (amount ? ' — ' + amount : '');
    }));
  });
  if (!lines.length) return '';
  return `🛒 ${t('shopping')} — ${t('relWeek')(w.rel)} (${fmtRangeShort(w.monday)})\n` + lines.join('\n');
}

// Copies text and says so with the toast `doneKey`
function copyText(text, doneKey) {
  const fallback = () => {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.cssText = 'position:fixed;opacity:0';
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch (e) {}
    ta.remove();
    showToast(t(ok ? doneKey : 'toastCopyFail'));
  };
  if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(text).then(() => showToast(t(doneKey)), fallback);
  else fallback();
}

function copyList(n) {
  const text = listText(n);
  if (!text) return showToast(t('toastNothing'));
  copyText(text, 'toastCopied');
}

function shareList(n) {
  const text = listText(n);
  if (!text) return showToast(t('toastNothing'));
  navigator.share({ title: t('shopping'), text }).catch(() => {});
}

function clearTicks(n) {
  const prefix = `s:${weeks[n - 1].iso}:`;
  Object.keys(store.ticks).forEach(k => { if (k.startsWith(prefix)) delete store.ticks[k]; });
  saveStore();
  document.querySelectorAll(`#shop-list-${n} input[data-tick]`).forEach(cb => { cb.checked = false; });
  updateProgress(n);
  showToast(t('toastCleared'));
}

let toastTimer = null;
function showToast(msg) {
  const el = byId('toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2600);
}

/* ============================================================
   Week pieces
   ============================================================ */
const tool = (action, icon, label, tipKey, n) =>
  `<button type="button" class="tool-btn" data-action="${action}"${n ? ` data-n="${n}"` : ''}
    data-tip="${esc(t(tipKey))}"><span class="ico">${icon}</span> ${t(label)}</button>`;

// Price control + copy / share / clear (built once per render)
function buildShopTools(n) {
  return `<div class="shop-tools">
    <div class="price-adjust">
      <span class="price-bar-label">${t('offsetLabel')}</span>
      <button type="button" class="info-btn" data-tip="${esc(t('tipOffsetInfo'))}" aria-label="${esc(t('tipOffsetInfo'))}">i</button>
      <div class="offset-controls">
        <button type="button" class="offset-btn" data-action="offset" data-delta="-5" data-tip="${esc(t('tipOffsetDown'))}" aria-label="${esc(t('tipOffsetDown'))}">−</button>
        <span class="offset-value">${fmtPct(priceConfig.globalOffset)}</span>
        <button type="button" class="offset-btn" data-action="offset" data-delta="5" data-tip="${esc(t('tipOffsetUp'))}" aria-label="${esc(t('tipOffsetUp'))}">+</button>
      </div>
      <span class="price-disclaimer">${t('priceDisclaimer')}</span>
    </div>
    <div class="shop-actions">
      ${tool('copy', '📋', 'copyList', 'tipCopy', n)}
      ${navigator.share ? tool('share', '📤', 'shareList', 'tipShare', n) : ''}
      ${tool('clear', '↺', 'clearTicks', 'tipClear', n)}
    </div>
  </div>`;
}

// Rows, subtotals and totals (rebuilt when the price offset changes)
function buildShopList(n) {
  const { w, rows } = weekData[n];
  const shopCats  = t('shopCats');
  const offset    = priceConfig.globalOffset;
  const globalPct = fmtPct(offset);
  let grandTotal  = 0;

  const shopHtml = shopCategories.map(cat => {
    const catRows = sortedRows(rows, cat);
    if (!catRows.length) return '';
    let catTotal = 0;

    const itemsHtml = catRows.map(row => {
      const key = `s:${w.iso}:${row.key}`;
      const price = Lists.price(row, offset);
      const amount = amountText(row);
      const meals = Lists.mealsOf(row);
      const kind = Lists.kind(row);

      const detail = row.lines.map(l => mealLabel(l.meal) + ': ' + l[lang]);
      const info = Lists.info(row, lang);
      if (info) detail.unshift(info);
      if (row.entry && row.entry.note) detail.push('ℹ️ ' + row.entry.note[lang]);
      if (kind === 'staple') detail.push(t('tipStaple'));
      const alt = Lists.substitute(row, lang);
      if (alt) detail.push('⇄ ' + t('orUse') + ': ' + alt);

      let priceSpan = '';
      if (price != null) {
        catTotal   += price;
        grandTotal += price;
        priceSpan = `<span class="item-price" data-tip="${esc(t('tipPrice')(row.lines.length, globalPct))}">~${money(price)}</span>`;
      }
      const tags = (kind === 'staple' ? `<span class="item-tag">${t('tagStaple')}</span>` : '') +
                   (Lists.isOptional(row, lang) ? `<span class="item-tag">${t('tagOptional')}</span>` : '');
      return `<li><label class="check">
        <input type="checkbox" data-tick="${esc(key)}"${store.ticks[key] ? ' checked' : ''}>
        <span class="item-main" data-tip="${esc(detail.join('\n'))}">
          <span class="item-name">${Lists.name(row, lang)}${alt ? ' <span class="alt-mark" aria-hidden="true">⇄</span>' : ''}</span>${amount ? ` <span class="item-amount">${amount}</span>` : ''}${tags}
          <span class="item-meals">${meals.length > 2 ? t('inMeals')(meals.length) : meals.map(mealLabel).join(', ')}</span>
        </span>${priceSpan}
      </label></li>`;
    }).join('');

    const subtotalHtml = catTotal
      ? `<p class="cat-subtotal">${t('catSubtotal')}: ~${money(catTotal)}</p>`
      : '';

    return `<div class="shop-cat" data-cat="${esc(cat)}">
      <h4>${shopCats[cat] || cat}</h4>
      <ul>${itemsHtml}</ul>
      ${subtotalHtml}
    </div>`;
  }).join('');

  const totalHtml = grandTotal
    ? `<div class="week-total">
        <div data-tip="${esc(t('tipTotal'))}">
          <span>${t('estimatedTotal')}</span>
          <strong>~${money(grandTotal)}</strong>
        </div>
        <div class="week-left" id="shop-left-${n}" data-tip="${esc(t('tipLeft'))}" hidden>
          <span>${t('leftToBuy')}</span>
          <strong></strong>
        </div>
       </div>`
    : '';

  return `<div class="shop-grid">${shopHtml}</div>${totalHtml}`;
}

// The week's mix at a glance: breakfasts | proteins of lunches & dinners | snacks.
// Each chip is a toggle that highlights its meals (they carry data-facets).
const BREAKFAST_ICONS = { egg: '🍳', grain: '🥣', dairy: '🥛', fruit: '🍓' };
const PROTEIN_ICONS   = { fish: '🐟', poultry: '🍗', beef: '🥩', pork: '🐖', plant: '🌱', egg: '🥚' };
const GROUP_ICONS     = { fruit: '🍎', dairy: '🧀', veg: '🥕', grain: '🌾' };

// "breakfast:egg", "protein:fish", "group:fruit", plus "exp" for experimental recipes
const facetsOf = r => [
  r.type === 'breakfast' ? 'breakfast:' + r.group : r.type === 'snack' ? 'group:' + r.group : 'protein:' + r.protein,
  r.experimental ? 'exp' : ''
].filter(Boolean).join(' ');

function buildBalance(meals, n) {
  const s = Planner.summary(meals.map(m => m.recipe.id)), R = Planner.RULES;
  const range = ([lo, hi]) => lo === hi ? String(lo) : `${lo}–${hi}`;
  const chip = (facet, inner, text, cls = '') =>
    `<button type="button" class="chip${cls}" data-action="facet" data-n="${n}" data-facet="${facet}" aria-pressed="false"
      aria-label="${esc(text)}" data-tip="${esc(t('tipChip')(text))}">${inner}</button>`;
  const chips = (counts, icons, names, prefix) => Object.keys(icons).filter(k => counts[k]).map(k => {
    const text = `${icons[k]} ${names[k]} ×${counts[k]}`;
    return { text, html: chip(prefix + k, `${icons[k]} ${counts[k]}`, text) };
  });
  const groups = [
    chips(s.breakfast, BREAKFAST_ICONS, t('breakfastNames'), 'breakfast:'),
    chips(s.protein, PROTEIN_ICONS, t('proteinNames'), 'protein:'),
    chips(s.group, GROUP_ICONS, t('groupNames'), 'group:')
  ];
  const tip = t('tipBalance')(...groups.map(g => g.map(c => c.text).join(', ')), {
    egg: range(R.breakfasts.group.egg), fish: range(R.mains.protein.fish), plant: R.mains.protein.plant[0],
    red: R.mains.redMeat[1], fruit: range(R.snacks.group.fruit)
  });
  if (s.experimental) {
    groups.push([{ html: chip('exp', `${FLASK} ${s.experimental}`, `${t('experimental')} ×${s.experimental}`, ' chip-exp') }]);
  }
  const expLine = s.experimental ? '\n' + t('experimentalCount')(s.experimental, R.experimental[1]) : '';
  return `<div class="balance" data-tip="${esc(tip + expLine)}">
    <span class="balance-label">⚖️ ${t('balance')}</span>
    ${groups.map(g => g.map(c => c.html).join('')).join('<span class="balance-sep" aria-hidden="true"></span>')}
    <button type="button" class="chip chip-clear" data-action="facet" data-n="${n}" data-facet=""
      data-tip="${esc(t('tipClearFocus'))}" hidden>✕ ${t('clearFocus')}</button>
  </div>`;
}

/* ── Highlighting the meals behind the picked chips ── */
const focus = {};            // week tab → the facets picked in its balance bar

function applyFocus(n) {
  const section = byId('w' + n);
  const picked = focus[n] || (focus[n] = new Set());
  const chips = [...section.querySelectorAll('.balance [data-facet]')];
  const shown = new Set(chips.map(el => el.dataset.facet));
  picked.forEach(f => { if (!shown.has(f)) picked.delete(f); });     // a shuffle took that chip away
  chips.forEach(el => { if (el.dataset.facet) el.setAttribute('aria-pressed', picked.has(el.dataset.facet)); });
  section.querySelector('.chip-clear').hidden = !picked.size;
  section.classList.toggle('focusing', picked.size > 0);
  section.querySelectorAll('.meal-slot').forEach(el =>
    el.classList.toggle('hl', el.dataset.facets.split(' ').some(f => picked.has(f))));
}

function toggleFacet(n, facet) {
  const picked = focus[n] || (focus[n] = new Set());
  const on = !!facet && !picked.has(facet);
  if (!facet) picked.clear();
  else if (on) picked.add(facet);
  else picked.delete(facet);
  applyFocus(n);
  emit('focus', { n, facet, on, picked: [...picked] });
}

/* ============================================================
   Recipe choices — which recipes the random menu may use.
   Saved on this device; Planner draws again when they change.
   ============================================================ */
const recipeIds = new Set(recipes.map(r => r.id));
store.excluded = (Array.isArray(store.excluded) ? store.excluded : []).filter(id => recipeIds.has(id));
if (typeof store.useExperimental !== 'boolean') store.useExperimental = true;

// Votes: recipe id → { v: 1 liked | -1 not again, from: the first week number it counts in }
Object.keys(store.votes).forEach(id => {
  const vote = store.votes[id];
  if (!recipeIds.has(id) || !vote || Math.abs(vote.v) !== 1 || typeof vote.from !== 'number') delete store.votes[id];
});
const voteOf = id => store.votes[id] ? store.votes[id].v : 0;
const votesOf = v => Object.fromEntries(Object.keys(store.votes).filter(id => store.votes[id].v === v).map(id => [id, store.votes[id].from]));

// Filters: countries ([] = home, ['*'] = all), AI-created recipes on or off,
// blood types and ages (data/diets.js) the recipes must all suit
const DIETS = ['meatFree', 'vegan', 'glutenFree'];
const FILTERS = () => ({ countries: [], ai: true, blood: [], ages: [], diet: [] });
const cleanFilters = f => {
  const d = FILTERS(), list = (v, ok) => Array.isArray(v) ? v.filter(ok) : [];
  return {
    countries: list(f && f.countries, c => c === '*' || countries[c]),
    ai: f && typeof f.ai === 'boolean' ? f.ai : d.ai,
    blood: list(f && f.blood, b => bloodTypes[b]),
    ages: list(f && f.ages, id => ageGroups.some(g => g.id === id)),
    diet: list(f && f.diet, key => DIETS.includes(key))
  };
};
store.filters = cleanFilters(store.filters);

// Home: the country this device's time zone (or language) points to, if it
// has enough recipes to fill a week; Argentina otherwise. ?home=XX tries another.
const home = (() => {
  let code = null;
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
    const hit = Object.keys(timeZoneCountry).filter(k => tz.startsWith(k)).sort((a, b) => b.length - a.length)[0];
    if (hit) code = timeZoneCountry[hit];
  } catch (e) {}
  if (!code) {
    const m = /-([A-Za-z]{2})\b/.exec(navigator.language || '');
    if (m && countries[m[1].toUpperCase()]) code = m[1].toUpperCase();
  }
  const asked = (new URLSearchParams(location.search).get('home') || '').toUpperCase();
  if (countries[asked]) code = asked;
  const enough = c => Planner.TYPES.every(type => recipes.filter(r => r.country === c && r.type === type).length >= 8);
  return { code: code && enough(code) ? code : 'AR', detected: code };
})();

function passes(r, f) {
  if (r.ai) { if (!f.ai) return false; }
  else if (!f.countries.includes('*') && !(f.countries.length ? f.countries : [home.code]).includes(r.country)) return false;
  return Diets.fits(r, f);
}

const configurePlanner = () => Planner.configure({
  exclude: store.excluded, experimental: store.useExperimental, allow: r => passes(r, store.filters),
  liked: votesOf(1), disliked: votesOf(-1)
});
configurePlanner();

const usable = (r, excluded, f = store.filters) => !excluded.has(r.id) && (store.useExperimental || !r.experimental) && passes(r, f);
const usableCount = (excluded, type, f = store.filters) =>
  recipes.filter(r => (!type || r.type === type) && usable(r, excluded, f)).length;
const MIN_PER_TYPE = 5;

// Flag emoji where the system draws them (not on Windows); the country code otherwise
const flagsDrawn = (() => {
  try {
    const c = document.createElement('canvas');
    c.width = c.height = 20;
    const x = c.getContext('2d');
    x.font = '16px sans-serif';
    x.fillText('\u{1F1E6}\u{1F1F7}', 0, 16);
    const d = x.getImageData(0, 0, 20, 20).data;
    for (let i = 0; i < d.length; i += 4) if (d[i + 3] && Math.abs(d[i] - d[i + 2]) > 40) return true;
  } catch (e) {}
  return false;
})();
const flagOf = code => flagsDrawn
  ? `<span class="flag" aria-hidden="true">${String.fromCodePoint(...[...code].map(ch => 0x1F1A5 + ch.charCodeAt(0)))}</span>`
  : `<span class="flag-code" aria-hidden="true">${code}</span>`;
const countryName = code => countries[code] ? countries[code][lang] : code;
const originText = r => r.ai ? '✨ ' + t('aiBadge') : t('origin')(countryName(r.country));
const originHtml = (r, named) => r.ai
  ? `<span class="ai-mark" title="${esc(t('aiBadge'))}">✨${named ? ' ' + t('aiBadge') : ''}</span>`
  : `<span class="origin" title="${esc(countryName(r.country))}">${flagOf(r.country)}${named ? ' ' + countryName(r.country) : ''}</span>`;

// "🇦🇷 · ✨ · 🩸 O, A · 👶 12–23 m" for the plan bar
function filterSummary(f) {
  const parts = [];
  if (f.countries.includes('*')) parts.push('🌍');
  else (f.countries.length ? f.countries : [home.code]).slice(0, 3).forEach(c => parts.push(flagOf(c)));
  if (f.countries.length > 3 && !f.countries.includes('*')) parts.push('+' + (f.countries.length - 3));
  if (f.ai && recipes.some(r => r.ai)) parts.push('✨');
  if (f.blood.length) parts.push('🩸 ' + f.blood.map(b => bloodTypes[b].name[lang]).join(', '));
  if (f.ages.length) parts.push('👶 ' + ageGroups.find(g => f.ages.includes(g.id)).name[lang]);
  if (f.diet.length) parts.push(f.diet.map(key => DIET_ICON[key]).join(''));
  return parts.join(' · ');
}

// Small pixel icons in the flask's style: a row of characters per line,
// one colour per character (ink)
function pixelIcon(rows, ink, cls) {
  const w = rows[0].length, h = rows.length;
  let rects = '';
  rows.forEach((row, y) => [...row].forEach((ch, x) => {
    if (ch !== '.') rects += `<rect x="${x}" y="${y}" width="1" height="1" fill="${ink[ch]}"/>`;
  }));
  return `<svg class="px-icon ${cls}" viewBox="0 0 ${w} ${h}" style="width:${(w / h).toFixed(3)}em" aria-hidden="true" ` +
    `shape-rendering="crispEdges">${rects}</svg>`;
}
const DROP = pixelIcon(['...k...', '..krk..', '..krk..', '.krrrk.', 'krwrrrk', 'krwrrrk', 'krrrrrk', '.krrrk.', '..kkk..'],
  { k: '#7f1d1d', r: '#dc2626', w: '#fca5a5' }, 'ic-drop');
const SPROUT = pixelIcon(['gg.....gg', 'glg...glg', 'gllg.gllg', '.gllgllg.', '..ggsgg..', '....s....', '....s....',
  '..bbbbb..', '.bbbbbbb.'], { g: '#166534', l: '#4ade80', s: '#15803d', b: '#92400e' }, 'ic-sprout');
// "No" signs: a red ring and bar over a drumstick, and over an ear of wheat
const NO_MEAT = pixelIcon([
  '...rrrrr...',
  '..rr...rr..',
  '.rr..mm..r.',
  'r..rmmmm..r',
  'r..mrmmm..r',
  'r..mmrmm..r',
  'r...mmr...r',
  'r....b.r..r',
  '.r...b..rr.',
  '..rr...rr..',
  '...rrrrr...'], { r: '#dc2626', m: '#b45309', b: '#a8a29e' }, 'ic-no-meat');
const NO_GLUTEN = pixelIcon([
  '...rrrrr...',
  '..rr.y.rr..',
  '.rr.yky..r.',
  'r..ryky...r',
  'r...rky...r',
  'r...yry...r',
  'r...ykr...r',
  'r....k.r..r',
  '.r...k..rr.',
  '..rr...rr..',
  '...rrrrr...'], { r: '#dc2626', y: '#ca8a04', k: '#854d0e' }, 'ic-no-gluten');

const DIET_ICON = { meatFree: NO_MEAT, vegan: SPROUT, glutenFree: NO_GLUTEN };
const STORE_ICON = { fridge: '🧊', pantry: '🫙', freezer: '❄️', fresh: '🔪' };

// The marks right of a meal's type: experimental flask, where it comes
// from, the blood types it suits, meat-free or vegan, and gluten-free.
// `named` adds their names (the recipe sheet).
function marksHtml(r, named) {
  const m = Diets.marks(r), blood = Diets.bloodFor(r).map(type => bloodTypes[type].name[lang]);
  const mark = (cls, tip, icon) => `<span class="mark ${cls}" data-tip="${esc(tip)}" aria-label="${esc(tip)}">${icon}` +
    `${named ? `<span class="mark-text">${esc(tip)}</span>` : ''}</span>`;
  return [
    r.experimental && mark('exp-badge', named ? t('experimental') : t('tipExperimental'), FLASK),
    mark('mark-origin', named ? (r.ai ? t('aiBadge') : countryName(r.country)) : originText(r), r.ai ? '✨' : flagOf(r.country)),
    blood.length && mark('mark-blood', t('bloodFor')(blood), DROP + (named ? '' : `<small>${blood.join('·')}</small>`)),
    m.vegan ? mark('mark-vegan', t('vegan'), SPROUT) : m.meatFree && mark('mark-veg', t('meatFree'), NO_MEAT),
    m.glutenFree && mark('mark-gf', t('glutenFree'), NO_GLUTEN)
  ].filter(Boolean).join('');
}

// One line for a meal's tooltip: "🩸 O, A · Vegan · Gluten-free"
function marksText(r) {
  const m = Diets.marks(r), blood = Diets.bloodFor(r).map(type => bloodTypes[type].name[lang]);
  return [blood.length && '🩸 ' + blood.join(', '), m.vegan ? t('vegan') : m.meatFree && t('meatFree'),
    m.glutenFree && t('glutenFree')].filter(Boolean).join(' · ');
}

// "Made with: Chickpeas, Tahini, Lemon": what a meal is, by its main ingredients
function madeWithText(r) {
  const names = Lists.mainNames(r, lang);
  return names.length ? t('madeWith')(names.join(', ')) : '';
}

// A recipe in the panel's list: where it comes from, what it is made with, its marks
function recipeTip(r) {
  return [originText(r), r.experimental && t('tipExperimental'), madeWithText(r), marksText(r)].filter(Boolean).join('\n');
}

// Once a meal's time is over (Today.ENDS), it is crossed out — today's as
// the day goes on, and every meal of past days. The Today screen moves on
// to the next meal at the same moment.
function markEaten() {
  const hour = nowHour();
  document.querySelectorAll('.meal-slot[data-date]').forEach(el => {
    const iso = el.dataset.date;
    el.classList.toggle('eaten', iso < todayIso || iso === todayIso && hour >= Today.ENDS[el.dataset.type]);
  });
}
setInterval(() => {
  if (weekData[1] && pastMeals() !== shownPast) buildToday();
  markEaten();
}, 60000);

// Pixel-art Erlenmeyer flask: the mark of an experimental recipe. css/fx.css
// cycles the liquid through red, blue, green, purple and orange and floats the
// bubbles up and out of the neck (the svg lets them overflow).
const FLASK = (() => {
  const rows = ['..kkkkk..', '...kgk...', '...kgk...', '...kgk...', '..kgggk..', '..kpppk..',
                '.kpppppk.', '.kpppppk.', 'kpppppppk', 'kpppppppk', '.kkkkkkk.'];
  const ink = { k: '#4c1d95', g: '#ede9fe' };
  let liquid = '', glass = '';
  rows.forEach((row, y) => [...row].forEach((ch, x) => {
    if (ch === 'p') liquid += `<rect x="${x}" y="${y}" width="1" height="1"/>`;
    else if (ch !== '.') glass += `<rect x="${x}" y="${y}" width="1" height="1" fill="${ink[ch]}"/>`;
  }));
  // [x, y, sideways and upward travel to the mouth]
  const bubbles = [[3, 8, 1, -10], [5, 7, -1, -9], [4, 9, 0, -11], [2, 9, 2, -11], [6, 9, -2, -11]].map(([x, y, dx, dy], i) =>
    `<rect class="fl-bub" x="${x}" y="${y}" width="1" height="1" fill="#fff" style="--dx:${dx}px;--dy:${dy}px;--i:${i}"/>`).join('');
  return `<svg class="flask" viewBox="0 0 9 11" overflow="visible" aria-hidden="true" shape-rendering="crispEdges">` +
    `<g class="fl-liquid">${liquid}</g>${glass}<rect x="2" y="7" width="1" height="1" fill="#fff" opacity=".55"/>${bubbles}</svg>`;
})();

const expToggle = () => `<label class="check toggle" data-tip="${esc(t('tipUseExperimental'))}">
    <input type="checkbox" data-pref="experimental"${store.useExperimental ? ' checked' : ''}>
    <span>${FLASK} ${t('useExperimental')}</span>
  </label>`;

function buildPlanBar() {
  byId('plan-bar').innerHTML = expToggle() +
    `<button type="button" class="tool-btn" data-action="open-panel" data-tip="${esc(t('tipRecipesBtn'))}">
      <span class="ico">📖</span> ${t('recipesBtn')(usableCount(new Set(store.excluded)), recipes.length)}
      <span class="filter-sum">${filterSummary(store.filters)}</span></button>`;
}

function applyConfig() {
  configurePlanner();
  buildPlanBar();
  [1,2,3,4].forEach(buildWeek);
  if (modalAt) renderModal();
  emit('config', { excluded: store.excluded.length, experimental: store.useExperimental, filters: store.filters });
}

function setExperimental(on) {
  store.useExperimental = on;
  saveStore();
  applyConfig();
  if (draft) renderPanel();
  showToast(t(on ? 'toastExpOn' : 'toastExpOff'));
}

/* ── The panel with every recipe ── */
const panelEl = byId('panel');
let draft = null;          // recipe ids left out, while the panel is open
let draftFilters = null;   // the filters, while the panel is open
let draftVote = 0;         // 1 or -1: the panel lists only the recipes voted that way
let panelFocus = null;

const iconOf = r => r.type === 'breakfast' ? BREAKFAST_ICONS[r.group]
  : r.type === 'snack' ? GROUP_ICONS[r.group] : PROTEIN_ICONS[r.protein];
const plain = s => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

// Country chips (most recipes first), AI, blood types and ages
const countryCounts = (() => {
  const n = {};
  recipes.forEach(r => { if (!r.ai) n[r.country] = (n[r.country] || 0) + 1; });
  return Object.keys(n).sort((a, b) => n[b] - n[a] || countryName(a).localeCompare(countryName(b))).map(c => [c, n[c]]);
})();

function renderFilters() {
  const f = draftFilters;
  const homeNote = home.detected && home.detected !== home.code
    ? t('homeFallback')(countryName(home.detected), countryName(home.code))
    : t('homeNote')(countryName(home.code), home.detected === home.code);
  const chip = (action, attr, value, label, pressed, tip, cls = '') =>
    `<button type="button" class="chip${cls}" data-action="${action}" ${attr}="${value}" aria-pressed="${pressed}"
      data-tip="${esc(tip)}">${label}</button>`;
  const all = f.countries.includes('*');
  byId('p-filters').innerHTML = `
    <div class="filter-row">
      <h3>🌍 ${t('countriesTitle')} <small>${all ? t('allCountries') : f.countries.length ? '' : homeNote}</small></h3>
      <div class="filter-tools">
        ${chip('f-country', 'data-code', '', '🏠 ' + t('homeOnly'), !f.countries.length, homeNote)}
        ${chip('f-country', 'data-code', '*', '🌍 ' + t('allCountries'), all, t('allCountries'))}
      </div>
      <div class="chips country-chips">${countryCounts.map(([c, n]) =>
        chip('f-country', 'data-code', c, `${flagOf(c)} ${countryName(c)} <small>${n}</small>`,
          all || f.countries.includes(c), t('tipCountry')(countryName(c), n),
          !f.countries.length && c === home.code ? ' is-home' : '')).join('')}</div>
    </div>
    ${recipes.some(r => r.ai) ? `<div class="filter-row">
      <label class="check toggle" data-tip="${esc(t('tipAi'))}">
        <input type="checkbox" data-filter="ai"${f.ai ? ' checked' : ''}><span>✨ ${t('aiRecipes')}</span>
      </label>
    </div>` : ''}
    <div class="filter-row">
      <h3>🩸 ${t('bloodTitle')} <button type="button" class="info-dot" data-tip="${esc(t('tipBlood'))}" aria-label="${esc(t('tipBlood'))}">?</button></h3>
      <div class="chips">${Object.keys(bloodTypes).map(b =>
        chip('f-blood', 'data-blood', b, bloodTypes[b].name[lang], f.blood.includes(b), t('tipBlood'))).join('')}</div>
    </div>
    <div class="filter-row">
      <h3>🥗 ${t('dietTitle')} <button type="button" class="info-dot" data-tip="${esc(t('tipDiet'))}" aria-label="${esc(t('tipDiet'))}">?</button></h3>
      <div class="chips">${DIETS.map(key =>
        chip('f-diet', 'data-diet', key, `${DIET_ICON[key]} ${t(key)}`, f.diet.includes(key), t('tipDiet'))).join('')}</div>
    </div>
    <div class="filter-row">
      <h3>👶 ${t('agesTitle')} <button type="button" class="info-dot" data-tip="${esc(t('tipAges'))}" aria-label="${esc(t('tipAges'))}">?</button></h3>
      <div class="chips">${ageGroups.map(g =>
        chip('f-age', 'data-age', g.id, g.name[lang], f.ages.includes(g.id), g.how[lang])).join('')}</div>
    </div>
    ${Object.keys(store.votes).length ? `<div class="filter-row">
      <h3>👍 ${t('votesTitle')} <button type="button" class="info-dot" data-tip="${esc(t('tipVotes'))}" aria-label="${esc(t('tipVotes'))}">?</button></h3>
      <div class="chips">${[1, -1].map(v => chip('f-vote', 'data-vote', v,
        t(v > 0 ? 'votedUp' : 'votedDown')(Object.keys(votesOf(v)).length), draftVote === v, t('tipVotes'))).join('')}</div>
    </div>` : ''}`;
}

function setFilter(kind, value) {
  const f = draftFilters, toggle = (list, v) => list.includes(v) ? list.filter(x => x !== v) : [...list, v];
  if (kind === 'country') {
    if (value === '' || value === '*') f.countries = value ? ['*'] : [];
    else f.countries = toggle(f.countries.filter(c => c !== '*'), value);
  }
  if (kind === 'blood') f.blood = toggle(f.blood, value);
  if (kind === 'age') f.ages = toggle(f.ages, value);
  if (kind === 'diet') f.diet = toggle(f.diet, value);
  if (kind === 'ai') f.ai = value;
  if (kind === 'vote') draftVote = draftVote === +value ? 0 : +value;
  if (kind === 'clear') { draftFilters = FILTERS(); draftVote = 0; }
  renderFilters();
  updateFiltersSummary();
  filterPanel();
}

// The Filters button opens the filter menu: a popup beside the button
// (js/popup.js) that fades in and out. Its tail names the filters in use.
const FILTER_POPUP = 'filter-popup';
function filtersBtn() {
  return `<button type="button" class="tool-btn" id="p-filters-btn" data-popup-toggle="${FILTER_POPUP}"
      aria-expanded="${Popup.isOpen(FILTER_POPUP)}" aria-controls="${FILTER_POPUP}" data-tip="${esc(t('tipFilters'))}">
      <span class="ico">🎚️</span> ${t('filtersBtn')} <span class="filter-sum" id="p-filters-sum">${filterSummary(draftFilters)}</span></button>`;
}
function updateFiltersSummary() {
  byId('p-filters-sum').innerHTML = filterSummary(draftFilters);   // flags are markup
  Popup.place(FILTER_POPUP);   // the menu may have grown or shrunk
}

function renderPanel() {
  byId('p-row').innerHTML = filtersBtn() + expToggle() +
    `<button type="button" class="tool-btn" data-action="use-all"><span class="ico">↺</span> ${t('useAll')}</button>` +
    `<button type="button" class="tool-btn" data-action="f-clear"><span class="ico">✕</span> ${t('clearFilters')}</button>`;
  byId('p-search').placeholder = t('searchRecipes');
  byId(FILTER_POPUP).setAttribute('aria-label', t('filtersBtn'));
  renderFilters();
  renderList();
}

// The recipes that match the filters and the search, by meal type. Thousands
// of recipes: each type shows PAGE rows at first and more on demand.
const PAGE = 40;
let pageShown = {};
// The search reads each recipe's names and ingredient lines, in both languages.
// Every word typed must appear in them (case and accents ignored).
const searchText = new Map();
const textOf = r => searchText.get(r.id) || (searchText.set(r.id, plain([r.name.en, r.name.es, ...r.ing.en, ...r.ing.es].join(' | '))),
  searchText.get(r.id));
const matching = type => {
  const words = plain(byId('p-search').value.trim()).split(/\s+/).filter(Boolean);
  return recipes.filter(r => r.type === type && passes(r, draftFilters) && words.every(w => textOf(r).includes(w)) &&
    (!draftVote || voteOf(r.id) === draftVote));
};
function renderList() {
  byId('p-list').innerHTML = Planner.TYPES.map(type => {
    const list = matching(type), limit = pageShown[type] || PAGE;
    const items = list.slice(0, limit).map(r => {
      const off = r.experimental && !store.useExperimental;
      return `<li><label class="check pick${off ? ' off' : ''}" data-tip="${esc(recipeTip(r))}">
          <input type="checkbox" data-pick="${r.id}"${draft.has(r.id) ? '' : ' checked'}${off ? ' disabled' : ''}>
          <span>${iconOf(r)} ${r.name[lang]} <span class="row-marks">${marksHtml(r)}</span></span>
        </label>${voteOf(r.id) || draftVote ? voteButtons(r) : ''}</li>`;
    }).join('');
    const more = list.length > limit
      ? `<button type="button" class="mini-btn more-btn" data-action="p-more" data-type="${type}">${t('showMore')(Math.min(PAGE, list.length - limit), list.length - limit)}</button>`
      : '';
    return `<section class="pick-group" data-type="${type}"${list.length ? '' : ' hidden'}>
      <div class="pick-head">
        <h3>${t('typeTitles')[type]} <small id="p-n-${type}"></small></h3>
        <button type="button" class="mini-btn" data-action="pick-all" data-type="${type}">${t('pickAll')}</button>
        <button type="button" class="mini-btn" data-action="pick-none" data-type="${type}">${t('pickNone')}</button>
      </div>
      <ul>${items}</ul>${more}
    </section>`;
  }).join('');
  updatePanelCounts();
}

function updatePanelCounts() {
  Planner.TYPES.forEach(type => {
    const n = usableCount(draft, type, draftFilters), all = recipes.filter(r => r.type === type).length;
    const el = byId('p-n-' + type);
    el.textContent = `${n}/${all}`;
    el.classList.toggle('low', n < MIN_PER_TYPE);
  });
  byId('p-count').textContent = t('inUse')(usableCount(draft, null, draftFilters), recipes.length);
}

// Filters or search changed: start each type from its first page again
function filterPanel() {
  pageShown = {};
  renderList();
}

function openPanel() {
  draft = new Set(store.excluded);
  draftFilters = cleanFilters(store.filters);
  draftVote = 0;
  byId('p-search').value = '';
  renderPanel();
  panelFocus = document.activeElement;
  Tooltip.hide();
  panelEl.classList.add('open');
  document.body.classList.add('modal-open');
  byId('p-close').focus({ preventScroll: true });
  emit('panel', { open: true });
}

// Saves the choices; refuses while a meal type has no recipe left, and
// warns when one has fewer than five (they will repeat)
function closePanel() {
  Popup.closeAll();            // the filter menu goes with the panel
  if (!draft) return;
  const count = type => usableCount(draft, type, draftFilters);
  const empty = Planner.TYPES.find(type => !count(type));
  if (empty) {
    showToast(t('noneMatch')(t('typeTitles')[empty].toLowerCase()));
    return;
  }
  const few = Planner.TYPES.find(type => count(type) < MIN_PER_TYPE);
  const changed = draft.size !== store.excluded.length || store.excluded.some(id => !draft.has(id)) ||
    JSON.stringify(draftFilters) !== JSON.stringify(store.filters);
  panelEl.classList.remove('open');
  if (!modalAt) document.body.classList.remove('modal-open');
  if (changed) {
    store.excluded = [...draft];
    store.filters = draftFilters;
    saveStore();
    applyConfig();
    showToast(few ? t('fewMatch')(t('typeTitles')[few].toLowerCase(), count(few)) : t('toastPlanUpdated'));
  }
  draft = null;
  draftFilters = null;
  if (panelFocus && panelFocus.isConnected) panelFocus.focus({ preventScroll: true });
  emit('panel', { open: false });
}

// All / None for every recipe of a type that the filters and search show
function pickType(type, on) {
  matching(type).forEach(r => { if (on) draft.delete(r.id); else draft.add(r.id); });
  panelEl.querySelectorAll(`.pick-group[data-type="${type}"] input[data-pick]`).forEach(cb => { cb.checked = on; });
  updatePanelCounts();
}

// The dark backdrop closes the panel, except for the press that closed a popup
panelEl.addEventListener('click', e => { if (e.target === panelEl && !Popup.closedByPress()) closePanel(); });
byId('p-search').addEventListener('input', filterPanel);   // every letter narrows the list

/* ============================================================
   Week Renderer
   ============================================================ */
const weekData = {};    // n → { w, meals, rows, portions, deck } of the last render

// A meal of week n as a button that opens its recipe: type, marks, name
function slotHtml(n, { recipe, k, di }) {
  const mt = t('mealTypes')[recipe.type];
  const tip = [
    originText(recipe),
    recipe.experimental && t('tipExperimental'),
    marksText(recipe),
    madeWithText(recipe),
    t('tipMeal')(recipe.ing[lang].length, recipe.steps[lang].length),
    recipe.tip && recipe.tip[lang] && '💚 ' + recipe.tip[lang],
    t(canHover ? 'tipMealMouse' : 'tipMealTouch')
  ].filter(Boolean).join('\n');
  return `<button type="button" class="meal-slot" data-action="open" data-n="${n}" data-k="${k}"
    data-day="${di}" data-date="${isoDate(addDays(weeks[n - 1].monday, di))}" data-slot="${k % Planner.SLOTS}" data-type="${recipe.type}" data-facets="${facetsOf(recipe)}"${recipe.experimental ? ' data-exp="1"' : ''} data-tip="${esc(tip)}">
    <span class="slot-tags"><span class="meal-badge badge-${recipe.type}">${mt.icon} ${mt.label}</span>${marksHtml(recipe)}</span>
    <span class="meal-name">${recipe.name[lang]}</span>
    <span class="chev" aria-hidden="true">›</span>
  </button>`;
}

/* ── Prep pieces, shared by the rolodex and the Today screen ── */
const mealLine = (w, m) => `${t('days')[m.di]} ${fmtDay(addDays(w.monday, m.di))} · ${t('mealTypes')[m.recipe.type].label} — ${m.recipe.name[lang]}`;
const mealChip = (w, m) => `<span class="pmeal" data-tip="${esc(mealLine(w, m))}">${t('mealTypes')[m.recipe.type].icon} ${t('mealTypes')[m.recipe.type].label}</span>`;
const vegList = rows => rows.map((row, j) => j ? lowerFirst(Lists.name(row, lang)) : Lists.name(row, lang)).join(', ');
const storeText = p => p.store === 'freezer' && p.thaw != null ? t('storeThaw')(t('days')[p.thaw]) : t('store')[p.store];
const storeBadge = p => `<span class="store store-${p.store}">${STORE_ICON[p.store]} ${storeText(p)}</span>`;
const dayChip = (w, p) => `<span class="pday store-${p.store}" data-tip="${esc([storeText(p), ...p.meals.map(m => mealLine(w, m))].join('\n'))}">` +
  `${STORE_ICON[p.store]} ${t('daysShort')[p.di]} ${addDays(w.monday, p.di).getDate()}</span>`;
const portionName = p => p.key === 'chop-veg' ? `${prepTasks[p.key].item[lang]}: ${lowerFirst(vegList(p.items))}` : prepTasks[p.key].item[lang];

// A portion as a line: where it waits, what it is and the meals it is for
const portionLine = (w, p, badge = storeBadge(p)) => `<li class="pline">${badge}
    <span class="pline-what">${portionName(p)}</span>
    <span class="pmeals">${p.meals.map(m => mealChip(w, m)).join('')}</span></li>`;

// The Sunday checklist of week n: each task once, with a chip per day
// showing where that day's portion waits
function prepChecklist(n) {
  const { w, portions } = weekData[n];
  return [...new Set(portions.filter(p => p.store !== 'fresh').map(p => p.key))].map(key => {
    const own = portions.filter(p => p.key === key && p.store !== 'fresh'), tick = prepTick(w, key);
    const veg = key === 'chop-veg' ? `<small class="task-for">${vegList([...new Set(own.flatMap(p => p.items))])}</small>` : '';
    return `<li><label class="check" data-tip="${esc(t('tipPrep'))}">
      <input type="checkbox" data-tick="${esc(tick)}"${store.ticks[tick] ? ' checked' : ''}>
      <span>${prepTasks[key][lang]}${veg}<span class="pmeals">${own.map(p => dayChip(w, p)).join('')}</span></span>
    </label></li>`;
  }).join('');
}

function buildWeek(n) {
  const w = weeks[n - 1];
  const meals = weekMeals(w);
  const rows = Lists.shopping(meals);
  const portions = Lists.prep(meals);
  const deck = [-1, 0, 1, 2, 3, 4];     // the Sunday card, then one card a day
  weekData[n] = { w, meals, rows, portions, deck };

  const section = byId('w' + n);
  const days = t('days');
  const shopOpen = store.shopOpen[n] ? ' open' : '';
  // Prep starts folded on phones so Monday's meals are not a long scroll away
  const prepOpen = n in store.prepOpen ? store.prepOpen[n] : !isPhone;
  const hasToday = w.rel === 0 && today >= w.monday && today <= addDays(w.monday, 4);

  const daysHtml = days.map((dayName, di) => {
    const date = addDays(w.monday, di);
    const iso = isoDate(date);
    const state = iso === todayIso ? ' today' : iso < todayIso ? ' past' : '';
    const mealsHtml = meals.filter(m => m.di === di).map(m => slotHtml(n, m)).join('');

    return `<div class="day-col${state}">
      <div class="day-header">${dayName}${state === ' today' ? `<em class="today-pill">${t('today')}</em>` : ''}<span>${fmtDay(date)}</span></div>
      ${mealsHtml}
    </div>`;
  }).join('');

  // The rolodex: the Sunday card is the checklist, then a card for each
  // day: what is ready from Sunday and where, what to thaw tonight for
  // tomorrow, and what is made fresh. Dishes and dates show on hover.
  const head = (day, i, lead) => {
    const date = addDays(w.monday, day), iso = isoDate(date);
    const state = iso === todayIso ? ' today' : iso < todayIso ? ' past' : '';
    return [state, `<button type="button" class="pcard-tab" data-action="deck-go" data-n="${n}" data-i="${i}" tabindex="-1"
        style="--tab:${i % 4}">${day < 0 ? t('sundayShort') : t('daysShort')[day]} ${date.getDate()}</button>
      <div class="pcard-head">
        <h3 class="pcard-day">${day < 0 ? t('sunday') : days[day]}</h3>
        <span class="pcard-date">${fmtDay(date)}</span>${state === ' today' ? `<em class="today-pill">${t('today')}</em>` : ''}
        ${lead ? `<p class="pcard-lead">${lead}</p>` : ''}
      </div>`];
  };
  const sundayCard = () => {
    const [state, top] = head(-1, 0, t('prepLead')), tasksHtml = prepChecklist(n);
    return `<article class="pcard sunday${state}">${top}
      ${tasksHtml ? `<ul class="pcard-tasks">${tasksHtml}</ul>` : `<p class="pcard-rest">${t('prepNothing')}</p>`}</article>`;
  };
  const dayCard = (day, i) => {
    const ready = portions.filter(p => p.di === day && p.store !== 'fresh');
    const thaw = portions.filter(p => p.thaw === day);
    const fresh = portions.filter(p => p.di === day && p.store === 'fresh');
    const [state, top] = head(day, i);
    const section = (title, list) => list.length ? `<h4 class="pcard-sub">${title}</h4><ul class="plines">${list.map(p => portionLine(w, p)).join('')}</ul>` : '';
    const body = ready.length || thaw.length || fresh.length
      ? section(t('fromSunday'), ready) + section(t('thawTonight'), thaw) + section(t('makeFresh'), fresh)
      : `<p class="pcard-rest">${t('dayNothing')}</p>`;
    return `<article class="pcard${state}">${top}<div class="pcard-body">${body}</div></article>`;
  };
  const cardHtml = (day, i) => day < 0 ? sundayCard() : dayCard(day, i);
  const deckBtn = (id, step, label, icon) => `<button type="button" class="deck-btn" id="deck-${id}-${n}" data-action="deck-step"
    data-n="${n}" data-step="${step}" aria-label="${esc(label)}" data-tip="${esc(label)}">${icon}</button>`;
  const prepHtml = `
      <div class="deck" id="deck-${n}" data-n="${n}" tabindex="0" role="group" aria-roledescription="carousel"
        aria-label="${esc(t('prepTitle'))}" style="--behind:${Math.min(deck.length - 1, 3)}">${deck.map(cardHtml).join('')}</div>
      <div class="deck-nav" data-tip="${esc(t('tipDeck'))}">
        ${deckBtn('prev', -1, t('deckPrev'), '‹')}
        <span class="deck-count" id="deck-count-${n}"></span>
        ${deckBtn('next', 1, t('deckNext'), '›')}
      </div>`;

  section.innerHTML = `
    <div class="week-head">
      <h2 class="week-header">${t('relWeek')(w.rel)} <span>${fmtRangeLong(w.monday)}</span></h2>
      <div class="week-tools">
        ${hasToday ? tool('today', '📍', 'todayBtn', 'tipToday') : ''}
        ${tool('shuffle', '🎲', 'shuffle', 'tipShuffle', n)}
        ${savedMenu(w.iso) ? tool('reset', '↺', 'resetMenu', 'tipReset', n) : ''}
        ${sendBtn('send-week', 'sendWeek', 'tipSendWeek', n)}
        ${tool('copy-link', '🔗', 'copyLink', 'tipCopyLink', n)}
      </div>
    </div>
    ${buildBalance(meals, n)}
    <div class="sunday-prep">
      <button type="button" class="prep-head${prepOpen ? ' open' : ''}" id="prep-toggle-${n}" data-action="prep" data-n="${n}"
        aria-expanded="${prepOpen}" aria-controls="prep-list-${n}" data-tip="${esc(t('tipPrepToggle'))}">
        <span class="prep-title">📋 ${t('prepTitle')}</span>
        <span class="progress-pill" id="prep-count-${n}" data-tip="${esc(t('tipPrepCount'))}"></span>
        <span class="arrow" aria-hidden="true">▼</span>
      </button>
      <div class="prep-list" id="prep-list-${n}"${prepOpen ? '' : ' hidden'}>${prepHtml}</div>
    </div>
    <div class="calendar">${daysHtml}</div>
    <div class="shopping-section">
      <button type="button" class="shopping-toggle${shopOpen}" id="shop-toggle-${n}" data-action="shop" data-n="${n}"
        aria-expanded="${!!shopOpen}" aria-controls="shop-body-${n}" data-tip="${esc(t('tipShopToggle'))}">
        <span class="shop-title">🛒 ${t('shopping')}</span>
        <span class="progress-pill" id="shop-count-${n}" data-tip="${esc(t('tipShopCount'))}"></span>
        <span class="arrow" aria-hidden="true">▼</span>
      </button>
      <div class="shopping-body${shopOpen}" id="shop-body-${n}">
        ${buildShopTools(n)}
        <div id="shop-list-${n}">${buildShopList(n)}</div>
      </div>
    </div>`;

  applyFocus(n);
  startDeck(n);
  if (n === 1) buildToday();
  updateProgress(n);
  markEaten();
}

/* ============================================================
   Votes — 👍 and 👎 on a recipe, saved on this device. A liked
   recipe comes back more often and one voted down never again
   (js/planner.js). A vote counts from the first week that is not
   on screen yet, so the weeks in view stay as they are, and in
   every shuffle and swap from then on.
   ============================================================ */
const voteButtons = r => `<span class="votes" data-votes="${r.id}">` + [[1, '👍', 'voteUp'], [-1, '👎', 'voteDown']].map(([v, icon, key]) =>
  `<button type="button" class="vote-btn" data-action="vote" data-id="${r.id}" data-v="${v}" aria-pressed="${voteOf(r.id) === v}"
    aria-label="${esc(t(key))}" data-tip="${esc(t(key))}">${icon}</button>`).join('') + '</span>';

function vote(id, v) {
  if (voteOf(id) === v) delete store.votes[id];             // the same thumb again takes the vote back
  else store.votes[id] = { v, from: weeks[3].num + 1 };
  saveStore();
  configurePlanner();
  document.querySelectorAll('[data-votes]').forEach(el => el.querySelectorAll('.vote-btn').forEach(btn =>
    btn.setAttribute('aria-pressed', voteOf(el.dataset.votes) === +btn.dataset.v)));
  if (draft) { renderFilters(); renderList(); }
  emit('vote', { id, v: voteOf(id) });
  showToast(t(voteOf(id) > 0 ? 'toastVoteUp' : voteOf(id) < 0 ? 'toastVoteDown' : 'toastVoteClear'));
}

/* ============================================================
   Sending the menu — today's or a week's as a WhatsApp message,
   ending in a link that opens the same week's menu on the other
   phone (#plan=…, see js/share.js)
   ============================================================ */
const WA_ICON = '<svg class="wa-ico" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" ' +
  'd="M12 2.5a9.5 9.5 0 0 0-8.2 14.3L2.5 21.5l4.8-1.3A9.5 9.5 0 1 0 12 2.5z"/></svg>';
const sendBtn = (action, label, tipKey, n) =>
  `<button type="button" class="tool-btn wa-btn" data-action="${action}"${n ? ` data-n="${n}"` : ''}
    data-tip="${esc(t(tipKey))}">${WA_ICON} ${t(label)}</button>`;

const planLink = n => location.origin + location.pathname + '#plan=' +
  Share.encode({ [weeks[n - 1].iso]: menuOf(weeks[n - 1].num) });
const dayLines = (meals, di, named) => meals.filter(m => m.di === di).map(m => {
  const mt = t('mealTypes')[m.recipe.type];
  return `${mt.icon} ${named ? mt.label + ': ' : ''}${m.recipe.name[lang]}`;
});

// Today's menu — Monday's on the weekend
function dayText() {
  const { w, meals } = weekData[1], di = Math.max(0, todayDay);
  return [`🍽 *${t('shareDay')(`${t('days')[di]} ${fmtDay(addDays(w.monday, di))}`)}*`, ...dayLines(meals, di, true),
    '', t('shareOpen'), planLink(1)].join('\n');
}

function weekText(n) {
  const { w, meals } = weekData[n];
  const days = t('days').map((day, di) => [`*${day} ${addDays(w.monday, di).getDate()}*`, ...dayLines(meals, di)].join('\n'));
  return [`🗓 *${t('shareWeek')(fmtRangeShort(w.monday))}*`, '', days.join('\n\n'), '', t('shareOpen'), planLink(n)].join('\n');
}

const whatsapp = text => { window.open('https://wa.me/?text=' + encodeURIComponent(text), '_blank', 'noopener'); };

// The address may carry a week's menu: keep it for its week, if that week
// is still on screen. → the week's tab, 0 when the link is of no use, or
// null when the address carries no menu.
function takePlanLink() {
  const m = /^#plan=(.*)$/.exec(location.hash);
  if (!m) return null;
  try { history.replaceState(history.state, '', location.pathname + location.search); } catch (e) {}
  const menus = Share.decode(m[1]);
  const got = weeks.filter(w => menus && menus[w.iso]);
  if (!got.length) {
    console.error('Meal plan link not used: ' + (menus ? 'its week is no longer on screen' : 'it does not hold a menu'));
    return 0;
  }
  got.forEach(w => { store.menus[w.iso] = menus[w.iso]; store.received[w.iso] = 1; });
  saveStore();
  return got[0].n;
}
const planToast = n => showToast(n ? t('toastReceived')(fmtRangeShort(weeks[n - 1].monday)) : t('toastBadLink'));

// A link opened while the page is already up
function openPlanLink() {
  const n = takePlanLink();
  if (n == null) return;
  if (n) {
    [1, 2, 3, 4].forEach(buildWeek);
    showView(n);
  }
  planToast(n);
}

/* ============================================================
   Installing — the browser's own prompt where it has one; on an
   iPhone, a line that says where the option is
   ============================================================ */
let installEvent = null;
const standalone = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent);
const canInstall = () => !standalone && !!(installEvent || isIos);
const showInstall = () => document.querySelectorAll('[data-install]').forEach(el => { el.hidden = !canInstall(); });
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvent = e; showInstall(); });
window.addEventListener('appinstalled', () => { installEvent = null; showInstall(); });

function install() {
  if (!installEvent) return showToast(t('installIos'));
  installEvent.prompt();
  installEvent = null;
  showInstall();
}

/* ============================================================
   Today — the first screen. On a weekday: the meal to cook or
   eat now with its parts from the Sunday prep, what to move to
   the fridge tonight, the day's meals, and 👍 / 👎 for the ones
   just eaten. Saturday points to the shopping, Sunday shows the
   prep checklist. It always reads the first week on screen.
   ============================================================ */
let shownPast = -1;     // how many of the week's meals were over when Today was last drawn
const pastMeals = () => weekData[1].meals.filter(m => Today.isPast(m, todayDay, nowHour())).length;

// The counts on the links to the prep and the shopping list
function todayCounts(prepDone, prepAll, toBuy) {
  document.querySelectorAll('#today [data-count]').forEach(el => {
    el.textContent = el.dataset.count === 'shop' ? (toBuy ? '· ' + t('toBuy')(toBuy) : '✓')
      : !prepAll ? '' : prepDone === prepAll ? '✓' : `${prepDone}/${prepAll}`;
  });
}

function buildToday() {
  const { w, meals, portions } = weekData[1];
  const v = Today.view({ meals, portions, day: todayDay, hour: nowHour() });
  shownPast = pastMeals();
  const days = t('days'), typeOf = m => t('mealTypes')[m.recipe.type];
  const dayName = todayDay === -2 ? t('saturday') : todayDay === -1 ? t('sunday') : days[todayDay];
  // "" for a meal of today, else "Tomorrow", "On Monday" or the day's name
  const when = m => m.di === todayDay ? '' : m.di === todayDay + 1 ? t('tomorrowLabel') : m.di === 0 ? t('mondayLabel') : days[m.di];

  const thenHtml = m => m ? `<button type="button" class="now-next" data-action="open" data-n="1" data-k="${m.k}">
      <span><b>${t('thenLabel')}${when(m) ? ' · ' + when(m).toLowerCase() : ''}</b> ${typeOf(m).icon} ${esc(m.recipe.name[lang])}</span>
      <span class="chev" aria-hidden="true">›</span></button>` : '';
  const goBtn = (part, icon, label) => `<button type="button" class="tool-btn" data-action="go" data-to="${part}">
      <span class="ico">${icon}</span> ${label} <span class="link-count" data-count="${part}"></span></button>`;

  // A meal in full: its parts from the prep and the way to its recipe
  const hero = (meal, label, then) => {
    const r = meal.recipe, parts = portions.filter(p => p.meals.includes(meal));
    return `<section class="now-card" data-type="${r.type}">
      <p class="now-label"><b>${label}</b><span class="meal-badge badge-${r.type}">${typeOf(meal).icon} ${typeOf(meal).label}</span>${marksHtml(r)}</p>
      <h3 class="now-name">${esc(r.name[lang])}</h3>
      ${parts.length ? `<ul class="plines now-parts">${parts.map(p =>
        `<li class="pline">${storeBadge(p)}<span class="pline-what">${portionName(p)}</span></li>`).join('')}</ul>` : ''}
      <div class="now-actions">
        <button type="button" class="big-btn" data-action="open" data-n="1" data-k="${meal.k}"><span class="ico">📖</span> ${t('openRecipe')}</button>
        ${sendBtn('send-day', 'sendDay', 'tipSendDay')}
      </div>
      ${thenHtml(then)}
    </section>`;
  };
  // A day without a meal to show: a title, a line and where to go
  const note = (icon, title, text, buttons, extra = '') => `<section class="now-card">
      <p class="now-label"><b>${icon} ${title}</b></p>
      <p class="now-lead">${text}</p>${extra}
      <div class="now-actions">${buttons}</div>
      ${thenHtml(v.next)}
    </section>`;

  let main;
  if (todayDay === -1) {
    const tasks = prepChecklist(1);
    main = note('📋', t('sunTitle'), t(tasks ? 'prepLead' : 'prepNothing'), goBtn('shop', '🛒', t('shopping')),
      tasks ? `<div class="sunday-prep today-prep"><ul class="pcard-tasks">${tasks}</ul></div>` : '');
  } else if (todayDay === -2) {
    main = note('🛒', t('satTitle'), t('satText'), goBtn('shop', '🛒', t('shopping')) + goBtn('prep', '📋', t('prepTitle')));
  } else if (v.current) main = hero(v.current, t('nowLabel'), v.next);
  else if (v.next) main = hero(v.next, when(v.next));
  else main = note('🎉', t('weekDoneTitle'), t('weekDoneText'),
    `<button type="button" class="big-btn" data-action="week" data-n="2">${t('seeNextWeek')} ›</button>`);

  const card = (title, sub, body) => `<section class="today-card"><h3>${title}</h3>${sub ? `<p class="today-sub">${sub}</p>` : ''}${body}</section>`;
  const asked = v.rate.filter(m => m.di === todayDay || !voteOf(m.recipe.id)).slice(0, 5);
  const side = [
    v.thawTonight.length && card('🌙 ' + t('thawTonight'), '',
      `<ul class="plines">${v.thawTonight.map(p => portionLine(w, p, '<span class="store store-freezer">❄️ → 🧊</span>')).join('')}</ul>`),
    v.meals.length && card(t('todayMeals'), '', `<div class="today-meals">${v.meals.map(x => slotHtml(1, x.meal)).join('')}</div>`),
    asked.length && card(t('rateTitle'), t('rateHint'), `<ul class="rate-list">${asked.map(m =>
      `<li><span class="rate-name">${typeOf(m).icon} ${esc(m.recipe.name[lang])}</span>${voteButtons(m.recipe)}</li>`).join('')}</ul>`)
  ].filter(Boolean).join('');

  byId('today').innerHTML = `
    <h2 class="today-title">${dayName} <span>${fmtDateLong(today)}</span></h2>
    <div class="today-grid${side ? '' : ' solo'}">
      ${main}
      ${side ? `<div class="today-side">${side}</div>` : ''}
    </div>
    <nav class="today-links" aria-label="${esc(t('goWeek'))}">
      <button type="button" class="tool-btn" data-action="week" data-n="1"><span class="ico">🗓</span> ${t('goWeek')}</button>
      ${goBtn('prep', '📋', t('prepTitle'))}
      ${goBtn('shop', '🛒', t('shopping'))}
      ${sendBtn('send-week', 'sendWeek', 'tipSendWeek', 1)}
      <button type="button" class="tool-btn" data-action="install" data-install data-tip="${esc(t('tipInstall'))}"${canInstall() ? '' : ' hidden'}>
        <span class="ico">📲</span> ${t('install')}</button>
    </nav>`;
  updateProgress(1);
}

/* ============================================================
   Actions — every data-action button lands here
   ============================================================ */
const actions = {
  lang:        () => toggleLang(),
  week:        el => showView(+el.dataset.n),
  today:       () => jumpToday(),
  go:          el => goTo(el.dataset.to),
  vote:        el => vote(el.dataset.id, +el.dataset.v),
  'send-day':  () => whatsapp(dayText()),
  'send-week': el => whatsapp(weekText(+el.dataset.n)),
  'copy-link': el => copyText(planLink(+el.dataset.n), 'toastLinkCopied'),
  install:     () => install(),
  shuffle:     el => shuffleWeek(+el.dataset.n),
  reset:       el => resetWeek(+el.dataset.n),
  open:        el => openModal(+el.dataset.n, +el.dataset.k),
  close:       () => closeModal(),
  step:        el => stepModal(+el.dataset.step),
  swap:        () => swapMeal(),
  prep:        el => togglePrep(+el.dataset.n),
  'deck-step': el => turnDeck(+el.dataset.n, { step: +el.dataset.step }),
  'deck-go':   el => turnDeck(+el.dataset.n, { to: +el.dataset.i }),
  shop:        el => toggleShopping(+el.dataset.n),
  offset:      el => changeOffset(+el.dataset.delta),
  copy:        el => copyList(+el.dataset.n),
  share:       el => shareList(+el.dataset.n),
  clear:       el => clearTicks(+el.dataset.n),
  'hide-hint': () => dismissHint(),
  'open-panel':  () => openPanel(),
  'close-panel': () => closePanel(),
  'pick-all':    el => pickType(el.dataset.type, true),
  'pick-none':   el => pickType(el.dataset.type, false),
  facet:         el => toggleFacet(+el.dataset.n, el.dataset.facet),
  'use-all':     () => { draft.clear(); renderList(); },
  'p-more':      el => { pageShown[el.dataset.type] = (pageShown[el.dataset.type] || PAGE) + PAGE; renderList(); },
  'f-country':   el => setFilter('country', el.dataset.code),
  'f-blood':     el => setFilter('blood', el.dataset.blood),
  'f-age':       el => setFilter('age', el.dataset.age),
  'f-diet':      el => setFilter('diet', el.dataset.diet),
  'f-vote':      el => setFilter('vote', el.dataset.vote),
  'f-clear':     () => setFilter('clear')
};

function run(name, el) {
  emit('action', { name, el });
  actions[name](el);
}

document.addEventListener('click', e => {
  const el = e.target.closest('[data-action]');
  if (el && !el.disabled && actions[el.dataset.action]) run(el.dataset.action, el);
});

/* ============================================================
   Start
   ============================================================ */
// A reload while a recipe was open leaves its history marker behind
if (history.state && history.state.modal) {
  try { history.replaceState(null, ''); } catch (e) {}
}

// Menus saved before breakfasts existed (3 meals a day): keep them and add the week's breakfasts
Object.keys(store.menus).forEach(iso => {
  const old = store.menus[iso];
  if (!Array.isArray(old) || old.length !== 15) return;
  const [y, m, d] = iso.split('-').map(Number);
  const base = Planner.baseMenu(Planner.weekNumber(new Date(y, m - 1, d)));
  const ids = [];
  for (let day = 0; day < 5; day++) ids.push(base[day * Planner.SLOTS], ...old.slice(day * 3, day * 3 + 3));
  if (Planner.isMenu(ids)) store.menus[iso] = ids;
  else delete store.menus[iso];
});

// Forget ticks of past weeks (and of the old fixed plan) and swaps older than last week —
// not while previewing another date, which would throw away this week's
if (!dateParam) {
  const keepMenusFrom = isoDate(addDays(firstMonday, -7));
  Object.keys(store.ticks).forEach(k => {
    const m = /^[ps]:(\d{4}-\d{2}-\d{2}):/.exec(k);
    if (!m || m[1] < weeks[0].iso) delete store.ticks[k];
  });
  Object.keys(store.menus).forEach(iso => { if (iso < keepMenusFrom) delete store.menus[iso]; });
  Object.keys(store.received).forEach(iso => { if (!store.menus[iso]) delete store.received[iso]; });
  saveStore();
}

// A menu that came with the address opens on its week
const linked = takePlanLink();
if (linked) currentView = linked;

applyLang();
showView(currentView, true);
if (linked != null) planToast(linked);

// The service worker (sw.js) keeps the page working without signal. Not on
// a development server, where it would keep serving old files: add ?sw to
// the address to try it there.
if ('serviceWorker' in navigator && (!['localhost', '127.0.0.1', '[::1]'].includes(location.hostname) ||
    new URLSearchParams(location.search).has('sw'))) {
  navigator.serviceWorker.register('sw.js').catch(e => console.error('Service worker not registered:', e));
}

})();
