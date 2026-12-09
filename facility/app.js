/* Home Ground Facility app (v2): processors' phones and the intake laptop.
 * Sign in with your staff number (P-001) and PIN.
 * Screens: Home (help alerts, clock in/out, your numbers), Cooler board, Check in a deer, Book your time
 * (processing or skinning), Messages (team chat and direct), Need help, My numbers, Team numbers (managers),
 * Log book, Donation report, and the three Friesla sanitation records:
 * Pre-op SSOP, Operational SSOP and Sanitation corrective action.
 * Deer actions and log entries are saved on the device first and sent when there's signal.
 * Every deer gets a Home Ground ID at intake, printed on the intake band, and that is its ID all
 * the way through. Nothing is on the deer before it reaches the building (hunter bands dropped 27 Oct).
 */
(function () {
  'use strict';
  const CFG = window.HG_CONFIG || {};
  /* The constants and pure helpers live in core.js, loaded before this file. If it did not
     load there is no sensible way to carry on, and a blank screen on a phone in a cooler is
     the worst possible way to find out, so say it plainly and stop. */
  if (!window.HG_CORE) {
    document.body.innerHTML = '<div style="padding:24px;font:16px system-ui">' +
      '<b>The app did not load completely.</b><br><br>core.js is missing. ' +
      'Close the app and open it again. If it keeps happening, tell Joe.</div>';
    return;
  }
  const { APP_VERSION, KEY, esc, pad, stamp, parse, uid, band, num, r1, fmt, isoDate, dayName, nowMin, fromHM, hm2, t12, when, hhmm, splitName, first, BAND_HEX, hexFor } = window.HG_CORE;
  const $app = document.getElementById('app');

  /* The mark-tribal tick lives on a correction form that is built fresh each time a card is
     opened, so it is wired by delegation rather than by id at render time. */
  document.addEventListener('change', e => {
    if (!e.target || e.target.id !== 'e_tribal') return;
    const box = document.getElementById('e_tribalnew');
    if (box) box.hidden = !e.target.checked;
    const cf = document.getElementById('e_confirmation');
    if (cf) cf.disabled = e.target.checked;
  });
  /* Taken under tribal authority: no state customer ID, no seal number, a band the tribe issues.
     Reads the flag, falling back to the tag for any row entered before the column existed. */
  /* v154 (backend 137; Joe, 27 November): no deer is skinned or processed without its MassWildlife
     confirmation number. A deer owes one when it is donated or private, not tribal, and has none. */
  const CONF_BLOCK = "Can't skin or process yet: no MassWildlife confirmation number. Enter it here, or approve one from Numbers to approve.";
  const CONF_TELL = "We can't skin or process your deer until we have its MassWildlife confirmation number. Text it to this number when you have it.";
  // v173: a deer that has gone (released, discarded, voided) no longer owes it on any screen.
  const owesConf = d => !!d && (d.Type === 'Donated' || d.Type === 'Private') && ['Voided', 'Released', 'Discarded'].indexOf(d.Status) < 0 &&
    !(/^y/i.test(String(d['Tribal deer'] || '')) || String(d['Tribal tag'] || '').trim()) && !String(d['MassWildlife confirmation'] || '').trim();
  /* v163 (backend 142; Joe, 30 November): a deer taken on the quick check-in owes the rest of its
     check-in until the full form is sent for it. A reminder only: nothing waits on it. */
  const quickOwed = d => !!d && !!String(d['Quick check-in'] || '').trim() && !String(d['Check-in finished'] || '').trim() &&
    d.Status !== 'Voided' && d.Status !== 'Discarded';
  const quickMissing = d => {
    const t = x => String((d && d[x]) || '').trim(), out = [];
    if (!t('Customer ID') && !isTribalDeer(d)) out.push('customer ID');
    if (!t('Town of harvest')) out.push('town of harvest');
    if (!t('Shot at')) out.push('date of the shot');
    if (!t('Taken with')) out.push('how it was taken');
    out.push('field dressed');
    if (/antlered/i.test(t('Deer')) && !t('Antler points')) out.push('points');
    if (d && d.Type === 'Donated' && !t('Hunter mailing address')) out.push('mailing address');
    if (!t('Tag photo') && !t('Tag photo note')) out.push('tag photo');
    return out;
  };
  /* v165 (backend 144): the lugs a deer's meat is in. "Lugs" holds them; a deer from before has
     only "Lug", which counts while it is hanging or processing. One deer to a lug. */
  const lugOpenD = d => !!d && (d.Status === 'Hanging' || d.Status === 'Processing');
  const lugsOfD = d => {
    if (!d) return [];
    const raw = String(d['Lugs'] || '').trim(), out = [];
    (raw ? raw.split(/[^0-9]+/) : (lugOpenD(d) ? [String(d['Lug'] || '')] : [])).forEach(x => { const k = parseInt(x, 10); if (k >= 1 && out.indexOf(k) < 0) out.push(k); });
    return out.sort((a, b) => a - b);
  };
  const lugTxt = l => l.map(k => ('0' + k).slice(-2)).join(', ');
  const lugHolderD = (k, exceptBand) => deerList().find(x => lugOpenD(x) && band(x.Band) !== band(exceptBand || '') && lugsOfD(x).indexOf(k) >= 0) || null;
  const lugBusyText = (k, h) => 'Lug ' + ('0' + k).slice(-2) + ' is in use by band ' + band(h.Band) + (h['Hunter name'] ? ' (' + h['Hunter name'] + ')' : '') + '. Pick another lug, or ask a manager to free it.';
  const LUG_Q = /^\s*(?:lug\s*#?\s*|l\s*#?\s*)(\d{1,3})\s*$/i;
  /* v174 (backend 151): every lug is weighed full at the end of breakdown. "Lug weights (gross lb)"
     is "03: 24.6 (21.9 net), 07: ..."; "not weighed yet" (or a lug with no weight) means packaging
     is locked. A deer from before v174 has a blank there and is packaged as it always was. */
  const emptyLug = () => Number(nz(S().emptyLug, 2.7));
  const lugWeightsD = d => { const o = {}; String((d && d['Lug weights (gross lb)']) || '').split(',').forEach(p => { const m = p.match(/(\d+)\s*:\s*([\d.]+)/); if (m) o[parseInt(m[1], 10)] = Number(m[2]); }); return o; };
  const weighOwedD = d => { if (!d || d.Status !== 'Processing' || !String(d['Lug weights (gross lb)'] || '').trim()) return false;
    const w = lugWeightsD(d); return !Object.keys(w).length || lugsOfD(d).some(k => !(w[k] > 0)); };
  const netVenD = d => num(d && d['Net venison (lb)']);
  // Packaged pounds over the carcass weight: the yield the limits are set on.
  const packYield = d => { const cw = num(d['Carcass weight (lb)']), lb = num(d['Pounds packaged']); return cw > 0 && lb > 0 ? r1(lb / cw * 100) : null; };
  const yieldOut = p => { const l = S().yieldStop || [15, 55]; return p !== null && (p < l[0] || p > l[1]); };
  const weighOff = d => weighOwedD(d) ? ' disabled aria-disabled="true" data-weighoff style="opacity:.38;filter:grayscale(1);cursor:not-allowed" title="Done breaking down comes first"' : '';
  /* v176: broken down means every lug the deer holds has a weight (backend 153 stamps "Breakdown
     finished" the first time that is so). A deer from before the weights owes nothing. */
  const bdDoneD = d => { const cell = String((d && d['Lug weights (gross lb)']) || '').trim(); return !cell || (Object.keys(lugWeightsD(d)).length > 0 && !weighOwedD(d)); };
  const readyGrindD = d => !!d && d.Status === 'Processing' && !!String(d['Lug weights (gross lb)'] || '').trim() && bdDoneD(d) && !String(d['First pack #'] || '').trim();
  const bdAt = d => parse(d['Breakdown finished'] || d['Lugs weighed at'] || d['Processing started']) || 0;
  // v176: a deer that cannot wait skin-on in the cooler, until it is skinned; and its red tag.
  const skinFirstD = d => !!d && d['Skin first'] === 'Yes' && d.Status === 'Hanging' && !d['Skinner'];
  const skinFirstTag = d => skinFirstD(d) ? '<span class="tag red" data-skinfirst>SKIN FIRST' + (d['Skin first reason'] ? ': ' + esc(d['Skin first reason']) : '') + '</span>' : '';
  const isTribalDeer = d => /^y/i.test(String((d && d['Tribal deer']) || '')) || !!String((d && d['Tribal tag']) || '').trim();
  /* Martin, 10 November: on a tribal row his Last Name field holds the town of harvest. The six
     Island towns, because that is what every deer through this door has been taken in; the backend
     only insists the answer is not blank, so one taken off-Island can still be typed in later
     through a correction rather than being blocked at the counter. */
  const HARVEST_TOWNS = ['Aquinnah', 'Chilmark', 'West Tisbury', 'Tisbury', 'Oak Bluffs', 'Edgartown'];
  const townOptions = sel => '<option value="">Choose the town…</option>' +
    HARVEST_TOWNS.map(t => '<option value="' + esc(t) + '"' + (String(sel || '').toLowerCase() === t.toLowerCase() ? ' selected' : '') + '>' + esc(t) + '</option>').join('');
  function bandColour(when) {
    const s = S(), list = s.bandColours && s.bandColours.length ? s.bandColours : ['Aqua', 'Yellow', 'Orange', 'Day Glow Green', 'Day Glow Pink'];
    const d = when instanceof Date ? when : parse(when), b = String(s.bandStart || '2026-11-01').split('-').map(Number);
    if (!d || b.length < 3) return '';
    const days = Math.round((Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) - Date.UTC(b[0], b[1] - 1, b[2])) / 864e5);
    return list[((days % list.length) + list.length) % list.length];
  }
  const colourOf = d => d['Band colour'] || bandColour(d.Intake);
  /* v162: the band colour for a day `off` days from today (noon, so a clock change cannot move it). */
  const bandDay = off => { const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() + off); return { d, iso: isoDate(d), name: bandColour(d) }; };
  /* From 3 PM the roll for tomorrow is what matters: it goes in the printer tonight. */
  const tomorrowLine = () => { if (new Date().getHours() < 15) return ''; const t = bandDay(1); if (!t.name) return '';
    return '<button type="button" class="tmrband" id="tmrband" data-go="bandcolors"><span class="dot" style="background:' + hexFor(t.name) + '"></span>' +
      '<span>Tomorrow’s band: <b>' + esc(t.name) + '</b> · load tonight</span></button>'; };
  function showBandColors() {
    const s = S(), list = s.bandColours && s.bandColours.length ? s.bandColours : ['Aqua', 'Yellow', 'Orange', 'Day Glow Green', 'Day Glow Pink'];
    let rows = '';
    for (let i = -7; i <= 7; i++) {
      const b = bandDay(i), wk = b.d.toLocaleDateString('en-US', { weekday: 'long' }), dt = b.d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
      rows += '<div class="bcrow' + (i < 0 ? ' past' : i === 0 ? ' today' : i === 1 ? ' tmr' : '') + '" data-bcday="' + b.iso + '" data-bcoff="' + i + '">' +
        '<span class="bcday">' + esc(wk) + '<br><span class="status" style="font-weight:400">' + esc(dt) + '</span></span>' +
        '<span class="bcsw" style="background:' + hexFor(b.name) + '"></span><span class="bcmid"><span class="bcname">' + esc(b.name) + '</span>' +
        (i === 0 ? '<span class="bctag">Today</span>' : i === 1 ? '<span class="bctag">Load tonight</span>' : '') + '</span></div>';
    }
    frame('bandcolors', 'Band colors', '<div class="card"><p class="status" style="margin:0 0 8px">The intake band roll changes every day: ' + esc(list.join(', ')) +
      ', in turn, from ' + esc(dayName(String(s.bandStart || '2026-11-01'))) + '. Change the colors or the start in Settings ("Band colours (5-day cycle)", "Band colour cycle starts").</p>' +
      '<div id="bclist">' + rows + '</div></div>');
  }
  const swatch = name => name ? '<span class="dot" style="background:' + hexFor(name) + '"></span>' + esc(name) + ' band' : '';
  /* The roll in the printer changes every day, so on a band a colour IS a date. Standing at the
     cooler holding a band, the question is the other way round from intake: not "what colour today"
     but "this one is Aqua — when did it come in, and how long has it hung?" This is that lookup,
     today first, with the deer actually in the cooler counted against each colour so it reads as
     the cooler rather than as a reference card. */
  let bandFilter = '';
  function bandKey() {
    const s = S(), list = s.bandColours && s.bandColours.length ? s.bandColours : ['Aqua', 'Yellow', 'Orange', 'Day Glow Green', 'Day Glow Pink'];
    const inCooler = deerList().filter(d => d.Status === 'Hanging' || d.Status === 'Processing');
    const out = [];
    for (let i = 0; i < list.length; i++) {
      const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() - i);
      const name = bandColour(d);
      const mine = inCooler.filter(x => colourOf(x) === name);
      const hrs = mine.map(hoursHung);
      out.push({ name, i, iso: isoDate(d), date: dayName(isoDate(d)),
        when: i === 0 ? 'today' : i === 1 ? 'yesterday' : '', n: mine.length,
        oldest: hrs.length ? Math.max.apply(null, hrs) : null,
        // A deer past the maximum hold has been there a full cycle, so its band is the same colour
        // as today's roll. Say so on the row rather than letting two days look like one.
        stale: mine.filter(x => hoursHung(x) >= list.length * 24).length });
    }
    return out;
  }
  function bandKeyHtml() {
    const s = S(), rows = bandKey();
    return '<div class="card"><b>Band colors</b> <span class="status">what is on the roll each day \u00b7 tap one to show just those deer</span>' +
      rows.map(r => {
        const cls = r.oldest === null ? '' : r.oldest >= s.maxHold ? ' bad' : r.oldest >= s.startBy ? ' warnrow' : '';
        const on = bandFilter === r.name;
        return '<div class="trow' + cls + '" data-bandkey="' + esc(r.name) + '" style="cursor:pointer' + (on ? ';background:var(--ok-bg)' : '') + '">' +
          '<div><b>' + swatch(r.name) + (on ? ' \u2713' : '') + '</b><div class="status">' +
          esc(r.when ? r.when + ' \u00b7 ' + r.date : r.date) +
          (r.n ? ' \u00b7 oldest ' + Math.floor(r.oldest) + ' h' + (r.oldest >= s.maxHold ? ' \u00b7 OVER THE MAXIMUM HOLD' : r.oldest >= s.startBy ? ' \u00b7 start next' : '') : ' \u00b7 none in the cooler') +
          (r.stale ? ' \u00b7 ' + r.stale + ' of these is a full cycle old, so it carries today\'s color' : '') +
          '</div></div><div class="tval">' + (r.n || '\u2014') + '</div></div>';
      }).join('') + '</div>';
  }
  // Processing urgency from hours hung (Joe, 25 Oct): Low, Medium, High, Urgent at the start-by time, Overdue at the
  // maximum hold. Donated deer move up one level (they go first), but never to Overdue on that alone.
  const LEVELS = [['Low', '#5B7F3A'], ['Medium', '#C9A100'], ['High', '#E07000'], ['Urgent', '#C0392B'], ['Overdue', '#5A0F0F']];
  function urgency(d) {
    const s = S(), h = hoursHung(d), start = s.startBy || 96, max = s.maxHold || 120;
    let i = h >= max ? 4 : h >= start ? 3 : h >= start - 24 ? 2 : h >= start - 48 ? 1 : 0;
    if (d.Type === 'Donated' && i < 3) i++;
    return { level: LEVELS[i][0], colour: LEVELS[i][1], i, hours: h };
  }

  function load() { try { return JSON.parse(localStorage.getItem(KEY) || '{}'); } catch (e) { return {}; } }
  let st = load();          // { number, pin, staff, device, home, outbox:[], synced }
  st.outbox = st.outbox || [];
  st.device = st.device || uid();
  st.home = st.home || {};
  /* v137: the clock card changes the moment it is tapped, before the server has answered (see sendClock). If the app
     was closed in that moment, what it was showing is a guess nobody confirmed: put back what was known. */
  if (st.clockUndo) { Object.assign(st.home, st.clockUndo); delete st.clockUndo; }
  // Check-ins the server recorded under a different band (v116, see rebanded()). Kept a week.
  st.reband = (st.reband || []).filter(r => Date.now() - (r.landed || 0) < 7 * 864e5);
  st.hunters = st.hunters || { at: 0, list: [] };
  /* v150. Several save() calls in one run of code are written once. One deer action called this
     five or six times in a row, each a full copy of everything the app holds (Home, the roster,
     the saved screens, the outbox) turned to text and written to the phone. The write happens as
     soon as the code that asked for it finishes, before the browser does anything else, so
     nothing that was saved before can now be lost: the outbox included. */
  let savePending = false;
  function saveNow() { savePending = false; try { localStorage.setItem(KEY, JSON.stringify(st)); } catch (e) { /* keep in memory */ } }
  function save() { if (savePending) return; savePending = true; Promise.resolve().then(saveNow); }
  window.addEventListener('pagehide', () => { if (savePending) saveNow(); });
  save();
  /* v119. Used only until the server's settings arrive. These are the backend's own fallbacks (backend 97), which are the
     values the Settings tab is seeded with: the app said 30 deer in the cooler and start by 72 hours where the backend
     said 100 and 96. */
  const S = () => st.home.settings || { coolerCap: 100, coolerAlert: 80, startBy: 96, maxHold: 120, maxAtOnce: 9, slots: [], pieceRate: 125, minWage: 15, pkgSize: 2, fatDonated: 10, fatPrivate: 10, privatePrice: 300, porkAddOn: 20, porkInStock: true, pantries: [], helpHours: 4, skinRate: 25, skinHourly: 25, otherHourly: 25, intakeFee: 10, maxSkinners: 5, mhu1Cap: 35, mhu2Cap: 35, loneGrace: 30, preopItems: [], opItems: [], closeItems: [] };
  /* A setting where 0 is an answer: a fee, a payment, a grace. `x || 25` reads a 0 from the sheet as "not set" and
     shows 25; this shows the 0, and falls back only when the server sent nothing. */
  const nz = (v, d) => (v == null || v === '' || !isFinite(Number(v)) ? d : v);
  const isMgr = () => !!(st.staff && st.staff.manager);
  /* v147 (backend 132; Joe, 25 November): the people on the Settings row "Full record correction"
     may correct every field on a deer but its band. The backend decides; this only decides what
     the form offers. */
  const canFullEdit = () => !!(st.staff && (S().fullEdit || []).indexOf(String(st.staff.number || '').toUpperCase()) >= 0);
  /* A corrected food-safety value says so wherever it is shown. The row's "Corrected" cell is
     "Field=Who M/D/YYYY; ..."; what the value was before is on the Edits tab. */
  const corrMap = d => { const o = {}; String((d && d['Corrected']) || '').split(';').forEach(p => { const i = p.indexOf('='); if (i > 0) o[p.slice(0, i).trim()] = p.slice(i + 1).trim(); }); return o; };
  const corrBy = (d, col) => { const m = corrMap(d)[col]; if (!m) return ''; const k = m.lastIndexOf(' '); return k > 0 ? 'corrected by ' + m.slice(0, k) + ' on ' + m.slice(k + 1) : 'corrected by ' + m; };
  const corrTag = (d, col) => { const t = corrBy(d, col); return t ? ' <span class="hint" data-corr="' + esc(col) + '">(' + esc(t) + ')</span>' : ''; };
  const correctedHtml = d => {
    const m = corrMap(d), cols = Object.keys(m);
    if (!cols.length) return '';
    return '<div class="status" data-corrected><b>Corrected records.</b> ' + cols.map(c => esc(c) + ': <b>' + esc(String(d[c] == null || d[c] === '' ? '(blank)' : d[c])) + '</b> (' + esc(corrBy(d, c)) + ')').join(' · ') +
      '. What each was before is in this deer’s corrections.</div>';
  };
  // Who a hunter is likely to text or ring: the published number reaches a manager or intake staff.
  const atDoor = () => isMgr() || /intake/i.test((st.staff && st.staff.role) || '');
  const isViewer = () => !!(st.staff && st.staff.viewer);
  // Who is shown the counter's screens. The backend decides (seesCounter there, backend 76); this
  // only keeps a processor from being offered a tile that would answer with a refusal.
  const seesCounter = () => atDoor() || isViewer();
  /* v118. Backend 96 stopped sending hunters' phone numbers, emails and addresses to anyone who is
     not a manager or on intake. That closes the door; this empties the room. A phone keeps what it
     was last sent: the hunter roster (kept six hours for the check-in form) and the last answer of
     each screen. So a phone that is, or has just become, a processor's or a view-only one drops
     both. `always` is for a sign-in, where the last person on this phone may have been on intake. */
  const dropContactUnlessCounter = always => {
    if (!st.staff || atDoor()) return;
    if (!always && st.gate118) return;
    st.hunters = { at: 0, list: [] }; st.screens = {}; st.gate118 = 1; save();
  };
  dropContactUnlessCounter(false);

  /* ---------- backend ---------- */
  /* ---------- screens that can open on what we already know ----------

     Joe, 7 November: "it's almost every tab I click on... donation report, sanitation records,
     etc.. there's a lag with all of them." Every screen that fetches opens on "Loading…" and
     waits for Apps Script, and that wait is a fixed cost per request — it is there whatever the
     screen is doing.

     So a screen that only READS opens on the last answer we were given, straight away, and
     redraws itself when the fresh one lands. Nothing here is guessed or computed: it is the
     server's own last reply, held for a few hours. Every write still goes to the server and
     waits, because a write that lied would be far worse than a slow one — this makes looking
     instant and leaves doing honest.

     The list is explicit. An action not on it is never served from a cache, so anything added
     later is slow-but-correct rather than fast-but-wrong. */
  // v144: the print queue's own traffic changes nothing a saved screen shows, so it does not put them out of date.
  const PRINT_ACTIONS = ['queueprint', 'nextprint', 'printdone', 'printfail', 'stationbeat', 'stationset', 'printpending', 'printqueue', 'printclear', 'printreprint'];
  const OPENS_THREAD = ['thread', 'dropthread', 'deerthread', 'hunterthread'];
  const CACHEABLE = ['desk', 'fees', 'oncall', 'priority', 'martin', 'records', 'ssop',
    'stats', 'team', 'shifts', 'shiftlog', 'supplies', 'status', 'sensors',
    'donations', 'tocollect', 'temprecord', 'deeredits', 'hunters'];
  /* v169 (Joe: "home, board, alerts, messages ... always come from the network, with a saved copy
     only when offline"): the drop-offs and the message lists are asked for first; the copy kept
     from last time is shown only when there is no signal, marked as such. */
  const LIVE = ['drops', 'threads', 'hunterinbox'];
  const CACHE_TTL = 6 * 36e5;
  // Some of these are asked per deer, per channel or per day, so the key has to carry that.
  const cacheKey = b => b.action + '|' + [b.band, b.channel, b.date, b.days, b.kind].map(x => x == null ? '' : x).join('|');
  const cacheGet = b => {
    const c = (st.screens || {})[cacheKey(b)];
    return (c && Date.now() - c.at < CACHE_TTL) ? c : null;
  };
  const cachePut = (b, out, asked, by) => {
    st.screens = st.screens || {};
    st.screens[cacheKey(b)] = { at: Date.now(), asked: asked || Date.now(), by: by || '', d: out };
    // Keep it small: a phone does not need every screen it has ever opened.
    const keys = Object.keys(st.screens);
    if (keys.length > 24) keys.sort((x, y) => st.screens[x].at - st.screens[y].at).slice(0, keys.length - 24)
      .forEach(k => { delete st.screens[k]; });
    try { save(); } catch (e) {}
  };
  /* Compared WITHOUT the timing fields the server stamps on every reply, which differ every time
     by definition. Left in, every refresh would look like changed data, redraw the screen, fetch
     again, and so on — a loop that would hammer the backend from every phone in the building. */
  const sameAnswer = (a, b) => {
    const strip = o => { const c = Object.assign({}, o); delete c.ms; delete c.lockMs; delete c.fromCache; return c; };
    try { return JSON.stringify(strip(a)) === JSON.stringify(strip(b)); } catch (e) { return false; }
  };
  /* And a belt for the braces: one background refresh per screen per twenty seconds, whatever
     else happens. If some field in a payload is genuinely volatile, the worst case is a screen
     that refreshes a little often, not a phone sitting in a fetch loop. */
  const refreshedAt = {};

  /* ---------- after a write: the saved screens are out of date, not gone (v136) ----------
     Joe, 23 November: "clicking buttons on the app still seem to take longer than expected for a
     lot of the buttons." Every write used to empty st.screens, so the screen opened after almost
     any button had nothing saved and sat on "Loading…" for a full trip to Apps Script — which is
     most of what the saved screens bought on 7 November, given back one tap later.

     Now a write only records WHEN it happened. A saved answer the server was asked for before
     that moment is still shown at once, and the fresh one is fetched behind it and drawn when it
     differs: the same thing every saved screen already does, just without waiting 20 seconds.

     Two screens are still made to wait for the truth, because they are where somebody is looking
     for what they just did, and showing it undone for two seconds reads as "it did not save":
       - the screen the write was made from: its saved answers are deleted, as all of them were;
       - the first other screen opened afterwards, which is the one a form goes back to (check a
         deer out, land on the front desk). It is fetched fresh, once.
     Everything else — the screens that have nothing to do with the button — opens instantly.

     An answer is dated by when it was ASKED for, not when it arrived. One that was already on its
     way when the write happened may or may not include it, so it counts as out of date. */
  let honestArmed = false, honestFor = '', wroteFrom = '';
  /* v150: counts the writes, so a Home request can tell whether it was asked before or after the
     latest one (see refresh). */
  let wroteN = 0;
  function wrote() {
    wroteN++;
    st.staleAt = Date.now();
    const sc = st.screens || {};
    Object.keys(sc).forEach(k => { if (sc[k].by === current) delete sc[k]; });
    Object.keys(refreshedAt).forEach(k => { delete refreshedAt[k]; });
    honestArmed = true; honestFor = ''; wroteFrom = current;
    try { save(); } catch (e) {}
  }
  // frame() says which screen is being drawn; the first one that is not where the write was made is "the one it goes back to".
  function honestNav(name) {
    if (honestArmed && name !== wroteFrom) { honestArmed = false; honestFor = name; }
    else if (!honestArmed && honestFor && name !== honestFor) honestFor = '';
  }
  const outOfDate = c => (c.asked || c.at) <= (st.staleAt || 0);

  /* ---------- v149: one tap, one write (Joe, 26 November 2026) ----------
     Staff could not tell a slow save from a missed tap, so they tapped again. Every button that
     sends something to the backend now answers the finger at once, and a second tap is ignored.

     ONE helper, two ways in:
     - call() does it by itself for any write: the button that was just tapped goes dark, shows a
       spinner and "Saving…", and is disabled until the answer is back. Nothing has to be wired
       per button, so a button added later is covered too.
     - The deer form (Save on a card) also WAITS for its queued action to land before it redraws,
       so the tick and the toast mean the save happened. See pressQueued in act().

     While a request for a deer is in flight, every other button on that deer's card is refused.
     Every write carries a clientId; the backend answers a repeat as a duplicate (backend 133). */
  const READS = ['login', 'ping', 'home', 'board', 'status', 'sensors', 'temprecord', 'donations', 'martin',
    'hunter', 'hunters', 'drops', 'oncall', 'fees', 'coldgate', 'priority', 'undostate', 'desk',
    'tocollect', 'shifts', 'shiftlog', 'deeredits', 'stats', 'team', 'threads', 'thread', 'supplies', 'ssop',
    'records', 'finddeer', 'tagimg', 'prechecks', 'precheckimg', 'printqueue', 'stationbeat', 'dropthread',
    'deerthread', 'hunterinbox', 'hunterthread', 'deernotes', 'deernoteimg', 'printpending', 'confowed', 'correctiveopen', 'tasks', 'issues', 'groups', 'lugs', 'taghistory',
    'day', 'hoursflags',    // v171
    'mgmtlog', 'mgmtnow',   // v179
    'tally',                // v173
    'skulls',               // v176
    'weightreviews',        // v180
    'nolug',                // v181
    'refusalstate', 'refusals'];   // v174
  const TICK_MS = CFG.TICK_MS != null ? Number(CFG.TICK_MS) : 1000;   // how long the green check stays up
  const SLOW_MS = CFG.SLOW_MS != null ? Number(CFG.SLOW_MS) : 4000, STALL_MS = CFG.STALL_MS != null ? Number(CFG.STALL_MS) : 20000;
  const acting = {};     // band -> requests in flight for that deer
  const waiters = {};    // clientId of a queued action -> the form waiting for it to land
  let lastTap = { el: null, at: 0 };
  const cardBand = el => { const c = el && el.closest ? el.closest('[data-band]') : null; return c ? band(c.dataset.band) : ''; };
  document.addEventListener('click', e => {
    const b = e.target && e.target.closest ? e.target.closest('button') : null;
    if (!b) return;
    const cb = cardBand(b);
    if (b.dataset.pressing || (cb && acting[cb])) {
      e.stopPropagation(); e.preventDefault();
      if (!b.dataset.pressing) toast('Still saving band ' + cb + '. One moment.');
      return;
    }
    lastTap = { el: b, at: Date.now() };
  }, true);
  function deerLock(b) {
    document.querySelectorAll('[data-band]').forEach(c => { if (band(c.dataset.band) === b) c.classList.toggle('saving', !!acting[b]); });
  }
  function pressOn(btn, bnd) {
    const b = band(bnd || '');
    const h = { btn: btn, b: b, was: btn ? btn.innerHTML : '', wasDis: btn ? btn.disabled : false, timers: [], onStall: null };
    h.say = t => { if (btn && btn.isConnected) btn.innerHTML = '<span class="spin" aria-hidden="true"></span>' + esc(t); };
    h.tick = () => { h.timers.forEach(clearTimeout); if (!btn) return; btn.classList.remove('pressing'); btn.classList.add('pressed');
      btn.innerHTML = '<span class="tick" aria-hidden="true">\u2713</span>Saved'; };
    if (btn) { btn.dataset.pressing = '1'; btn.classList.add('pressing'); btn.disabled = true; h.say('Saving\u2026'); }
    try { if (navigator.vibrate) navigator.vibrate(30); } catch (e) { /* no vibration here: nothing to do */ }
    if (b) { acting[b] = (acting[b] || 0) + 1; deerLock(b); }
    h.timers.push(setTimeout(() => h.say('Still saving, don\u2019t tap again.'), SLOW_MS));
    h.timers.push(setTimeout(() => { h.say('No signal? It will retry.'); if (h.onStall) h.onStall(); }, STALL_MS));
    return h;
  }
  function pressOff(h, ok) {
    h.timers.forEach(clearTimeout);
    if (h.b && acting[h.b]) { acting[h.b]--; if (acting[h.b] <= 0) delete acting[h.b]; deerLock(h.b); }
    const btn = h.btn; if (!btn) return;
    const back = () => { delete btn.dataset.pressing; btn.classList.remove('pressing', 'pressed'); btn.innerHTML = h.was; btn.disabled = h.wasDis; };
    if (!ok) return back();
    h.tick(); h.ticked = true;
    /* The screen's own code runs next and usually redraws. Where it does not, the button comes
       back after the check; where it wrote its own label meanwhile, that label is left alone. */
    delete btn.dataset.pressing;
    setTimeout(() => { if (btn.isConnected && btn.classList.contains('pressed') && btn.querySelector('.tick')) back(); else btn.classList.remove('pressed'); }, TICK_MS);
  }
  const whenLanded = (id, onHeld) => new Promise((res, rej) => { waiters[id] = { res: res, rej: rej, onHeld: onHeld }; });

  async function call(body) {
    const write = !!(body && body.action) && READS.indexOf(body.action) < 0;
    if (!write) return callRaw(body);
    if (!body.clientId) body = Object.assign({}, body, { clientId: uid() });
    const el = lastTap.el, fresh = Date.now() - lastTap.at < 600;
    lastTap = { el: null, at: 0 };                    // one tap, one button: a follow-up request does not take it again
    const h = (el && fresh && el.isConnected && !el.dataset.pressing) ? pressOn(el, body.band || (body.fields || {}).band) : null;
    try { const out = await callRaw(body); if (h) pressOff(h, true); return out; }
    catch (e) { if (h) pressOff(h, false); throw e; }
  }
  async function callRaw(body) {
    const by = (body && body.__by) || current;
    /* Served from the last answer, with a refresh started behind it. The screen that asked gets
       its data in the same tick, so it paints at once; when the real answer differs, the screen
       is drawn again — unless a finger is on it, which the quiet-redraw rules already handle. */
    if (body && CACHEABLE.indexOf(body.action) >= 0 && !body.__fresh) {
      const hit = cacheGet(body);
      // v136: out of date AND the screen somebody has just come back to after a write: fetch it, do not show the old one.
      if (hit && !(outOfDate(hit) && current === honestFor)) {
        const k = cacheKey(body), asked = current;
        if (!refreshedAt[k] || Date.now() - refreshedAt[k] > 20000) {
          refreshedAt[k] = Date.now();
          call(Object.assign({ __fresh: true, __by: by }, body))
            .then(fresh => { if (!sameAnswer(fresh, hit.d) && current === asked) redraw(true); })
            .catch(() => { /* the screen is already up; a failed refresh is not worth a message */ });
        }
        return Object.assign({ fromCache: hit.at }, hit.d);
      }
    }
    if (body && LIVE.indexOf(body.action) >= 0 && !body.__live) {
      try { const out = await callRaw(Object.assign({ __live: true }, body)); cachePut(body, out, Date.now(), by); return out; }
      catch (e) { const hit = (st.screens || {})[cacheKey(body)]; if (e.offline && hit) return Object.assign({ fromCache: hit.at, offline: true }, hit.d); throw e; }
    }
    if (!CFG.BACKEND_URL || /PASTE_/.test(CFG.BACKEND_URL)) { const e = new Error('The app isn\'t connected yet (backend address missing).'); e.fatal = true; throw e; }
    let res;
    /* A time limit, so a request that never comes back becomes a message with a button on it
       rather than a panel that sits on "Loading…" for ever. Sixty seconds is deliberately long:
       the backend waits up to 25 for the document lock before it even starts work, and a write
       that is merely slow must not be given up on. A timed-out write is treated as unreachable,
       not refused — we do not know whether it landed, so it stays in the queue and is sent again,
       where the client ID stops it being written twice. */
    const ctl = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = ctl ? setTimeout(() => ctl.abort(), 60000) : null;
    const t0 = Date.now();
    try {
      res = await fetch(CFG.BACKEND_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(Object.assign({ number: st.number, pin: st.pin, device: st.device }, body)),
        redirect: 'follow', signal: ctl ? ctl.signal : undefined });
    } catch (e) {
      const timedOut = ctl && ctl.signal.aborted;
      const err = new Error(timedOut ? 'The server took too long to answer. Nothing is lost — it will be sent again.'
        : navigator.onLine ? 'Couldn\'t reach the server.' : 'No signal.');
      err.offline = true; throw err;
    } finally { if (timer) clearTimeout(timer); }
    let out;
    /* v117. Three kinds of answer that are not a yes, and they used to be two.

       A REFUSAL (fatal) is the server reading the request and saying no: that band is in the
       cooler, that weight is impossible. Sending it again unchanged gets the same answer, so a
       person has to look.

       BUSY is the server never getting to it. Backend 95 says so in as many words when the wait
       for the document lock runs out; a page that is not JSON at all is Google answering in place
       of our script. Both were being filed as refusals, so a check-in that only needed sending
       again was marked "not accepted", stopped being sent, and sat in the strip at the top beside
       a Discard button. Busy is neither refused nor offline: queued work stays queued and is sent
       again on its own, and a button that was tapped says the server is busy, not "needs signal".

       When the backend itself says busy, nothing was read or written, so the same request goes
       once more straight away before anybody is told anything. */
    try { out = await res.json(); }
    catch (e) { const err = new Error('The server did not answer properly (status ' + res.status + '). Try again in a moment.'); err.busy = true; st.busy = { at: Date.now() }; throw err; }
    if (!out.ok && out.busy) {
      if (!body.__again) { await new Promise(r => setTimeout(r, 1500)); return call(Object.assign({}, body, { __again: true, __fresh: true, __by: by })); }
      const e = new Error(out.error || 'The server is busy. Try again in a moment.'); e.busy = true; st.busy = { at: Date.now() }; throw e;
    }
    if (!out.ok) { const e = new Error(out.error || 'Something went wrong.'); e.fatal = true;
      /* v174 (backend 151): a refusal of something done to a deer or a lug is a stop. The red card
         goes up here, so it does for every caller: a form, a button, the outbox sending later. */
      if (out.ask) e.ask = out.ask;
      if (out.already) e.already = out.already;   // v175 (backend 152): a deer already being processed: who has it
      if (out.stop) { e.stop = stopInfo(body, out); stopRaise(e.stop); }
      throw e; }
    st.busy = null;
    /* Keep the last slow request, so "it took fifteen seconds" can be answered with where the
       fifteen seconds went instead of a guess. The server reports its own time and how much of
       it was spent queueing behind another request; whatever is left over is the trip there and
       back, which is the phone's signal and Apps Script waking up. */
    const total = Date.now() - t0;
    if (total > 2500) {
      st.slow = { action: body.action || '?', total: total, ms: Number(out.ms) || 0,
        lockMs: Number(out.lockMs) || 0, at: Date.now(),
        // v159 (backend 140): the three parts of the server's time that cost the most.
        steps: out.steps && typeof out.steps === 'object' ? Object.keys(out.steps).map(k => [k, Number(out.steps[k]) || 0])
          .filter(x => x[1] >= 50).sort((a, b) => b[1] - a[1]).slice(0, 3) : [] };
      try { save(); } catch (e) {}
    }
    if (body && CACHEABLE.indexOf(body.action) >= 0) cachePut(body, out, t0, by);
    /* Anything that writes puts every saved screen out of date. A forfeit, a release, a payment —
       any of them can change a screen somewhere else, and working out which would be a list nobody
       maintains. Until v136 this threw the lot away; see wrote() for what it does now and why. */
    /* v150: only what writes. A read used to count as a write here unless it was one of four
       named ones, so a search of the board, opening the check-in form or looking at a deer's
       photos threw away the saved copy of the next screen, which then sat on "Loading" for a
       round trip. Opening a conversation still counts (OPENS_THREAD): it marks messages read,
       which changes the unread counts other screens show. */
    else if (body && body.action && (READS.indexOf(body.action) < 0 || OPENS_THREAD.indexOf(body.action) >= 0) && PRINT_ACTIONS.indexOf(body.action) < 0) wrote();
    // v169 (backend 146): a conversation's answer carries the counts after it was read; up at once.
    if (out && out.counts) { const c = out.counts; setTimeout(() => applyCounts(c), 0); }
    return out;
  }

  /* ---------- outbox: deer actions and log entries wait here until sent ---------- */
  function queue(action, fields, label, extra) {
    const id = uid();
    st.outbox.push(Object.assign({ clientId: id, action, fields, at: stamp(), label, created: Date.now(), by: st.number }, extra || {}));
    /* Put out of date the moment the action is queued, not when it finishes sending. Screens are
       redrawn immediately after a tap — openCheckout calls showDesk() on the next line — and the
       send is still in flight at that point, so a saved front desk shown as it stood would repaint
       the deer that was just handed over as still waiting. wrote() makes that next screen fetch. */
    wrote();
    save(); flush();
    return id;   // v149: so a form can wait for it to land
  }
  // Blank is allowed (not every deer is weighed at the door); otherwise 0 to 500 lb, as the backend rules.
  const weightOk = w => String(w == null ? '' : w).trim() === '' || (Number(w) >= 0 && Number(w) <= 500);
  /* ---------- a check-in recorded under another band (v116) ----------
     The band number is chosen and PRINTED on this phone before the check-in is sent. If another
     phone sent a deer under the same number first, the server gives this one the next free number.
     It always said so in its reply, and the app never read it: the band on the carcass said one
     number, the record another, and the payment and the tag photo queued behind the check-in went
     to the OTHER phone's deer, because they still carried the old number.

     Now the reply is read. The change is kept here, shown on every screen until somebody says the
     band is replaced, with the band to print again; and anything this phone queued for that
     number while its own check-in was still on its way is sent to the number the deer really has. */
  function rebandFor(b, created) {
    b = band(b); if (!b || !created) return null;
    return (st.reband || []).find(r => r.from === b && created >= r.queued && created <= (r.settled || r.landed + 60000)) || null;
  }
  function rebanded(it, to) {
    const from = band((it.fields || {}).band);
    if ((st.reband || []).some(r => r.id === it.clientId)) return;
    const r = { id: it.clientId, from: from, to: to, queued: it.created || 0, landed: Date.now(), settled: 0, by: st.number,
      print: it.print ? Object.assign({}, it.print, { Band: to }) : null, done: false };
    st.reband = (st.reband || []).concat(r); save();
    toast('Band ' + from + ' was already in use. This deer is recorded as ' + to + '. Print its band again.');
    status();
    /* Once the board has caught up, this phone can see both deer, and "band " + from means the
       other one again. Until then it can only mean this phone's own deer. */
    refresh(true).then(() => { r.settled = Date.now(); save(); });
  }
  /* v117: after a busy answer the queue is tried again on its own, a little later each time. The
     45-second poll only runs on Home and the board, so without this a check-in made from the
     front desk waited until somebody happened to go back there. */
  let busyT = null, busyN = 0;
  function busyAgain() {
    if (busyT) return;
    busyN = Math.min(busyN + 1, 5);
    busyT = setTimeout(() => { busyT = null; flush(); }, [8000, 15000, 30000, 60000, 60000][busyN - 1]);
  }
  let flushing = false;
  async function flush() {
    if (flushing || !st.pin) return;
    flushing = true;
    let broke = false, drawAfter = false; const tried = {};
    try {
      for (const it of st.outbox.slice()) {
        tried[it.clientId] = 1;
        if (it.error) continue;
        if (it.by && it.by !== st.number) continue;   // someone else's entry (or demo vs real): it waits for them to sign in here again
        try {
          const mv = it.action === 'intake' ? null : rebandFor((it.fields || {}).band, it.created);
          const out = await call({ action: it.action, fields: mv ? Object.assign({}, it.fields, { band: mv.to }) : it.fields, at: it.at, clientId: it.clientId });
          if (it.action === 'intake' && out && out.band && band(out.band) !== band((it.fields || {}).band)) rebanded(it, band(out.band));
          if (it.action === 'start') startedLocal(it.fields || {}, it.at);   // v175: it stays Processing on this phone until Home says so too
          if (it.action === 'lugweights') weighedLocal(it.fields || {}, it.at);   // v176: and in lugs, ready to grind
          st.outbox = st.outbox.filter(x => x.clientId !== it.clientId);
          busyN = 0;
          if (waiters[it.clientId]) { const w = waiters[it.clientId]; delete waiters[it.clientId]; w.res(out); }   // v149
        } catch (e) {
          if (e.fatal) {
            // v175 (backend 152): a second Start on a deer already being processed is nothing to put right. It leaves the queue.
            if (e.already && !waiters[it.clientId]) { st.outbox = st.outbox.filter(x => x.clientId !== it.clientId); alreadyLocal(e.already); toast(alreadyText(e.already), true); save(); continue; }
            it.error = e.message;
            // v149: a form is waiting on this one and shows the refusal itself, where the finger is.
            if (waiters[it.clientId]) { const w = waiters[it.clientId]; delete waiters[it.clientId]; save(); w.rej(e); continue; }
            /* v117: said where it will be seen. The refusal used to appear only in the strip at
               the top of the screen, which is off the top of a phone the moment the board is
               scrolled, so a check-in could sit refused with nobody the wiser. */
            toast((it.label || it.action) + ' was not accepted: ' + e.message + ' It is at the top of the screen to put right.');
          } else { if (e.busy) busyAgain(); if (waiters[it.clientId] && waiters[it.clientId].onHeld) waiters[it.clientId].onHeld(); broke = true; break; }
        }
        save();
      }
      /* v150: the refresh that follows is started once this pass has let go, not waited for inside
         it. While it was waited for here, a save tapped in the meantime was not sent until that
         whole Home request had come back, and its button said "Saving" for all of it. */
      if (!st.outbox.some(x => !x.error && (!x.by || x.by === st.number))) drawAfter = true;
    } finally {
      flushing = false; status(); setTimeout(flushPhotos, 0);
      if (drawAfter) refresh(true);
      // v149: something queued while this pass was running was not in it. Send it now, not at the next poll.
      if (!broke && st.outbox.some(x => !x.error && !tried[x.clientId] && (!x.by || x.by === st.number))) setTimeout(flush, 0);
    }
  }

  /* ---------- tag photos: their own outbox (v105) ----------
     A photo is a few hundred kilobytes. The deer outbox lives in localStorage, which holds about
     five megabytes for the whole app, so ten photos without signal would fill it and stop deer being
     queued at all. Photos go to IndexedDB instead, and they wait for their deer: one whose check-in
     is still in the outbox is skipped until it lands, and "no deer with band ... yet" from the server
     is treated the same way. */
  let photoQ = [];          // a copy in memory, so a card can tell a photo is still on its way
  const PDB = 'hg-fac-photos';
  function pdb() {
    return new Promise((ok, no) => {
      const r = indexedDB.open(PDB, 1);
      r.onupgradeneeded = () => r.result.createObjectStore('q', { keyPath: 'id' });
      r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
    });
  }
  async function pTx(mode, fn) {
    const db = await pdb();
    return new Promise((ok, no) => {
      const t = db.transaction('q', mode), out = fn(t.objectStore('q'));
      t.oncomplete = () => ok(out && out.result); t.onerror = () => no(t.error);
    });
  }
  async function pAll() { try { return (await pTx('readonly', q => q.getAll())) || []; } catch (e) { return photoQ.slice(); } }
  async function pPut(it) { try { await pTx('readwrite', q => q.put(it)); } catch (e) { /* kept in memory */ } }
  async function pDel(id) { try { await pTx('readwrite', q => q.delete(id)); } catch (e) { /* ignore */ } }
  /* v150. A deer's photo, kept for as long as the app stays open, so drawing its card again does
     not fetch the same picture again (the card opens its tag photo by itself, and is redrawn
     after every save and background refresh). Only a photo that came back is kept, never "no
     photo", and a new photo for that deer drops what is held. The last dozen only. */
  const tagImgs = {};
  const tagImgKey = (b, kind) => band(b) + '|' + kind;
  function tagImgKeep(b, kind, r) {
    const keys = Object.keys(tagImgs);
    if (keys.length >= 12) delete tagImgs[keys[0]];
    tagImgs[tagImgKey(b, kind)] = r;
  }
  function tagImgDrop(b) { Object.keys(tagImgs).forEach(k => { if (k.indexOf(band(b) + '|') === 0) delete tagImgs[k]; }); }
  async function enqueuePhoto(b, kind, data) {
    tagImgDrop(b);
    const it = { id: uid(), band: band(b), kind, data, by: st.number, created: Date.now() };
    for (const old of photoQ.filter(x => x.band === it.band && x.kind === kind)) await pDel(old.id);
    photoQ = photoQ.filter(x => !(x.band === it.band && x.kind === kind)).concat(it);
    await pPut(it);
    flushPhotos();
  }
  const pendingPhoto = (b, kind) => photoQ.find(x => x.band === band(b) && x.kind === kind && !x.error);
  let photoFlushing = false;
  /* A refused photo used to be refused for good: marked with the error, never sent again, and
     shown nowhere. From 14 to 20 November the server refused every one of them (it could not
     reach Google Drive), so every photo taken in those days is still sitting on the phone that
     took it. v124: each refused photo gets one more try every time the app is opened, so those
     go up by themselves once backend 108 is in. It says so when one lands, and says nothing when
     the answer is the same refusal as last time. */
  const photoRetried = new Set();
  async function flushPhotos() {
    if (photoFlushing || !st.pin) return;
    photoFlushing = true;
    try {
      photoQ = await pAll();
      for (const it of photoQ.slice().sort((a, b) => a.created - b.created)) {
        if (it.by && it.by !== st.number) continue;
        const before = it.error || '';
        if (before) { if (photoRetried.has(it.id)) continue; photoRetried.add(it.id); }
        if (st.outbox.some(x => x.action === 'intake' && !x.error && band((x.fields || {}).band) === it.band)) continue;
        try {
          const mv = rebandFor(it.band, it.created);   // v116: the photo follows its deer to the band it was recorded under
          await call({ action: 'tagphoto', band: mv ? mv.to : it.band, kind: it.kind, data: it.data, clientId: it.id });
          tagImgDrop(mv ? mv.to : it.band);
          await pDel(it.id);
          photoQ = photoQ.filter(x => x.id !== it.id);
          if (before) toast('The ' + (it.kind === 'screen' ? 'phone photo' : 'tag photo') + ' for band ' + it.band + ' has saved now.', true);
        } catch (e) {
          if (e.offline || e.busy) { photoRetried.delete(it.id); break; }   // v117: a busy server is not a refused photo
          if (/ yet\./.test(e.message)) { photoRetried.delete(it.id); continue; }
          it.error = e.message; await pPut(it);
          if (e.message !== before) toast('The tag photo for band ' + it.band + ' did not save: ' + e.message);
        }
      }
    } finally { photoFlushing = false; }
  }
  /* A phone photo is 3 to 12 MB. Shrunk to 1600 pixels on the long side and saved as a JPEG it is
     around 200 KB and the tag is still readable. */
  function shrinkPhoto(file, max) {
    max = max || 1600;
    return new Promise((ok, no) => {
      const url = URL.createObjectURL(file), im = new Image();
      im.onload = () => {
        const k = Math.min(1, max / Math.max(im.naturalWidth, im.naturalHeight));
        const c = document.createElement('canvas');
        c.width = Math.round(im.naturalWidth * k); c.height = Math.round(im.naturalHeight * k);
        c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
        URL.revokeObjectURL(url); ok(c.toDataURL('image/jpeg', 0.72));
      };
      im.onerror = () => { URL.revokeObjectURL(url); no(new Error('That photo could not be read. Take it again.')); };
      im.src = url;
    });
  }
  /* The replacement tag record. Everything the hunter would have written on his tag, from what
     intake collected, drawn as a picture so it sits where the tag photo would be and opens the same
     way at checkout. It says whose it is and what it is not, in the heading and across the middle:
     a Home Ground record that could pass for a state tag would be a problem for the hunter and for
     us. */
  function lostTagImage(f) {
    const W = 1000, H = 640, c = document.createElement('canvas'); c.width = W; c.height = H;
    const g = c.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, W, H);
    g.save(); g.translate(W / 2, H / 2 + 30); g.rotate(-0.3);
    g.fillStyle = 'rgba(0,0,0,0.07)'; g.font = 'bold 96px Arial, Helvetica, sans-serif'; g.textAlign = 'center';
    g.fillText('NOT A STATE TAG', 0, 30); g.restore();
    g.strokeStyle = '#111'; g.lineWidth = 6; g.strokeRect(3, 3, W - 6, H - 6);
    g.fillStyle = '#111'; g.fillRect(0, 0, W, 110);
    g.fillStyle = '#fff'; g.textAlign = 'left';
    g.font = 'bold 38px Arial, Helvetica, sans-serif'; g.fillText('HOME GROUND REPLACEMENT TAG RECORD', 30, 52);
    g.font = '22px Arial, Helvetica, sans-serif'; g.fillText('The hunter\u2019s MassWildlife tag was lost. This is not a MassWildlife tag.', 30, 88);
    const cells = [
      ['Hunter', f.name], ['MassWildlife customer ID', f.customerId],
      ['Confirmation number', f.confirmation], ['Date of kill', f.shotDate],
      ['Town of kill', f.town], ['Deer', f.deer + (f.points ? ', ' + f.points + ' points' : '')],
      ['Taken with', f.takenWith], ['Home Ground band', f.band],
    ];
    cells.forEach((cl, i) => {
      const x = 30 + (i % 2) * 485, y = 150 + Math.floor(i / 2) * 104;
      g.fillStyle = '#555'; g.font = 'bold 17px Arial, Helvetica, sans-serif'; g.fillText(cl[0].toUpperCase(), x, y);
      g.fillStyle = '#000'; g.font = 'bold 34px Arial, Helvetica, sans-serif';
      let val = String(cl[1] || '\u2014');
      while (g.measureText(val).width > 450 && val.length > 4) val = val.slice(0, -2) + '\u2026';
      g.fillText(val, x, y + 40);
      g.strokeStyle = '#ccc'; g.lineWidth = 1; g.beginPath(); g.moveTo(x, y + 56); g.lineTo(x + 450, y + 56); g.stroke();
    });
    g.fillStyle = '#333'; g.font = '18px Arial, Helvetica, sans-serif';
    g.fillText('Checked in ' + f.checkedIn + ' by ' + f.by + '. Photo of the hunter\u2019s confirmed deer kept with this record.', 30, H - 28);
    return c.toDataURL('image/png');
  }
  function tagCss() {
    if (document.getElementById('tag-css')) return;
    const c = document.createElement('style'); c.id = 'tag-css';
    c.textContent = '.tagpic{display:block;max-width:100%;border-radius:8px;margin-top:8px;border:1px solid #ccc}' +
      '.tagstep{border-top:2px solid #ddd;margin-top:14px;padding-top:10px}.tagstep h3{margin:0 0 6px}' +
      /* The file inputs are driven by their labels and never seen. The form's own input rule gave
         them the full width, so, parked where the text would have put them, they hung 33 px off
         the right edge and the whole check-in form slid sideways on a phone (found by the v122
         tests). Pinned to the left edge and one pixel square, whatever other rule applies. */
      '.camin{position:absolute!important;left:0;opacity:0;width:1px!important;min-width:0!important;height:1px!important;padding:0!important;border:0!important;overflow:hidden}.tagrow{margin-top:8px}' +
      '.camtwo{display:flex;gap:8px;flex-wrap:wrap}.camtwo .btn{flex:1 1 130px;margin:0;text-align:center}';
    document.head.appendChild(c);
  }
  /* Two ways to give the app a photo (v122). "capture" forces a phone straight to its camera, so
     with only that input a photo already taken could not be used: the tag photographed at the
     tailgate before the app was open, or a screenshot the hunter texted over. The second input is
     the same one without capture, so the phone offers its photo library. Both are read by
     onCam() below and so take the one path: shrunk, queued, attached to the band. The "…pick" id
     is always the first id plus "pick". */
  const camBtn = id => '<div class="camtwo"><label class="btn alt" for="' + id + '">Take photo</label>' +
    '<label class="btn ghost" for="' + id + 'pick">Choose from photos</label></div>' +
    '<input id="' + id + '" class="camin" type="file" accept="image/*" capture="environment">' +
    '<input id="' + id + 'pick" class="camin" type="file" accept="image/*">';
  /* One handler on both inputs. The value is cleared after reading, so choosing the same picture
     twice (after a failed try, say) still fires a change. */
  const onCam = (id, fn) => [id, id + 'pick'].forEach(i => {
    const el = document.getElementById(i);
    if (el) el.onchange = async e => { const file = e.target.files && e.target.files[0]; if (!file) return; try { await fn(file); } finally { try { e.target.value = ''; } catch (x) { /* some browsers refuse */ } } };
  });
  /* On the deer's card: the tag photo, the phone photo, or a way to add one. */
  function tagPhotoRow(d) {
    if (isViewer()) return '';
    tagCss();
    const lost = d['Tag lost'] === 'Yes';
    const has = !!d['Tag photo'] || !!pendingPhoto(d.Band, 'tag');
    const scr = !!d['Harvest screenshot'] || !!pendingPhoto(d.Band, 'screen');
    let h = '<div class="tagrow">';
    if (lost) h += '<div class="note warn"><b>Hunter lost his tag.</b> The tag photo is a Home Ground replacement record' +
      (d['Town of harvest'] ? ', taken in ' + esc(d['Town of harvest']) : '') + '.</div>';
    if (!has && d['Tag photo note']) h += '<div class="note warn">No tag photo: ' + esc(d['Tag photo note']) + '</div>';
    if (has) h += '<button class="btn ghost" data-a="tagshow">' + (lost ? 'Show the replacement tag record' : 'Show the tag photo') + '</button> ';
    if (scr) h += '<button class="btn ghost" data-a="scrshow">Show the hunter\u2019s phone</button> ';
    /* v168 (backend 145): change or add either photo after check-in. Intake and managers; a released
       or discarded deer is a manager's, with a reason; a voided deer is left alone. */
    if (photoCan(d)) {
      h += '<button class="btn ghost" data-a="tagadd">' + (has ? (lost ? 'Change the replacement record' : 'Change the tag photo') : 'Add a tag photo') + '</button> ';
      if (scr || lost) h += '<button class="btn ghost" data-a="scradd">' + (scr ? 'Change the phone photo' : 'Add a photo of his phone') + '</button> ';
    }
    const nPrev = parseInt(d['Photo changes'], 10) || 0;
    if (nPrev) h += '<button class="btn ghost" data-a="taghist">Previous photos (' + nPrev + ')</button>';
    return h + '<div class="tagimg"></div></div>';
  }
  async function showTagImg(d, kind, box) {
    const card = box && box.closest('[data-band]');
    const out = (card && card.querySelector('.tagimg')) || box;
    const local = pendingPhoto(d.Band, kind);
    if (local) { out.innerHTML = '<img class="tagpic" alt="" src="' + local.data + '"><div class="status">Still sending.</div>'; return; }
    const held = tagImgs[tagImgKey(d.Band, kind)];
    if (!held) out.innerHTML = '<div class="status">Loading the photo\u2026</div>';
    try {
      const r = held || await call({ action: 'tagimg', band: d.Band, kind });
      if (!held && !r.none) tagImgKeep(d.Band, kind, r);
      out.innerHTML = r.none ? '<div class="status">No photo on this deer.</div>'
        : '<img class="tagpic" alt="' + (kind === 'tag' ? 'Tag photo' : 'Hunter\u2019s phone') + '" src="data:' + esc(r.mime) + ';base64,' + r.data + '">';
    } catch (e) { out.innerHTML = '<div class="note warn">' + esc(e.offline ? 'The photo needs signal.' : e.message) + '</div>'; }
  }
  /* v168 (backend 145): who may change a deer's photos after check-in. */
  const photoLocked = d => d.Status === 'Released' || d.Status === 'Discarded';
  const photoCan = d => !!d && atDoor() && d.Status !== 'Voided' && (!photoLocked(d) || isMgr());
  /* v168: a photo added or replaced after check-in. Sent now, not queued, so the card only shows a
     photo the backend has; the one it replaces is kept on the Photo History tab, never binned. */
  function addTagPhoto(d, box, after, kind) {
    tagCss();
    kind = kind === 'screen' ? 'screen' : 'tag';
    const has = kind === 'tag' ? (!!d['Tag photo'] || d['Has tag photo'] === 'Yes') : !!d['Harvest screenshot'];
    const locked = photoLocked(d);
    if (!photoCan(d)) { box.innerHTML = '<div class="note warn">' + (d.Status === 'Voided' ? 'A voided deer\u2019s photos are left as they are.' : 'Band ' + esc(band(d.Band)) + ' is ' + esc(String(d.Status || '').toLowerCase()) + ': a manager changes its photo.') + '</div>'; return; }
    box.innerHTML = '<p class="status">' + (kind === 'screen' ? 'Photograph the hunter\u2019s phone showing his confirmed deer' : 'Photograph the hunter\u2019s tag on band ' + esc(band(d.Band)) + ', close enough to read') +
        '. Take a photo, or choose one from the phone.</p>' +
      (has ? '<p class="status" data-photokeep>The photo there now is kept under Previous photos, with your name and the time.</p>' : '') +
      (has || locked ? '<label for="tagwhy">Why ' + (has ? 'is it being changed' : 'is it being added now') + '? <span class="hint">' +
          (locked ? 'required: this deer is ' + esc(String(d.Status || '').toLowerCase()) : 'optional') + '</span></label><input id="tagwhy" type="text" maxlength="200">' : '') +
      camBtn('addcam') + '<div id="addstate" class="status"></div><div class="err" id="adderr"></div>';
    const errEl = () => document.getElementById('adderr'), stEl = () => document.getElementById('addstate');
    const busy = on => box.querySelectorAll('.camtwo .btn').forEach(l => { l.style.pointerEvents = on ? 'none' : ''; l.style.opacity = on ? '.5' : ''; l.setAttribute('aria-disabled', on ? 'true' : 'false'); });
    onCam('addcam', async file => {
      const why = String((document.getElementById('tagwhy') || {}).value || '').trim();
      errEl().textContent = '';
      if (locked && !why) { errEl().textContent = 'Say why the photo is being ' + (has ? 'changed' : 'added') + '. This deer is ' + String(d.Status || '').toLowerCase() + ', so the reason is the record.'; return; }
      busy(true); stEl().textContent = 'Saving the photo\u2026';
      try {
        const data = await shrinkPhoto(file);
        await call({ action: 'tagphoto', band: d.Band, kind: kind, data: data, reason: why, clientId: uid() });
        tagImgDrop(d.Band);
        // The deer is marked as having it now, so the card and Scan a band's checklist are right before the refresh lands.
        ((st.home || {}).deer || []).concat(farHits.deer || []).forEach(x => { if (band(x.Band) !== band(d.Band)) return;
          if (kind === 'tag') { x['Tag photo'] = x['Tag photo'] || 'saved'; x['Has tag photo'] = 'Yes'; } else x['Harvest screenshot'] = x['Harvest screenshot'] || 'saved';
          if (has) x['Photo changes'] = (parseInt(x['Photo changes'], 10) || 0) + 1; });
        save();
        toast((kind === 'screen' ? 'Phone photo' : 'Tag photo') + (has ? ' changed' : ' saved') + ' for band ' + band(d.Band) + '.' + (has ? ' The earlier one is under Previous photos.' : ''), true);
        refresh(true).catch(() => {});
        if (after) after();
      } catch (x) {
        busy(false); stEl().textContent = '';
        errEl().textContent = (x.offline ? 'No signal: the photo did not save.' : 'The photo did not save: ' + x.message) + ' ' + (has ? 'The old photo is unchanged.' : 'There is still no photo on this deer.') + ' Try again.';
      }
    });
  }
  /* v168: the photos replaced on a deer, newest first, each with who, when and why. */
  async function showTagHist(d, box) {
    box.innerHTML = '<div class="status">Loading the earlier photos\u2026</div>';
    try {
      const out = await call({ action: 'taghistory', band: d.Band });
      const list = out.photos || [];
      box.innerHTML = '<b>Previous photos</b>' + (list.length ? list.map(p => '<div class="phist" data-phist="' + esc(p.id) + '" style="border-top:1px solid var(--line);padding:8px 0">' +
          '<div><b>' + (p.kind === 'screen' ? 'Phone photo' : 'Tag photo') + '</b> <span class="status">replaced ' + esc(when(p.at)) + ' by ' + esc(p.by || 'staff') + '</span></div>' +
          (p.reason ? '<div class="status">Why: ' + esc(p.reason) + '</div>' : '') +
          '<button class="btn ghost" data-phshow="' + esc(p.id) + '" data-phkind="' + esc(p.kind) + '" style="margin-top:6px">Show it</button><div class="phimg"></div></div>').join('')
        : '<p class="status">No photo on this deer has been replaced.</p>');
      box.querySelectorAll('[data-phshow]').forEach(b => b.onclick = async () => {
        const slot = b.parentNode.querySelector('.phimg');
        slot.innerHTML = '<div class="status">Loading the photo\u2026</div>';
        try { const r = await call({ action: 'tagimg', band: d.Band, kind: b.dataset.phkind, hist: b.dataset.phshow });
          slot.innerHTML = '<img class="tagpic" alt="An earlier photo" src="data:' + esc(r.mime) + ';base64,' + r.data + '">'; }
        catch (e) { slot.innerHTML = '<div class="note warn">' + esc(e.offline ? 'The photo needs signal.' : e.message) + '</div>'; }
      });
    } catch (e) { box.innerHTML = '<div class="note warn">' + esc(e.offline ? 'The earlier photos need signal.' : e.message) + '</div>'; }
  }
  /* ---- v133: a photo and a comment on a deer (backend 121) ----
     What somebody saw, on the deer's own record: the comment, who, when, and a photo if there is
     one. Sent straight away and needing signal, so that "saved" means it is on the record and not
     waiting on a phone; what was typed stays on screen if it does not go. */
  const noteList = (notes, band) => notes.length ? notes.map(n =>
    '<div class="dnote" data-nid="' + esc(n.id) + '" style="border-top:1px solid var(--line);padding:8px 0">' +
    '<div class="status">' + esc(when(n.at)) + ' · ' + esc(n.by || 'staff') + '</div>' +
    (n.text ? '<div style="white-space:pre-wrap;word-break:break-word">' + esc(n.text) + '</div>' : '') +
    (n.photo ? '<button class="btn ghost" data-nshow="' + esc(n.id) + '" style="margin-top:6px">Show the photo</button><div class="dnimg"></div>' : '') +
    '</div>').join('') : '<p class="status">Nothing has been added to band ' + esc(band) + ' yet.</p>';
  const wireNotes = box => box.querySelectorAll('[data-nshow]').forEach(b => b.onclick = async () => {
    const out = b.parentNode.querySelector('.dnimg');
    b.disabled = true; out.innerHTML = '<div class="status">Loading the photo…</div>';
    try {
      const r = await call({ action: 'deernoteimg', id: b.dataset.nshow });
      out.innerHTML = r.none ? '<div class="status">No photo on this note.</div>'
        : '<img class="tagpic" alt="Photo on this deer’s record" src="data:' + esc(r.mime) + ';base64,' + r.data + '">';
      if (!r.none) b.remove();
    } catch (e) { b.disabled = false; out.innerHTML = '<div class="note warn">' + esc(e.offline ? 'The photo needs signal.' : e.message) + '</div>'; }
  });
  async function showDeerNotes(d, box, said, got) {
    tagCss();
    const head = '<b>Photos and comments on band ' + esc(band(d.Band)) + '</b>' + (said ? '<div class="note ok" id="dnsaid">' + esc(said) + '</div>' : '');
    const foot = '<button class="btn ghost" id="dnclose" style="margin-top:8px">Close</button>';
    const paint = notes => { box.innerHTML = head + '<div id="dnlist" data-keep="1">' + noteList(notes, band(d.Band)) + '</div>' + foot; wireNotes(box);
      elOr('dnclose').onclick = () => { box.innerHTML = ''; }; };
    if (got) return paint(got);
    box.innerHTML = head + '<p class="status">Loading…</p>';
    try { paint((await call({ action: 'deernotes', band: d.Band })).notes || []); }
    catch (e) { box.innerHTML = head + '<div class="note warn">' + esc(e.offline ? 'These need signal.' : e.message) + '</div>' + foot;
      elOr('dnclose').onclick = () => { box.innerHTML = ''; }; }
  }
  function addDeerNote(d, box, after) {
    tagCss();
    let photo = '';
    const cid = 'note-' + uid();   // one id per note, so a retry of the same save is one note
    box.innerHTML = '<b>Add a photo and comment to band ' + esc(band(d.Band)) + '</b>' +
      '<p class="status">Goes on this deer’s record with your name and the time. It cannot be edited or removed afterwards.</p>' +
      '<label for="dntext">Comment <span class="hint">what you saw</span></label>' +
      '<textarea id="dntext" rows="3" maxlength="500" autocapitalize="sentences" placeholder="Left eye pecked out: likely down longer than the hunter said"></textarea>' +
      '<label>Photo <span class="hint">optional</span></label>' + camBtn('dncam') +
      '<div id="dnprev"></div><div class="err" id="dnerr"></div>' +
      '<button class="btn" id="dnsave" style="margin-top:10px">Save to this deer</button> <button class="btn ghost" id="dnx">Cancel</button>';
    const err = m => { document.getElementById('dnerr').textContent = m; };
    elOr('dnx').onclick = () => { box.innerHTML = ''; };
    onCam('dncam', async file => {
      try { photo = await shrinkPhoto(file); err('');
        document.getElementById('dnprev').innerHTML = '<img class="tagpic" data-keep="1" alt="The photo to be saved" src="' + photo + '">' +
          '<button class="plain" id="dnnophoto">Remove this photo</button>';
        elOr('dnnophoto').onclick = () => { photo = ''; document.getElementById('dnprev').innerHTML = ''; };
      } catch (x) { err(x.message); }
    });
    elOr('dnsave').onclick = async e => {
      const text = document.getElementById('dntext').value.trim();
      if (!text && !photo) return err('Write a comment, add a photo, or both.');
      e.target.disabled = true; e.target.textContent = 'Saving…'; err('');
      try {
        const out = await call({ action: 'deernote', band: d.Band, text: text, data: photo, clientId: cid });
        d['Photo notes'] = (out.notes || []).length;
        refresh(true);
        await showDeerNotes(d, box, 'Saved to band ' + band(d.Band) + '.', out.notes || []);
      } catch (x) {
        e.target.disabled = false; e.target.textContent = 'Save to this deer';
        err(x.offline ? 'No signal: nothing has been saved yet. Your comment and photo are still here. Try again when you have signal.' : x.message);
      }
    };
  }
  /* v150. One Home request at a time.

     Home was asked for twice at the same moment whenever the app opened, signed in or came back
     to the front, and by two timers on Home and the board, each a full download of the board.
     Now a second caller while one is in flight shares that one: it gets the same answer and the
     same redraw. The exception is a request that was asked BEFORE the latest write: its answer
     may not show that write, so a caller after the write gets a request of its own, exactly as
     before, and an answer older than one already on the screen is dropped rather than drawn. */
  let homeAsk = null, homeRun = null, homeShownN = -1, homeAskN = 0;
  /* v150, with backend 134. Home is asked for lean: each deer comes without its blank fields (a
     deer has a hundred columns and fills about eighteen) and `deerKeys` lists the fields once.
     unpackHome() puts the blanks back, in the same order, before anything else sees the answer,
     so st.home is exactly what the full answer would have been. `have` names the deer list this
     phone already holds; when the list has not changed the backend leaves it out (deerSame) and
     the held one is used. It is held in memory only, as text, so nothing the screens do to
     st.home can alter it. A backend that knows none of this sends the full answer, which passes
     through untouched. */
  let leanHeld = null;
  function unpackHome(out) {
    if (!out || typeof out !== 'object') return out;
    if (out.deerSame) {
      if (!leanHeld || leanHeld.sig !== out.hsig) { const e = new Error('The deer list was not sent.'); e.resend = true; throw e; }
      const k = JSON.parse(leanHeld.json); out.deer = k.deer; out.deerKeys = k.deerKeys;
    } else if (out.hsig && Array.isArray(out.deer)) {
      leanHeld = { sig: out.hsig, json: JSON.stringify({ deer: out.deer, deerKeys: out.deerKeys || null }) };
    }
    const keys = out.deerKeys;
    if (Array.isArray(keys) && Array.isArray(out.deer)) out.deer = out.deer.map(d => {
      const o = {};
      keys.forEach(k => { o[k] = Object.prototype.hasOwnProperty.call(d, k) ? d[k] : ''; });
      Object.keys(d).forEach(k => { if (!(k in o)) o[k] = d[k]; });
      return o;
    });
    delete out.deerKeys; delete out.hsig; delete out.deerSame;
    return out;
  }
  const homeCall = extra => call(Object.assign({ action: 'home', lean: 1 }, leanHeld ? { have: leanHeld.sig } : {}, extra || {}))
    .then(unpackHome)
    .catch(e => { if (!e || !e.resend) throw e; leanHeld = null; return call(Object.assign({ action: 'home', lean: 1 }, extra || {})).then(unpackHome); });
  /* A Home answer that is already in hand (sign-in fetches one) is handed to the next refresh. */
  function primeHome(out) {
    const mine = { wrote: wroteN, p: Promise.resolve(out) };
    homeAsk = mine;
    setTimeout(() => { if (homeAsk === mine) homeAsk = null; }, 0);
  }
  function askHome() {
    if (homeAsk && homeAsk.wrote === wroteN) return homeAsk.p;
    const mine = { wrote: wroteN, p: homeCall() };
    homeAsk = mine;
    const clear = () => { if (homeAsk === mine) homeAsk = null; };
    mine.p.then(clear, clear);
    return mine.p;
  }
  function refresh(quiet) {
    if (homeRun && homeRun.wrote === wroteN) { if (!quiet) homeRun.loud = true; return homeRun.p; }
    const run = { wrote: wroteN, loud: !quiet, n: ++homeAskN };
    homeRun = run;
    run.p = refreshNow(run);
    const clear = () => { if (homeRun === run) homeRun = null; };
    run.p.then(clear, clear);
    return run.p;
  }
  async function refreshNow(run) {
    try {
      const out = await askHome();
      const quiet = !run.loud;
      if (run.n < homeShownN) return;   // a later request has already been drawn
      homeShownN = run.n;
      /* If the facility has not changed since the last poll there is nothing to repaint, and
         repainting anyway is how a background refresh eats a tap for no gain at all. The outbox
         counts as part of the picture, because a queued action that has just landed changes what
         the screen should say even when the server payload is identical. */
      const sig = sigOf(sansTiming(out)) + '|' + st.outbox.length;
      const same = sig === homeSig;
      homeSig = sig;
      st.home = out; st.synced = stamp(); save();
      if (!(quiet && same)) redraw(quiet);
      notifyNewAlerts();
    } catch (e) {
      if (e.fatal && /PIN|switched off/.test(e.message)) { signOut(e.message); return; }
      if (run.loud) toast(errSay(e, 'refresh'));   // v177: never the raw error
    }
  }
  /* The hunter roster: name, MassWildlife customer ID, phone and mailing address for everyone the
     log has seen. Fetched rarely and cached, so the counter still gets suggestions with no signal.
     It never fills a field on its own — a wrong ID filled quietly is worse than typing one. */
  async function loadHunters(force) {
    if (!atDoor()) return [];   // v118: the roster is for the check-in form, which only the counter has
    const age = Date.now() - (st.hunters.at || 0);
    if (!force && st.hunters.list.length && age < 6 * 36e5) return st.hunters.list;
    try {
      const out = await call({ action: 'hunters' });
      st.hunters = { at: Date.now(), list: out.hunters || [] };
      save();
    } catch (e) { /* offline or refused: the cache is still better than nothing */ }
    return st.hunters.list;
  }
  /* ---------- v169: the hunter lookup, both check-in forms ----------
     Joe, 2 December: "Match on phone digits first, then customer ID, then last name, allowing common
     first-name variants." The same variants as the backend's NICKS_. */
  const NICKS = { gabe: 'gabriel', joe: 'joseph', joey: 'joseph', bill: 'william', billy: 'william', will: 'william', willie: 'william',
    rob: 'robert', robbie: 'robert', bob: 'robert', bobby: 'robert', mike: 'michael', mikey: 'michael', mick: 'michael',
    matt: 'matthew', matty: 'matthew', ed: 'edward', eddie: 'edward', ned: 'edward', jon: 'jonathan', johnny: 'john', jack: 'john',
    dan: 'daniel', danny: 'daniel', chris: 'christopher', nick: 'nicholas', nicky: 'nicholas', alex: 'alexander',
    tom: 'thomas', tommy: 'thomas', jim: 'james', jimmy: 'james', jamie: 'james', steve: 'stephen', steven: 'stephen', stephan: 'stephen',
    rick: 'richard', ricky: 'richard', rich: 'richard', richie: 'richard', ritchie: 'richard', dick: 'richard',
    josh: 'joshua', sam: 'samuel', sammy: 'samuel', ben: 'benjamin', benny: 'benjamin', greg: 'gregory', pat: 'patrick',
    tony: 'anthony', andy: 'andrew', drew: 'andrew', dave: 'david', davey: 'david', ken: 'kenneth', kenny: 'kenneth',
    larry: 'lawrence', fred: 'frederick', freddie: 'frederick', zach: 'zachary', zack: 'zachary', nate: 'nathan',
    jake: 'jacob', charlie: 'charles', chuck: 'charles', hank: 'henry', harry: 'henry', pete: 'peter', phil: 'philip',
    phillip: 'philip', ron: 'ronald', ronnie: 'ronald', don: 'donald', donnie: 'donald', doug: 'douglas', jeff: 'jeffrey',
    geoff: 'geoffrey', tim: 'timothy', timmy: 'timothy', ray: 'raymond', walt: 'walter', wes: 'wesley', teddy: 'theodore',
    kate: 'katherine', katie: 'katherine', kathy: 'katherine', liz: 'elizabeth', beth: 'elizabeth', jen: 'jennifer',
    jenny: 'jennifer', sue: 'susan', meg: 'margaret', peggy: 'margaret', abby: 'abigail', becky: 'rebecca' };
  const nkF = f => { const k = String(f || '').trim().toLowerCase().replace(/[^a-z]/g, ''); return NICKS[k] || k; };
  const nkL = l => String(l || '').trim().toLowerCase().replace(/[^a-z]/g, '');
  const digitsOf = x => String(x || '').replace(/\D/g, '');
  const split2 = nm => { const p = String(nm || '').trim().split(/\s+/); return p.length < 2 ? [p[0] || '', ''] : [p.slice(0, -1).join(' '), p[p.length - 1]]; };
  /* Phone digits first, then customer ID, then the name. `o` is { first, last } or { name }, plus
     phone and lic, from whichever boxes have something in them. At most six. */
  function hunterSearch(o) {
    const list = (st.hunters && st.hunters.list) || [], out = [], seen = [];
    const add = (h, why) => { if (seen.indexOf(h) < 0) { seen.push(h); out.push(Object.assign({ why: why }, h)); } };
    const pd = digitsOf(o.phone).replace(/^1(?=\d{10}$)/, '');
    if (pd.length >= 4) list.filter(h => { const k = h.key || digitsOf(h.phone).replace(/^1(?=\d{10}$)/, ''); return k && (pd.length >= 10 ? k === pd : k.indexOf(pd) >= 0); }).forEach(h => add(h, 'phone'));
    const ld = digitsOf(o.lic);
    if (ld.length >= 3) list.filter(h => [h.id].concat(h.otherIds || []).some(id => id && String(id).indexOf(ld) === 0)).forEach(h => add(h, 'id'));
    let first = o.first, last = o.last;
    const oneBox = o.name != null;   // Quick check-in's single name box; the full form has two
    if (oneBox && !first && !last) [first, last] = split2(o.name);
    const F = nkF(first), Fr = String(first || '').trim().toLowerCase(), L = nkL(last);
    const nameHit = nm => { const [a, b] = split2(nm), A = String(a).toLowerCase();
      if (L.length >= 2) return nkL(b).indexOf(L) === 0 && (!Fr || nkF(a) === F || A.indexOf(Fr) === 0 || nkF(a).indexOf(F) === 0);
      // One word in the one box: the start of a last name, or of a first name or its variant.
      return oneBox && Fr.length >= 3 && (nkL(b).indexOf(Fr) === 0 || A.indexOf(Fr) === 0 || nkF(a).indexOf(F) === 0); };
    // The full form needs the last name: a first name alone offers nothing (hunterfill.js).
    if (L.length >= 2 || (oneBox && Fr.length >= 3)) list.filter(h => (h.names && h.names.length ? h.names : [h.name]).some(nameHit)).forEach(h => add(h, 'name'));
    return out.slice(0, 6);
  }
  // What is wrong with what is on file, said before anything is saved.
  function conflictHtml(h) {
    const two = (h.otherIds || []).length, shared = (h.shared || []).filter(x => x && x.names && x.names.length);
    return (two ? '<div class="note bad" data-conflict="two">' + esc(h.name) + ' has more than one customer ID on file: <b>' + esc([h.id].concat(h.otherIds).join('</b> and <b>')) +
        '</b>. The ID has been left blank. Check the hunter’s license before you save, and fix the other rows.</div>' : '') +
      shared.map(x => '<div class="note bad" data-conflict="shared">Customer ID <b>' + esc(x.id) + '</b> is also on file for <b>' + esc(x.names.join(', ')) +
        '</b>. Check the hunter’s license before you save.</div>').join('');
  }
  function hunterRowHtml(h, i) {
    const also = (h.names || []).filter(x => x !== h.name);
    return '<button type="button" class="btn ghost hrow" data-h="' + i + '" style="width:100%;text-align:left">' +
      '<b>' + esc(h.name) + '</b>' + (also.length ? ' <span class="status">also ' + esc(also.join(', ')) + '</span>' : '') +
      '<br><span class="status">' + [h.phone ? esc(h.phone) : 'no phone on file', h.id ? 'ID ' + esc(h.id) + ((h.otherIds || []).length ? ' (and ' + esc(h.otherIds.join(', ')) + ')' : '') : 'no customer ID on file',
        h.town ? esc(h.town) : '', h.lastSeen ? 'last deer ' + esc(h.lastSeen) : (h.deer ? '' : 'pre-registered only'), h.deer ? h.deer + ' deer' : ''].filter(Boolean).join(' · ') + '</span>' +
      ((h.otherIds || []).length || (h.shared || []).length ? '<br><span class="pill wait">check the license</span>' : '') + '</button>';
  }
  function hunterMatches(first, last) {
    const f = String(first || '').trim().toLowerCase(), l = String(last || '').trim().toLowerCase();
    if (f.length + l.length < 2) return [];
    return (st.hunters.list || []).filter(h => {
      const hf = String(h.first || '').toLowerCase(), hl = String(h.last || '').toLowerCase();
      const okL = !l || hl.indexOf(l) === 0, okF = !f || hf.indexOf(f) === 0;
      return okL && okF;
    }).slice(0, 6);
  }
  // '1 Main St, Vineyard Haven, MA 02568' back into the four fields it was built from.
  function splitAddress(a) {
    const m = String(a || '').trim().match(/^(.*),\s*([^,]+),\s*([A-Za-z]{2})\s+([\d-]+)$/);
    return m ? { street: m[1].trim(), town: m[2].trim(), state: m[3].toUpperCase(), zip: m[4] } : null;
  }

  /* ---- redrawing without fighting the person holding the phone ----

     Every 45 seconds the app refetches and rebuilds the screen with innerHTML. That is fine when
     nobody is touching it and awful when somebody is: the node under the finger is replaced
     mid-tap so the tap lands on nothing, and frame() scrolls back to the top, so a processor
     reading down the board gets yanked to the first card. Both read as "the app is laggy" and
     both produce the same response — tap it again, harder (Joe, 7 November).

     So a background redraw now: waits until the screen has been left alone for a few seconds,
     does nothing at all if the data came back the same, and keeps the scroll position. A redraw
     the person asked for by tapping something is unaffected. */
  let lastTouch = 0, pointerDown = false, homeSig = '', redrawing = false, formPaused = false;

  /* A form somebody is ACTUALLY using: focused, or with something typed, chosen or ticked in it.
     The test used to be "does any form input exist on this screen", which froze the whole board —
     every deer, every count, every hour — for as long as one card had a form open, even an
     untouched one nobody was looking at. A released deer still sitting there offering Undo and
     Void is worse than losing an empty form (Joe, 8 November). Prefilled values do count as in
     use: a release form carries real figures the moment it opens. */
  function formInUse() {
    // v133: a photo chosen but not yet saved, or a deer's photos being looked at, is in use as well.
    if (document.querySelector('.form [data-keep]')) return true;
    const els = document.querySelectorAll('.form input, .form select, .form textarea');
    for (let i = 0; i < els.length; i++) {
      const el = els[i];
      if (el === document.activeElement) return true;
      if (el.type === 'hidden') continue;
      if (el.type === 'checkbox' || el.type === 'radio') { if (el.checked) return true; continue; }
      if ((el.value || '').trim() !== '') return true;
    }
    return false;
  }
  /* SOMETHING THE PERSON HAS ENTERED ON THIS SCREEN, anywhere on it, not only inside a `.form`.

     formInUse() above only looks inside `.form`, which is the board's deer cards. The check-in
     page, the sanitation records, the corrective form, the log book and the cards on Home are not
     `.form`s, and the sanitation records keep their A/U marks in memory rather than in inputs. So
     a background redraw rebuilt them and threw away what had been entered: a check-in half filled
     when the phone came back from the lock screen, twelve pre-op lines, a finish time being typed
     on Home (found 11 November).

     This remembers the last thing the person typed into, chose, ticked or marked. It counts for
     as long as that control is still on the screen and visible, so cancelling a card (which
     removes or hides it) lets the screen update again, and it is forgotten whenever a screen is
     drawn, which is what a save or a navigation does. Only real input counts (isTrusted), so
     code that sets a value itself does not freeze a screen nobody has touched. */
  let touchedEl = null;
  const MARKS = '[data-set], #allgood, [data-yn] [data-v], [data-chip]';   // marks made by tapping a button, not an input

  /* Reasons to tap instead of type (v100). Four screens insist on a reason \u2014 fixing a clock-out,
     Undo, Correct the record, Void \u2014 and each had only a text box, which in gloves means the
     reason is skipped, or is "x". The reason IS the record on all four, so the common ones are
     one tap and the box stays for anything else. A tap fills the box with those words: what is
     saved is exactly what would have been typed, and nothing downstream knows the difference.
     Wired once, by delegation, because every one of these forms is drawn with innerHTML. */
  const WHY_PRESETS = {
    clock: ['Forgot to clock out', 'Phone died', 'No signal', 'Clocked out by mistake'],
    clockin: ['Forgot to clock in'], clockout: ['Forgot to clock out'],   // v177: a time picked on the clock card
    undo: ['Tapped the wrong deer', 'Tapped the wrong button', 'Done too early', 'Wrong weight or count'],
    edit: ['Typo at check-in', 'Hunter gave new details', 'Wrong hunter picked', 'Confirmation number added later'],
    void: ['Checked in twice', 'Test entry', 'Wrong deer entirely', 'Hunter took it back'],
    discard: ['Spoiled: off smell, green or slimy meat, flies or maggots', 'Heavy gut contamination that can\'t be trimmed',
      'Signs of illness: lesions, abscesses, very thin or sick-looking', 'Hung past the maximum hold'],
  };
  const chips = (kind, inputId) => '<div class="chips" data-chips="' + inputId + '" style="display:flex;flex-wrap:wrap;gap:8px;margin:6px 0 8px">' +
    WHY_PRESETS[kind].map(r => '<button type="button" class="btn ghost" data-chip style="padding:12px 14px;min-height:48px;font-size:15px;font-weight:600">' + esc(r) + '</button>').join('') + '</div>';
  const paintChips = box => { const inp = document.getElementById(box.dataset.chips); if (!inp) return;
    box.querySelectorAll('[data-chip]').forEach(c => { const on = c.textContent === inp.value.trim();
      c.style.background = on ? 'var(--green)' : ''; c.style.color = on ? 'var(--on-green)' : ''; c.setAttribute('aria-pressed', on ? 'true' : 'false'); }); };
  document.addEventListener('click', e => {
    const c = e.target && e.target.closest && e.target.closest('[data-chip]'); if (!c) return;
    const box = c.closest('[data-chips]'), inp = box && document.getElementById(box.dataset.chips); if (!inp) return;
    inp.value = inp.value.trim() === c.textContent ? '' : c.textContent;     // a second tap takes it back out
    paintChips(box);
  });

  /* ---------- v177: a hunter's number, formatted as it is typed ----------
     Every hunter phone box (check-in, quick check-in, Correct the record, Raise a drop-off) holds
     digits only and shows (508) 555-1234. A paste works too: "+1", spaces, dots and dashes go.
     Ten digits, or blank: anything else is "Phone needs 10 digits". Wired once, by delegation
     and in the capture phase, so each form's own handlers read the formatted value. */
  const PHONE_SEL = '#ph, #qphone, #e_phone, #dphone', PHONE_BAD = 'Phone needs 10 digits';
  const phoneDigits = v => { let d = String(v == null ? '' : v).replace(/\D/g, ''); if (d[0] === '1') d = d.slice(1); return d.slice(0, 10); };
  const phoneFmt = v => { const d = phoneDigits(v); return !d ? '' : d.length < 4 ? '(' + d : d.length < 7 ? '(' + d.slice(0, 3) + ') ' + d.slice(3) : '(' + d.slice(0, 3) + ') ' + d.slice(3, 6) + '-' + d.slice(6); };
  const phoneOk = v => { const k = phoneDigits(v).length; return k === 10 || k === 0; };
  /* A number we hold (the roster, a drop-off), shown in the one format when it is a real one. One
     that is not 10 digits is shown as it is, never cut down to look like one. */
  const phoneShow = v => { const raw = String(v == null ? '' : v).replace(/\D/g, '').replace(/^1(?=\d{10}$)/, ''); return raw.length === 10 ? phoneFmt(raw) : String(v == null ? '' : v); };
  function phoneMark(el, leaving) {
    const bad = !phoneOk(el.value);
    let note = el.nextElementSibling; if (!(note && note.hasAttribute && note.hasAttribute('data-pherr'))) note = null;
    if (!bad) { if (note) note.remove(); el.classList.remove('bad'); return; }
    if (!leaving) return;                                  // said when the box is left, not at every key
    if (!note) { note = document.createElement('div'); note.className = 'err'; note.setAttribute('data-pherr', ''); el.insertAdjacentElement('afterend', note); }
    note.textContent = PHONE_BAD + '.'; el.classList.add('bad');
  }
  function phoneType(el, e) {
    const raw = String(el.value), focused = document.activeElement === el;
    let caret = raw.length; try { if (focused && el.selectionStart != null) caret = el.selectionStart; } catch (x) { /* a box that has no caret */ }
    const lead = raw.replace(/\D/g, '')[0] === '1' ? 1 : 0;
    let d = phoneDigits(raw), k = Math.max(0, Math.min(d.length, raw.slice(0, caret).replace(/\D/g, '').length - lead));
    // Backspace over the bracket, the space or the dash takes the digit before it, or it would come straight back.
    if (e && e.inputType === 'deleteContentBackward' && d === (el.dataset.phd || '') && k > 0) { d = d.slice(0, k - 1) + d.slice(k); k--; }
    const out = phoneFmt(d);
    el.dataset.phd = d;
    if (out !== raw) el.value = out;
    if (focused) {
      let pos = 0, seen = 0;
      while (pos < out.length && seen < k) { if (/\d/.test(out[pos])) seen++; pos++; }
      if (k >= d.length) pos = out.length;
      try { el.setSelectionRange(pos, pos); } catch (x) { /* as above */ }
    }
    phoneMark(el, false);
  }
  document.addEventListener('input', e => { const el = e.target; if (el && el.matches && el.matches(PHONE_SEL)) phoneType(el, e); }, true);
  document.addEventListener('focusout', e => { const el = e.target; if (el && el.matches && el.matches(PHONE_SEL)) phoneMark(el, true); });
  window.__hgPhone = { fmt: phoneFmt, ok: phoneOk, digits: phoneDigits, show: phoneShow };   // for the suites

  /* ---------- v177: the catch-all error report ----------
     Anything that throws where nobody was expecting it (window.onerror, a promise nobody caught)
     writes one row to the Log tab: the message, the first lines of the stack, the screen, the app
     version, who and which device. No more than once a minute for the same message. The person
     is told one plain line, never the raw error. */
  const ERR_PLAIN = 'Something went wrong on this screen. It’s been reported.';
  const errSeen = {};
  /* An element to bind a handler to, or a throwaway object when it is not on the page: a missing
     element can never throw "Cannot set properties of null (setting 'onclick')". Declared as
     functions so they exist before anything else here runs. */
  function elOr(id) { return document.getElementById(id) || {}; }
  function qsOr(el, sel) { return (el && el.querySelector && el.querySelector(sel)) || {}; }
  const isCrash = e => e instanceof TypeError || e instanceof ReferenceError || e instanceof RangeError || e instanceof SyntaxError;
  function reportError(e, where) {
    try {
      const msg = String((e && e.message) || e || 'Unknown error').slice(0, 300), now = Date.now();
      if (/ResizeObserver loop/.test(msg)) return ERR_PLAIN;          // the browser's own, and nothing is wrong
      if (errSeen[msg] && now - errSeen[msg] < 60000) return ERR_PLAIN;
      errSeen[msg] = now;
      try { toast(ERR_PLAIN); } catch (x) { /* no strip to say it in */ }
      if (st.pin && st.staff)
        callRaw({ action: 'clienterror', message: msg, stack: String((e && e.stack) || '').split('\n').slice(0, 6).join('\n').slice(0, 900),
          screen: (current || '?') + (where ? ' (' + where + ')' : ''), version: APP_VERSION, clientId: 'err-' + uid() }).catch(() => { /* no signal: it was still said */ });
    } catch (x) { /* the reporter must never be the thing that throws */ }
    return ERR_PLAIN;
  }
  /* What to show for something that was caught: the server's or the signal's own words; for a
     fault in the app itself, the plain line, and it is reported. */
  const errSay = (e, where) => (isCrash(e) ? reportError(e, where) : (e && e.message) || ERR_PLAIN);
  window.addEventListener('error', ev => { if (ev && (ev.error || ev.message)) reportError(ev.error || ev.message, 'uncaught'); });
  window.addEventListener('unhandledrejection', ev => { const r = ev && ev.reason;
    if (!r || r.offline || r.busy || r.fatal || !(isCrash(r) || (r instanceof Error && r.constructor === Error))) return;   // the server's no and the signal are not faults
    reportError(r, 'promise'); });
  window.__hgErr = { report: reportError, say: errSay, plain: ERR_PLAIN };   // for the suites

  /* ---------- v177: a move is never refused for room ----------
     A place at or over its capacity (Settings: Cooler, MHU-1, MHU-2) asks instead: "MHU-1 shows 35
     of 35. Confirm there's room on the rail before you hang it here." There's room: move it sends
     the move with `overOk`, and the backend notes "[over capacity, confirmed by P-0xx]" on the
     deer. Cancel sends nothing. Every way of moving a deer comes through here. */
  const placeCap = place => { const s = S(); return Number(place === 'MHU-1' ? s.mhu1Cap : place === 'MHU-2' ? s.mhu2Cap : place === 'Cooler' ? s.coolerCap : 0) || 0; };
  const roomOver = (place, bnd) => { const cap = placeCap(place); if (!cap) return null;
    const me = band(bnd || ''), n = deerList().filter(d => placeOf(d) === place && band(d.Band) !== me).length;
    return n >= cap ? { n: n, cap: cap } : null; };
  /* yes(true) once somebody has confirmed there is room; yes(false) at once when there was room anyway. */
  function roomAsk(place, bnd, yes, no) {
    const o = roomOver(place, bnd);
    if (!o) return yes(false);
    const w = openSheet('<h2 id="captitle">' + esc(place) + ' shows ' + esc(o.n) + ' of ' + esc(o.cap) + '.</h2>' +
      '<p id="captext" style="font-size:18px;margin:0 0 14px">Confirm there’s room on the rail before you hang it here.</p>' +
      '<button class="btn" id="capyes" style="width:100%;margin:0 0 8px">There’s room: move it</button><button class="btn ghost" id="capno" style="width:100%">Cancel</button>');
    w.dataset.sheet = 'capask'; w.dataset.place = place;
    const y = w.querySelector('#capyes'), x = w.querySelector('#capno');
    if (y) y.onclick = () => { closeSheet(); yes(true); };
    if (x) x.onclick = () => { closeSheet(); if (no) no(); };
  }
  document.addEventListener('input', e => {       // typing something else lets go of the chip
    const t = e.target; if (!t || !t.id) return;
    const box = document.querySelector('[data-chips="' + t.id + '"]'); if (box) paintChips(box);
  });
  const noteTouch = e => {
    if (!e.isTrusted || !e.target || !e.target.closest || !$app.contains(e.target)) return;
    if (e.type === 'click') { const m = e.target.closest(MARKS); if (m) touchedEl = m; return; }
    touchedEl = e.target;
  };
  ['input', 'change', 'click'].forEach(ev => document.addEventListener(ev, noteTouch, true));
  const userEditing = () => !!(touchedEl && document.contains(touchedEl) && touchedEl.offsetParent !== null);
  /* The timing fields the server stamps on every reply differ every time by definition. Left in,
     the "nothing changed, do not repaint" test below was never true against the real backend, so
     Home was rebuilt on every 45-second poll. sameAnswer() already left them out for the cached
     screens; the home poll did not. (The test stub sends no timing fields, which is how every
     suite missed it.) */
  const money = n => '$' + (Math.round(n * 100) / 100);   // v150: one copy; four screens each had their own
  const sansTiming = o => { const c = Object.assign({}, o); delete c.ms; delete c.lockMs; delete c.fromCache; delete c.steps; return c; };   // v159: steps are timings too
  // Cheap, order-independent enough for "did anything change?", and far cheaper than diffing.
  const sigOf = o => { const s = JSON.stringify(o) || ''; let h = 5381;
    for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
    return s.length + ':' + h; };
  /* The window that matters is tiny: a finger that is DOWN, plus the moment between lifting it
     and the click being dispatched. That is when replacing the DOM throws the tap away. Holding
     off for seconds afterwards would be a different bug — the screen would sit on stale figures
     right after the action that changed them. */
  ['pointerdown', 'touchstart', 'mousedown'].forEach(ev =>
    document.addEventListener(ev, () => { pointerDown = true; lastTouch = Date.now(); }, true));
  ['pointerup', 'touchend', 'touchcancel', 'mouseup', 'pointercancel', 'click', 'keydown'].forEach(ev =>
    document.addEventListener(ev, () => { pointerDown = false; lastTouch = Date.now(); }, true));
  const QUIET_MS = 350;

  let deferred = null;
  function redraw(quiet) {
    /* A quiet redraw yields to the person using the screen — but it comes back, rather than
       dropping the update on the floor and leaving stale figures up until the next poll. */
    if (quiet && (pointerDown || Date.now() - lastTouch < QUIET_MS)) {
      if (!deferred) deferred = setTimeout(() => { deferred = null; redraw(true); }, QUIET_MS);
      return;
    }
    if (deferred) { clearTimeout(deferred); deferred = null; }
    redrawing = !!quiet;
    try {
      const busy = formInUse();
      const onCards = current === 'board' || current === 'deer';
      /* A BACKGROUND redraw never rebuilds a screen the person has entered something on. A redraw
         they asked for (quiet is false: they tapped Refresh, or an action just finished) goes
         ahead as it always did. */
      const held = !!quiet && !onCards && (busy || userEditing());
      formPaused = (busy && onCards) || held;
      if (held) { /* leave it exactly as it is; status() below says why */ }
      else if (current === 'home') showHome();
      else if (current === 'board' && !busy && !boardQuery) showBoard();
      else if (current === 'deer' && shownBand && !busy) showDeer(shownBand);
      /* The fetched screens redraw themselves by being opened again, which is what happens when
         the real answer arrives behind the cached one. Never while something is half typed. */
      // v130: a check-in opened from a drop-off card stays that drop-off's check-in when redrawn.
      else if (current === 'intake' && (intakeDrop || intakeFin) && !document.querySelector('input:focus, select:focus, textarea:focus')) showIntake(intakeDrop, intakeFin);
      /* v155: not the board with a form open on one of its cards. "current === 'board' && !busy"
         above was meant to hold it, but a held board fell through to here and was rebuilt anyway
         whenever no field had the focus, throwing a half-filled form away. A redraw somebody
         asked for (quiet is false) goes ahead as it always did. */
      else if (GO[current] && !(quiet && busy && onCards) && !document.querySelector('input:focus, select:focus, textarea:focus')) GO[current]();
      /* Nothing repainted the strip, because nothing repainted — so say it here, or a held screen
         looks exactly like a screen with no news. */
      if (formPaused) status();
      // v130: and the banner about a hunter's text must reach a screen that is not being redrawn.
      else if (((st.home || {}).hunterTexts || {}).unanswered || document.getElementById('htban')) status();
    } finally { redrawing = false; }
  }
  // v130: the banner is redrawn with the status strip, so its tap is caught here, once.
  document.addEventListener('click', e => {
    if (!(e.target && e.target.closest && e.target.closest('#htban'))) return;
    const ht = (st.home || {}).hunterTexts || {};
    if (ht.unanswered === 1 && ht.phone) showDropTexts(ht.phone, '', null, true);
    // v135 (backend 123): a processor's own conversation is opened by its drop-off or its deer, never a number.
    else if (ht.unanswered === 1 && ht.drop) showDropTexts(ht.drop);
    else if (ht.unanswered === 1 && ht.band) showDropTexts(ht.band, '', () => showHome());
    else showHunterInbox(ht.inquiry && ht.inquiry >= ht.unanswered ? 'inquiry' : undefined);
  });
  // Exposed so the tests can fire the 45-second poll's redraw without waiting 45 seconds for it.
  window.__hgRedraw = redraw;
  /* v169: "Updated 5:14 AM" today, the date as well on another day. */
  function syncedWords() {
    const t = st.synced ? parse(st.synced) : null; if (!t) return '—';
    const same = t.toDateString() === new Date().toDateString();
    return (same ? '' : (t.getMonth() + 1) + '/' + t.getDate() + ' ') + t12(('0' + t.getHours()).slice(-2) + ':' + ('0' + t.getMinutes()).slice(-2));
  }
  window.addEventListener('online', flush);
  /* v169 (Joe: "When the app comes back to the screen ... refresh the alerts, counts and home screen
     right away"). Send what is queued, then fetch, rather than letting the send hold the fetch off. */
  const backAgain = () => { if (document.hidden || !st.pin || !st.staff) return;
    Promise.resolve(flush()).catch(() => {}).then(() => { if (current === 'home' || current === 'board') return refresh(true); return freshCounts(); }).catch(() => {}); };
  document.addEventListener('visibilitychange', backAgain);
  window.addEventListener('pageshow', e => { if (e.persisted) backAgain(); });
  window.addEventListener('focus', backAgain);
  setInterval(() => { if (!document.hidden && (current === 'home' || current === 'board')) { flush(); if (!flushing) refresh(true); } }, 45000);

  /* How long ago, in words. For the queue list: "4 minutes ago" tells somebody whether an entry
     is stuck or just made, which a clock time does not. */
  const sinceWords = ms => {
    const m = Math.floor((Date.now() - ms) / 60000);
    if (!(ms > 0) || m < 1) return 'just now';
    if (m < 60) return m + (m === 1 ? ' minute ago' : ' minutes ago');
    const h = Math.floor(m / 60);
    if (h < 24) return h + (h === 1 ? ' hour ago' : ' hours ago');
    const d = Math.floor(h / 24);
    return d + (d === 1 ? ' day ago' : ' days ago');
  };

  /* ---------- v143: two message icons at the top of every screen ----------
     Joe, 24 November: "add two message icons to the top bar on every screen, like Facebook's."
     Team (two speech bubbles, green): unread team chat and direct messages, for everyone but a
     view-only sign-in. Hunters (a phone with a text on it, orange): hunters' texts waiting on an
     answer, only for the people who can see those texts — managers, intake, and whoever owns a
     conversation — and counting only what the server already says is theirs (backend 123). A red
     number when there is one, "9+" above nine, nothing at zero. Each has its word underneath, so
     nobody has to learn which picture is which. */
  const SVG_TEAM = '<svg viewBox="0 0 32 32" width="30" height="30" aria-hidden="true"><path fill="currentColor" d="M4 5h15a3 3 0 0 1 3 3v8a3 3 0 0 1-3 3h-7l-5 4v-4H4a3 3 0 0 1-3-3V8a3 3 0 0 1 3-3z"/>' +
    '<path fill="currentColor" opacity=".55" d="M24 12h4a3 3 0 0 1 3 3v7a3 3 0 0 1-3 3h-1v4l-5-4h-6a3 3 0 0 1-2.8-2H19a5 5 0 0 0 5-5z"/></svg>';
  const SVG_HUNTER = '<svg viewBox="0 0 32 32" width="30" height="30" aria-hidden="true"><rect x="8" y="2" width="16" height="28" rx="3.5" fill="currentColor"/>' +
    '<rect x="10.5" y="6" width="11" height="17" rx="1" fill="#fff"/><rect x="12.5" y="9" width="7" height="2" rx="1" fill="currentColor"/>' +
    '<rect x="12.5" y="13" width="7" height="2" rx="1" fill="currentColor"/><rect x="12.5" y="17" width="4.5" height="2" rx="1" fill="currentColor"/><circle cx="16" cy="26.5" r="1.4" fill="#fff"/></svg>';
  const SVG_INQUIRY = '<svg viewBox="0 0 32 32" width="30" height="30" aria-hidden="true"><path fill="currentColor" d="M6 3h20a4 4 0 0 1 4 4v13a4 4 0 0 1-4 4H15l-7 6v-6H6a4 4 0 0 1-4-4V7a4 4 0 0 1 4-4z"/>' +
    '<path fill="#fff" d="M16 6.5c-2.9 0-4.8 1.7-5 4.2h2.7c.1-1.1.9-1.8 2.2-1.8 1.2 0 2 .7 2 1.6 0 .8-.4 1.3-1.5 2-1.4.9-2 1.8-1.9 3.4v.6h2.6v-.5c0-.9.4-1.4 1.5-2.1 1.4-.9 2.2-2 2.2-3.5 0-2.3-1.9-3.9-4.8-3.9z"/><circle cx="16.2" cy="19.6" r="1.7" fill="#fff"/></svg>';
  function micoCss() {
    if (document.getElementById('mico-css')) return;
    const c = document.createElement('style'); c.id = 'mico-css';
    c.textContent = 'header.top .topmsg{margin-left:auto;display:flex;gap:6px;align-items:flex-start;flex:none}' +
      '.mico{position:relative;display:flex;flex-direction:column;align-items:center;justify-content:center;min-width:54px;min-height:54px;padding:4px 4px 2px;border:0;border-radius:12px;background:transparent;font:inherit;cursor:pointer;-webkit-tap-highlight-color:transparent}' +
      '.mico.team{color:var(--green-dark,#363C17)}.mico.hunter{color:#B8600F}.mico.inquiry{color:#2B5F8A}' +
      '.mico .mword{font-size:11.5px;font-weight:700;line-height:1.1;margin-top:1px}' +
      '.mico .mbadge{position:absolute;top:0;right:2px;min-width:21px;height:21px;padding:0 5px;box-sizing:border-box;border-radius:11px;background:#B3261E;color:#fff;font-size:13px;font-weight:700;line-height:21px;text-align:center;box-shadow:0 0 0 2px var(--paper,#F9F6EE)}' +
      '.mico:active{background:rgba(0,0,0,.06)}';
    document.head.appendChild(c);
  }
  /** What each icon counts for the person signed in; null when that icon is not theirs to see. */
  const msgCounts = () => {
    const h = st.home || {}, ht = h.hunterTexts || null, n = v => Math.max(0, Math.round(Number(v) || 0));
    if (!st.staff || isViewer()) return { team: null, hunter: null, inquiry: null };
    const see = atDoor() || (ht && ht.mine);
    /* v169 (backend 146): what this person has not opened. Until v169 Hunters and Inquiry counted
       the conversations waiting on a reply (and Inquiry the numbers to approve too), which reading
       never changes: Joe, "unread message counts don't clear after the messages are read". The
       waiting ones are the red banner; the numbers to approve are Home's tile. */
    if (ht && ht.unread != null) return { team: n(h.unread), hunter: see ? n(ht.unread) : null, inquiry: see ? n(ht.inquiryUnread) : null, word: 'unread' };
    const q = Math.min(n(ht && ht.inquiry), n(ht && ht.unanswered));   // a backend before 146
    return { team: n(h.unread), hunter: see ? n(ht && ht.unanswered) - q : null, inquiry: see ? q : null, word: 'waiting on a reply' };
  };
  function msgIconsHtml() {
    micoCss();
    const c = msgCounts();
    const one = (id, cls, n, word, what, tail, svg) => n === null ? '' :
      '<button type="button" class="mico ' + cls + '" id="' + id + '" aria-label="' + what + (n ? ': ' + n + ' ' + tail : '') + '">' + svg +
      (n ? '<span class="mbadge" data-n="' + n + '">' + (n > 9 ? '9+' : n) + '</span>' : '') + '<span class="mword">' + word + '</span></button>';
    return one('mico-team', 'team', c.team, 'Team', 'Team messages', 'unread', SVG_TEAM) +
      // v169: unread from backend 146 on; an older backend's counts are still the ones waiting.
      one('mico-hunter', 'hunter', c.hunter, 'Hunters', 'Messages from hunters', c.word, SVG_HUNTER) +
      one('mico-inquiry', 'inquiry', c.inquiry, 'Inquiry', 'Hunter inquiries', c.word, SVG_INQUIRY);
  }
  /* The number on the app's own icon, where the phone has one: Android, Chrome on a computer, and
     an iPhone with the app on its Home Screen. The two counts together; cleared at nothing. */
  let badgeShown = -1;
  function appBadge(n) {
    try {
      const p = n > 0 ? (navigator.setAppBadge && navigator.setAppBadge(n)) : (navigator.clearAppBadge && navigator.clearAppBadge());
      if (p && p.catch) p.catch(() => {});
    } catch (e) { /* a phone that has no badge */ }
  }
  /* Drawn again in place, without touching the rest of the screen, and only when the numbers have
     changed, so a finger on its way to an icon is never beaten to it. */
  function paintMsgIcons() {
    const box = document.getElementById('topmsg');
    if (box) { const html = msgIconsHtml(); if (box.innerHTML !== html && box._h !== html) box.innerHTML = html; box._h = html; }
    const c = msgCounts(), total = (c.team || 0) + (c.hunter || 0) + (c.inquiry || 0);
    if (total !== badgeShown) { badgeShown = total; appBadge(total); }
  }
  document.addEventListener('click', e => {
    const b = e.target && e.target.closest && e.target.closest('.mico'); if (!b) return;
    if (b.id === 'mico-team') showMessages(); else if (b.id === 'mico-hunter') showHunterInbox(); else if (b.id === 'mico-inquiry') showHunterInbox('inquiry');
  });
  /* The counts are kept fresh on every screen: each minute while the app is open and showing, at
     once when a notification arrives, and at once when the app comes back to the front. Home and
     the board take the whole refresh, as their own poll does; any other screen takes only the two
     numbers, so nothing somebody is filling in is redrawn under them. */
  let countsBusy = false;
  async function freshCounts() {
    if (countsBusy || !st.pin || !st.staff || document.hidden || !navigator.onLine) return;
    countsBusy = true;
    try {
      if (current === 'home' || current === 'board') { if (!flushing) await refresh(true); }
      else {
        const out = await askHome();   // v150: shared with a refresh already in flight
        // v169: the whole answer, so the alerts are fresh too when Home is next drawn.
        if (st.staff && st.home) { st.home = out; st.synced = stamp(); save(); }
      }
      status();
    } catch (e) { /* the next one will try again */ }
    finally { countsBusy = false; paintMsgIcons(); }
  }
  window.__hgCounts = freshCounts;   // so a test can fire it without waiting a minute
  /* v169: the counts that come with a conversation (backend 146), put up at once. */
  function applyCounts(c) {
    if (!c || !st.staff || !st.home) return;
    if (c.unread != null) st.home.unread = c.unread;
    if (c.hunterTexts) st.home.hunterTexts = c.hunterTexts;
    save(); paintMsgIcons(); try { status(); } catch (e) {}
  }
  // v150: on Home and the board the 45-second poll already brings the counts, so this one stands down there.
  setInterval(() => { if (current !== 'home' && current !== 'board') freshCounts(); }, 60000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) freshCounts(); });
  window.addEventListener('pageshow', () => freshCounts());
  if (navigator.serviceWorker && navigator.serviceWorker.addEventListener)
    navigator.serviceWorker.addEventListener('message', e => { if (e && e.data && e.data.hgPush) freshCounts(); });

  /* ---------- v155: a tap on a notification opens what it is about ----------
     Until now a tap only brought the app to the front, and the person found the message through
     a tile on Home. Those tiles are gone, so the tap does the finding. sw.js hands over the
     notification's tag and nothing else. What each tag opens is what its icon would lead to:
       msg-<channel>            that team or direct conversation
       hunter-msg/wait/take-..  the hunter's conversation, for the people who see numbers;
                                otherwise the one conversation waiting, or the right list
       deer-msg-<band>          the conversation on that deer
       drop-msg-<id>            the conversation on that drop-off
       confq-.., conf-overdue   deer owing a number, and numbers to approve
       drop-.., drop-esc-..     Home, where the drop-off card is
     Anything else opens nothing. And nothing is opened over a form somebody is filling in. */
  function openFromTag(tag) {
    tag = String(tag || '');
    if (!tag || !st.pin || !st.staff || isViewer()) return false;
    const ht = (st.home || {}).hunterTexts || {}, sees = atDoor() || !!ht.mine;
    let m;
    if ((m = tag.match(/^msg-(.+)$/))) showThread(m[1]);
    else if (/^(confq|conf-overdue)/.test(tag)) showConfOwed();
    else if ((m = tag.match(/^deer-msg-(.+)$/))) showDropTexts(m[1], '', () => showHome());
    else if ((m = tag.match(/^drop-msg-(.+)$/))) showDropTexts(m[1]);
    else if ((m = tag.match(/^hunter-(?:msg|wait|take)-(\d{10})$/)) && atDoor()) showDropTexts(m[1], '', null, true);
    else if (/^hunter-/.test(tag) && sees) {
      if (ht.unanswered === 1 && ht.drop) showDropTexts(ht.drop);
      else if (ht.unanswered === 1 && ht.band) showDropTexts(ht.band, '', () => showHome());
      else showHunterInbox(ht.inquiry && ht.inquiry >= ht.unanswered ? 'inquiry' : undefined);
    }
    else if (/^drop-/.test(tag)) showHome();
    /* v171 (backend 148): an undo, void, discard or correction alert opens that deer's card; one
       with no deer (a 40-hour override) opens the Day view; the hours alerts open the flagged shifts. */
    else if ((m = tag.match(/^eye-([^-]+)-/)) && m[1] !== 'x') showDeer(m[1]);
    else if (/^eye-x-/.test(tag) && isMgr()) showDay();
    else if (/^(ot40|ot36|autoclose|notclean|clockfix|closeflag)-/.test(tag) && isMgr()) showHoursFlags();
    /* v174 (backend 151): a refusal somebody wants a manager for; an approval coming back to the
       person who was stopped; the day's unrecorded work. */
    else if ((m = tag.match(/^stop-(.+)$/)) && isMgr()) showStop(m[1]);
    else if (/^wreview-/.test(tag) && isMgr()) showWeightReviews();   // v180 (backend 157): a yield confirmed at the bench
    else if (/^nolug-/.test(tag) && isMgr()) showNoLug();   // v181 (backend 158): a deer on the bench with no lug
    else if ((m = tag.match(/^stopok-(.+)$/))) { if (stopNow && stopNow.id === m[1] && document.getElementById('hgstop')) stopAsk(); else return false; }
    else if (/^day-\d{4}-\d\d-\d\d$/.test(tag) && isMgr()) showDay();
    else return false;
    return true;
  }
  function tapOpen(tag) {
    if (!tag || tag === 'print') return false;
    if (formInUse() || userEditing()) { toast('Finish what you are doing here. The message is under the icons at the top.'); return false; }
    return openFromTag(tag);
  }
  window.__hgTap = tapOpen;   // so a test can tap a notification
  if (navigator.serviceWorker && navigator.serviceWorker.addEventListener)
    navigator.serviceWorker.addEventListener('message', e => { if (e && e.data && e.data.hgTap) tapOpen(e.data.tag); });

  function status() {
    paintMsgIcons();
    const el = document.getElementById('sync');
    if (!el) return;
    const waiting = st.outbox.filter(x => !x.error), bad = st.outbox.filter(x => x.error);
    /* The count alone told you something was stuck without telling you WHAT, which is how a deer
       sat unsent on a phone all morning with nobody able to say which one. Tapping it opens the
       list (Joe, 8 November). */
    const queue = waiting.length
      ? '<button class="plain" id="qbtn"><span class="pill wait">' + waiting.length + ' waiting to send</span>' +
        ' <span class="status">' + (st.queueOpen ? 'hide' : 'what’s waiting?') + '</span></button> ' +
        (navigator.onLine ? '' : '<span class="status">No signal. They\'ll send on their own.</span>') +
        (navigator.onLine && st.busy && Date.now() - st.busy.at < 120000 ? '<span class="status" id="busynote">The server is busy. They\'ll send on their own.</span>' : '') +
        '<div id="qbox"' + (st.queueOpen ? '' : ' hidden') + ' style="margin-top:6px">' +
        waiting.map(i => '<div class="trow"><div><b>' + esc(i.label || i.action) + '</b><br>' +
          '<span class="status">' + esc(sinceWords(i.created)) +
          (i.by && i.by !== st.number
            ? ' · entered by ' + esc(i.by) + ', so it waits until they sign in on this device'
            : '') + '</span></div></div>').join('') +
        '<p class="status">Nothing here is lost. Each one sends itself as soon as there is signal, ' +
        'and the deer it belongs to already shows on the board marked <b>not sent yet</b>.</p>' +
        '<button class="btn ghost" id="qnow">Try sending now</button></div>'
      /* Offline with an empty outbox used to read "Everything sent", which is true and still
         misleading: nothing is coming IN either, so the screen is frozen at whatever it last
         fetched. Say so. */
      : (navigator.onLine
          ? '<span class="pill">Everything sent</span> <button type="button" class="plain" id="updnow" style="padding:0;text-decoration:none"><span class="status">Updated ' + esc(syncedWords()) + ' ↻</span></button>'
          : '<span class="pill wait" id="offline">Offline</span> <span class="status">last updated ' + esc(syncedWords()) + '. Nothing is updating until there is signal.</span>');
    /* v130 (Joe, 21 November): "the notification at the top of our screens, 'unanswered message
       from a hunter', so we know". On every screen, for the people who can answer, until somebody
       replies or says no reply is needed. Not on the conversation it is about. */
    const ht = (st.home || {}).hunterTexts;
    const htBan = ht && ht.unanswered > 0 && current !== 'huntertexts' &&
      !(ht.unanswered === 1 && !ht.phone && (current === 'droptexts' || current === 'deertexts'))
      ? '<button class="htban" id="htban"><b>Unanswered message from a hunter</b><span>' + esc(ht.who || 'A hunter') +
        (ht.unanswered > 1 ? ' and ' + (ht.unanswered - 1) + ' more' : '') + ' · tap to read and reply</span></button>' : '';
    setTimeout(() => { const u = document.getElementById('updnow'); if (u) u.onclick = () => { u.disabled = true; u.innerHTML = '<span class="status">Updating…</span>'; refresh(false).then(() => status(), () => status()); }; }, 0);
    el.innerHTML = htBan + stationPill() + queue +
      /* v116. Stays until somebody says the band on the carcass has been replaced: a toast is gone
         in seconds, and this is two deer about to be mixed up. */
      (st.reband || []).filter(r => !r.done && (!r.by || r.by === st.number)).map(r =>
        '<div class="note bad" data-rb="' + esc(r.id) + '"><b>Band ' + esc(r.from) + ' was already in use.</b> ' +
        'Another phone checked a deer in under that number first, so this deer is recorded as <b>' + esc(r.to) + '</b>. ' +
        'The band you printed is wrong. Print it again and replace it, or the two deer will be mixed up.<br>' +
        (r.print ? '<button class="btn" data-rbprint="' + esc(r.id) + '" style="margin-top:6px">Print band ' + esc(r.to) + '</button> ' : '') +
        '<button class="plain" data-rbdone="' + esc(r.id) + '">Done, the band is replaced</button></div>').join('') +
      /* A refused entry is a real deer somebody typed in at the door. This used to offer one
         button — "Remove it" — with no confirmation and no way to put right whatever was wrong,
         so the obvious tap destroyed the record. Twice, on 8 November. Now it says what to do
         first, and discarding asks. */
      /* Everything the person typed is still sitting in this entry — the refusal never deleted it,
         it only stopped it being sent. So the first offer is to send it again, which is the whole
         record recovered without anybody retyping it, and is what rescues an entry refused by a
         rule that has since been fixed. */
      bad.map(i => '<div class="note bad">' + esc(i.label) + ' was not accepted: ' + esc(i.error) +
        '<br><span class="status">Everything typed is still here. Put right whatever it objected to, then send it again.</span><br>' +
        /* v114 (Joe, 16 November): a check-in refused for its weight could be sent again but not
           changed, so it could never go through. The weight is the one thing wrong with it, so
           the weight is what is offered here. */
        (i.action === 'intake' && /intake weight/i.test(i.error)
          ? '<label for="fw_' + esc(i.clientId) + '" style="margin-top:6px">Weight (lb) <span class="hint">it was typed as ' + esc((i.fields || {}).intakeWeight) + '. Correct it, or clear it to leave the weight blank</span></label>' +
            '<input id="fw_' + esc(i.clientId) + '" type="number" inputmode="decimal" min="0" max="500" step="0.1" value="' + esc((i.fields || {}).intakeWeight) + '">' +
            '<div class="err" id="fwe_' + esc(i.clientId) + '"></div>' +
            '<button class="btn" data-fixw="' + esc(i.clientId) + '" style="margin-top:6px">Save the weight and send it again</button> '
          : '') +
        '<button class="btn' + (i.action === 'intake' && /intake weight/i.test(i.error) ? ' ghost' : '') + '" data-retry="' + esc(i.clientId) + '" style="margin-top:6px">Send it again</button> ' +
        '<button class="plain" data-drop="' + esc(i.clientId) + '">Discard it</button></div>').join('') +
      /* Shown only after something was actually slow, and only for a few minutes. It is for
         telling somebody what happened, not decoration. */
      /* Say it out loud when the screen is deliberately holding still, so a frozen board is never
         mistaken for a quiet one. */
      (formPaused ? '<div class="note warn" style="margin-top:6px;font-size:13px">Holding this screen still while you fill that form in. It updates again as soon as you save or cancel.</div>' : '') +
      (st.slow && Date.now() - st.slow.at < 300000
        ? '<div class="note warn" style="margin-top:6px;font-size:13px">Last slow screen: <b>' + esc(st.slow.action) + '</b> took ' +
          (st.slow.total / 1000).toFixed(1) + 's · server ' + (st.slow.ms / 1000).toFixed(1) + 's' +
          (st.slow.lockMs > 300 ? ' (waiting on another request ' + (st.slow.lockMs / 1000).toFixed(1) + 's)' : '') +
          ' · connection ' + (Math.max(0, st.slow.total - st.slow.ms) / 1000).toFixed(1) + 's' +
          ((st.slow.steps || []).length ? ' <span id="slowsteps">· most of it: ' + st.slow.steps.map(x => esc(x[0]) + ' ' + (x[1] / 1000).toFixed(1) + 's').join(', ') + '</span>' : '') + '</div>'
        : '');
    el.querySelectorAll('[data-rbprint]').forEach(b => b.onclick = () => {
      const r = (st.reband || []).find(x => x.id === b.dataset.rbprint);
      if (r && r.print) printBand(r.print, true);
    });
    el.querySelectorAll('[data-rbdone]').forEach(b => b.onclick = () => {
      const r = (st.reband || []).find(x => x.id === b.dataset.rbdone);
      if (r) { r.done = true; save(); status(); }
    });
    el.querySelectorAll('[data-drop]').forEach(b => b.onclick = () => {
      const it = st.outbox.find(x => x.clientId === b.dataset.drop);
      const what = it ? (it.label || it.action) : 'this entry';
      // Name what goes, and make it a decision rather than a reflex.
      if (!confirm('Discard "' + what + '"?\n\nThis throws away what was typed. It cannot be got back, and if the deer is in the cooler it will have no record at all.')) return;
      st.outbox = st.outbox.filter(x => x.clientId !== b.dataset.drop); save(); status();
    });
    el.querySelectorAll('[data-fixw]').forEach(b => b.onclick = () => {
      const it = st.outbox.find(x => x.clientId === b.dataset.fixw);
      if (!it) return;
      const w = (document.getElementById('fw_' + it.clientId) || {}).value || '';
      if (!weightOk(w)) { document.getElementById('fwe_' + it.clientId).textContent = 'Enter a weight up to 500 lb, or clear it.'; return; }
      b.disabled = true; b.textContent = 'Sending…';
      it.fields = Object.assign({}, it.fields, { intakeWeight: w });
      it.error = '';
      noToast(); save(); flush();
    });
    el.querySelectorAll('[data-retry]').forEach(b => b.onclick = () => {
      const it = st.outbox.find(x => x.clientId === b.dataset.retry);
      if (!it) return;
      b.disabled = true; b.textContent = 'Sending…';
      it.error = '';          // back in the queue; flush() skips anything still carrying an error
      noToast(); save(); flush();
    });
    const qb = document.getElementById('qbtn');
    if (qb) qb.onclick = () => { st.queueOpen = !st.queueOpen; save(); status(); };
    const qn = document.getElementById('qnow');
    /* No Remove here, deliberately. An errored entry was refused and is dead; a waiting one is a
       real deer somebody checked in, and a tap that quietly throws it away is the last thing this
       screen should offer. */
    if (qn) qn.onclick = () => { qn.disabled = true; qn.textContent = 'Sending…'; flush(); };
  }
  /* Messages used to be written into #msg at the top of the frame and the page was scrolled to
     the top so they could be read. On a long screen — the board with two dozen deer on it — that
     threw the reader back to the first card every time anything was saved. Joe, 8 November:
     "randomly scrolls the user to the top of the page, quite annoying." It was not random; it was
     every toast.

     Now it lands in a fixed strip over the bottom of the viewport, visible wherever the person
     happens to be, and NOTHING scrolls. Falls back to the old inline slot if the strip is missing,
     so an older index.html still shows messages rather than swallowing them. */
  let toastT = null;
  // v117: a refusal is toasted now, so sending the entry again takes that toast down.
  function noToast() { const el = document.getElementById('toast'); if (el) el.innerHTML = ''; }
  function toast(msg, ok) {
    const html = '<div class="note ' + (ok ? 'ok' : 'bad') + '">' + esc(msg) + '</div>';
    const el = document.getElementById('toast');
    if (!el) { const m = document.getElementById('msg'); if (m) m.innerHTML = html; return; }
    el.innerHTML = html;
    clearTimeout(toastT);
    toastT = setTimeout(() => { if (el.innerHTML === html) el.innerHTML = ''; }, 6000);
  }

  // The deer as the server last sent them, with anything still waiting to send applied on top.
  function deerList() {
    const list = (st.home.deer || []).map(d => Object.assign({}, d));
    const by = b => list.find(d => band(d.Band) === b && d.Status !== 'Released');
    st.outbox.filter(x => !x.error).forEach(x => {
      const f = x.fields, b = band(f.band);
      if (['preop', 'opssop', 'corrective', 'log', 'reject'].indexOf(x.action) >= 0) return;
      if (!b) return;
      const d = by(b);
      if (x.action === 'intake' && !d) list.push({ Band: b, Intake: x.at, 'Quick check-in': f.quick ? x.at : '', 'Hunter number': f.hunterNumber, 'Hunter name': f.hunterName || ((f.firstName || '') + ' ' + (f.lastName || '')).trim(), 'MassWildlife confirmation': f.confirmation, Deer: f.deer, Type: f.type, 'Intake weight (lb)': f.intakeWeight, 'Weighed as': f.weighedAs, 'Pork fat added': f.porkFat ? 'Yes' : (f.type === 'Donated' ? 'Yes' : 'No'),
        // Carried so a check-in made with no signal still shouts about the rack on the card the
        // skinner is about to read — that is the whole point of asking at the door.
        'Skull kept': f.skull === true ? 'Yes' : f.skull === false ? 'No' : '',
        'Skin first': f.skinFirst ? 'Yes' : '', 'Skin first reason': f.skinFirstReason || '',   // v176
        Location: 'Cooler', Status: 'Hanging', pending: true });
      if (!d) return;
      d.pending = true;
      if (x.action === 'intake' && f.completes) d['Check-in finished'] = x.at;   // v163
      if (x.action === 'move') { d.Location = f.to; d['Moved at'] = x.at; }
      if (x.action === 'offrail') { d.Location = ''; }   // v173
      if (x.action === 'checkout') { d.Status = 'Released'; d.Released = x.at; d['Released to'] = f.to; d.Location = ''; }   // v173
      const lugOf = n => num(n) >= 1 ? ('0' + Math.round(num(n))).slice(-2) : '';
      // v129: skinning started, with its lug. Not "skinned" until the finish below.
      if (x.action === 'skinbegin') { d['Skinning started'] = x.at; d['Skinning by'] = (f.skinner || st.staff.number) + ' ' + (f.skinnerName || st.staff.name); if (lugOf(f.lug)) d['Lug'] = lugOf(f.lug); }
      if (x.action === 'skin') { d['Skinner'] = f.skinner || st.staff.number; d['Skinner name'] = f.skinnerName || st.staff.name; d['Skinned at'] = x.at; d['Skinned at station'] = 'Yes'; if (lugOf(f.lug)) d['Lug'] = lugOf(f.lug); if (num(f.weight) > 0) d['Carcass weight (lb)'] = f.weight;
        if (PLACES.indexOf(f.to) >= 0) { d.Location = f.to; d['Moved at'] = x.at; } }   // v173: hung where the skinner said
      if (x.action === 'carcassweight' && num(f.weight) > 0) d['Carcass weight (lb)'] = f.weight;   // v139
      if (x.action === 'start') {
        if (f.skinned && !d['Skinner']) { d['Skinner'] = f.skinner || f.processor || st.staff.number; d['Skinner name'] = f.skinnerName || f.processorName || st.staff.name; d['Skinned at'] = x.at; }
        d.Status = 'Processing'; d['Processing started'] = x.at; d['Processor number'] = f.processor || st.staff.number; d.Butcher = f.processorName || st.staff.name; d['Carcass weight (lb)'] = f.weight;
        if (f.notWeighed === true && !(num(f.weight) > 0)) { d['Not weighed'] = 'Yes'; d['Not weighed reason'] = f.notWeighedReason || ''; }   // v180
        if (num(f.lug) >= 1) d['Lug'] = ('0' + Math.round(num(f.lug))).slice(-2);
        if ((f.lugs && f.lugs.length) || num(f.lug) >= 1 || lugsOfD(d).length) d.Location = ''; }   // v173: broken down, off the rail
      if (x.action === 'finish') { d.Status = 'Ready'; d.Location = ''; d['Pounds packaged'] = f.total; d.Packages = num(f.groundPackages) + num(f.intactPackages); }
      if (x.action === 'release') { d.Status = 'Released'; d.Released = x.at; d['Released to'] = f.to; }
    });
    return list;
  }

  /* ---------- frame ---------- */
  let current = '';
  /* What screen the page is actually showing, including WHICH deer when it is a deer. frame()
     compares it against what is being drawn to tell a navigation from a repaint of the screen
     somebody is already on. See the scroll note at the foot of frame(). */
  let frameKey = '';
  let threadTimer = null;
  const stopThread = () => { if (threadTimer) { clearInterval(threadTimer); threadTimer = null; } };
  /* v130 (Joe, 21 November): "a back button instead of just a home button". The screens somebody
     came through, newest last. frame() adds the one being left; Back opens the newest that can be
     opened again by name: Home, the board, a deer, and everything on GO. A form reached from one
     of those (a text thread, a turn-away) is not kept: Back from the screen after it goes to the
     screen before it. Home empties the list, so Back never loops. */
  let navTrail = [], navBacking = false, navHere = null;
  const navOpen = e => e.name === 'home' ? (showHome(), true)
    : e.name === 'deer' && e.ident ? (showDeer(e.ident), true)
    : typeof GO[e.name] === 'function' ? (GO[e.name](), true) : false;
  function goBack() {
    navBacking = true;
    try {
      while (navTrail.length) { const e = navTrail.pop(); try { if (navOpen(e)) return; } catch (x) { /* try the one before */ } }
      showHome();
    } finally { navBacking = false; }
  }
  /* v162 (Joe, 29 November): the drop-off line, slim, at the top of every screen. Hunters ring and
     text that one number, so whoever is holding a phone or standing at the print station can
     read it off or hand it on. From the Settings row "Drop-off phone" (backend `textLine`). */
  function dropLineHtml() {
    const line = String(S().textLine || '').trim();
    if (!line) return '';
    const digits = line.replace(/\D/g, ''), tel = digits.length === 10 ? '+1' + digits : digits;
    return '<div class="dropline" id="dropline"><button type="button" id="droplinebtn" aria-expanded="false" aria-controls="droplinemenu">Drop-off line: <b>' + esc(line) + '</b></button>' +
      '<div class="droplinemenu" id="droplinemenu" hidden><a class="btn" id="dropcall" href="tel:' + esc(tel) + '">Call</a>' +
      '<button type="button" class="btn alt" id="dropcopy">Copy</button></div></div>';
  }
  function wireDropLine() {
    const bt = document.getElementById('droplinebtn'), menu = document.getElementById('droplinemenu');
    if (!bt || !menu) return;
    const line = String(S().textLine || '').trim();
    const shut = () => { menu.hidden = true; bt.setAttribute('aria-expanded', 'false'); };
    bt.onclick = e => { e.stopPropagation(); menu.hidden = !menu.hidden; bt.setAttribute('aria-expanded', menu.hidden ? 'false' : 'true'); };
    elOr('dropcall').onclick = () => setTimeout(shut, 300);
    elOr('dropcopy').onclick = async e => {
      e.stopPropagation();
      let ok = false;
      try { if (navigator.clipboard && navigator.clipboard.writeText) { await navigator.clipboard.writeText(line); ok = true; } } catch (x) {}
      if (!ok) { try { const t = document.createElement('textarea'); t.value = line; t.setAttribute('readonly', ''); t.style.position = 'fixed'; t.style.opacity = '0';
        document.body.appendChild(t); t.select(); ok = document.execCommand('copy'); t.remove(); } catch (x) {} }
      shut();
      toast(ok ? 'Copied ' + line : 'Could not copy. The number is ' + line, ok);
    };
  }
  document.addEventListener('click', e => { const m = document.getElementById('droplinemenu');
    if (m && !m.hidden && !(e.target.closest && e.target.closest('#dropline'))) { m.hidden = true; const b = document.getElementById('droplinebtn'); if (b) b.setAttribute('aria-expanded', 'false'); } });
  function frame(name, title, body, noBack, ident) {
    stopThread();
    const key = name + (ident == null ? '' : '|' + ident);
    const sameScreen = key === frameKey;
    if (name === 'home') navTrail = [];
    else if (!sameScreen && !navBacking && navHere && navHere.key !== key) { navTrail.push(navHere); if (navTrail.length > 30) navTrail.shift(); }
    navHere = { name: name, ident: ident == null ? null : ident, key: key };
    frameKey = key;
    current = name;
    honestNav(name);
    touchedEl = null;   // a screen being drawn is a save, a cancel or a navigation: nothing entered yet
    $app.innerHTML = dropLineHtml() +
      '<header class="top"><img src="icon-192.png" alt=""><div><div class="who">' + esc(st.staff && st.staff.name) + ' · ' + esc(st.staff && st.staff.number) + '</div>' +
      /* Sign out left the header in v99. It was a 59 by 18 px link beside the version number, at
         the top of every screen, acting on one touch: a gloved thumb reaching for Home signed
         people out, and signing back in needs signal and a PIN. It is at the foot of Home now. */
      '<div class="sub">Home Ground Facility ' + esc(APP_VERSION) + '</div></div>' +
      '<div class="topmsg" id="topmsg">' + msgIconsHtml() + '</div></header>' +   // v143: the two message icons
      /* v130: two real buttons, side by side, that stay at the top of the screen while it scrolls.
         It was one underlined word, "Home", that scrolled away with the page. */
      (noBack ? '' : '<nav class="navrow"><button class="navb" id="back-btn">← Back</button><button class="navb" id="home-btn">⌂ Home</button></nav>') +
      (title ? '<h1>' + title + '</h1>' : '') +
      (st.staff && st.staff.demo ? '<div class="note warn"><b>Demo sign-in.</b> Practice data: nothing here goes into the real Facility Log.</div>' : '') +
      '<div id="sync" class="status"></div><div id="msg"></div>' + body;
    wireDropLine();
    const hb = document.getElementById('home-btn');
    if (hb) hb.onclick = () => showHome();
    const bb = document.getElementById('back-btn');
    if (bb) bb.onclick = () => goBack();
    status();
    /* Jump to the top when the person NAVIGATED here. Never when the screen they are already
       reading is simply being drawn again. Being thrown back to the first card while working down
       the board is one of the things that made the app feel like it was fighting back (Joe,
       7 November).

       The `redrawing` flag covered the 45-second poll and nothing else, which left the commonest
       case of all still broken: tapping a deer on the board to open its row calls showBoard()
       straight out, so the flag is false, so the page went to the top while the row expanded
       somewhere below the fold. Same for the band-colour chips and for Undo. Joe, 10 November,
       tapping a deer four down the list: "I just clicked on deer board and it scrolled to the top
       again. Is there a permanent fix for this?"

       It is permanent because it no longer depends on a caller remembering to set a flag. The
       screen's own identity decides: drawing 'board' while already on 'board' keeps the scroll,
       whoever asked for it and for whatever reason. A screen that shows one of many things passes
       what it is showing as `ident`, so moving from one deer to another still counts as going
       somewhere and still lands at the top. A new screen that forgets to pass one degrades to
       keeping the scroll, which is the safe direction. */
    if (redrawing || sameScreen) { const y = window.scrollY; requestAnimationFrame(() => window.scrollTo(0, y)); }
    else window.scrollTo(0, 0);
  }
  // The cached front desk goes too: on a shared iPad the next person must not open to the last
  // person's counter, however briefly, and the manager-only controls are drawn from it.
  /* v169: "Signing out must clear all saved data for that person": Home, the saved screens, the
     hunter list, the alerts already seen and the camera. The queue of unsent work stays: it is
     records waiting for signal, each marked with who entered it, and losing it loses deer. */
  function signOut(msg) { leanHeld = null; st.pin = ''; st.staff = null; st.home = {}; st.deskCache = null; st.screens = {}; st.slow = null;
    st.hunters = { at: 0, list: [] }; st.synced = ''; qd = null; scanSeen = []; try { stopScan(); } catch (e) {} try { localStorage.removeItem('hg-fac-seen'); } catch (e) {}
    homeSig = ''; save(); showLogin(msg);
    badgeShown = 0; appBadge(0); }   // v143: nobody is signed in, so the app's icon carries no number

  function showLogin(msg) {
    stopThread();
    current = 'login';
    $app.innerHTML = '<img class="login-logo" src="logo.png" alt="Home Ground. Change starts with YES">' +
      '<div class="card"><h1>Facility sign-in</h1>' + (msg ? '<div class="note bad">' + esc(msg) + '</div>' : '') +
      '<label for="num">Your staff number</label><input id="num" type="text" autocapitalize="characters" placeholder="P-001" value="' + esc(st.number || '') + '" autocorrect="off" spellcheck="false">' +
      '<label for="pin">Your PIN</label><input id="pin" type="password" inputmode="numeric" maxlength="6" placeholder="4 digits">' +
      '<button class="submit" id="go">Sign in</button></div>';
    const go = async () => {
      const btn = document.getElementById('go'); btn.disabled = true;
      st.number = document.getElementById('num').value.trim(); st.pin = document.getElementById('pin').value.trim();
      try {
        /* v150: one request, not two. Home is asked for with the staff record login returns
           (backend 134, `me`); a backend that does not send it is asked the old way. Either way
           the Home answer already in hand is the one the first refresh uses. */
        leanHeld = null;
        const first = await homeCall({ withMe: 1 });
        const me = first.me; delete first.me;
        const out = me ? { staff: me } : await call({ action: 'login' });
        primeHome(first);
        st.staff = out.staff; st.number = out.staff.number; dropContactUnlessCounter(true); save(); showHome(); refresh().then(() => { if (pendingBand) { const b = pendingBand; pendingBand = null; showDeer(b); } else if (pendingTap) { const t = pendingTap; pendingTap = null; openFromTag(t); } }); flush(); }
      catch (e) { st.pin = ''; save(); showLogin(e.offline ? 'No signal. Sign-in needs a connection.' : e.message); }
    };
    elOr('go').onclick = go;
    document.getElementById('pin').onkeydown = e => { if (e.key === 'Enter') go(); };
  }

  /* ---------- home ---------- */
  function hoursHung(d) { const t = parse(d.Intake); return t ? Math.max(0, (Date.now() - t) / 36e5) : 0; }
  /* A finish time for a one-tap clock-in: the end of today's booking, otherwise four hours from now.
     The lone-worker watchdog needs one, but asking for it on every clock-in was the friction that
     made people skip the clock (Joe, 7 November). It is shown on the clock card and can be changed. */
  function finishGuess() {
    const now = nowMin(), b = st.home && st.home.bookedEnd;
    const bm = /^\d{1,2}:\d{2}$/.test(String(b || '')) ? Number(String(b).split(':')[0]) * 60 + Number(String(b).split(':')[1]) : 0;
    return fromHM(bm > now + 15 ? bm : Math.min(23 * 60 + 45, now + 240));
  }
  let clockPending = '';   // 'in' or 'out' while a tap on the clock card is on its way to the server (v137)
  // Clock in with no questions. Used by the clock card and by the nudge on Skin it / Start processing.
  async function clockInNow() {
    const out = await call({ action: 'clock', dir: 'in', expected: finishGuess() });
    st.home.clockedIn = out.clockedIn; st.home.week = out.week;
    st.home.expectedOut = out.expectedOut || ''; st.home.clockKind = out.kind || ''; st.home.clockReason = out.reason || '';
    if (out.onSite) st.home.onSite = out.onSite;
    if (out.warn) toast(out.warn);   // v171: 36 hours this week
    save();
    return out;
  }
  /* v170 (backend 147): deer in the receiving cooler. Skinned deer in MHU-1 and MHU-2 have their own
     capacity rows and used to fill this count too. */
  function coolerCount() { return deerList().filter(d => (d.Status === 'Hanging' || d.Status === 'Processing') && placeOf(d) === 'Cooler').length; }
  /* v170: the cooler warns, never blocks (Joe, 2 December 2026: "We always accept deer and make
     room"). The same levels as the server's coolerWarn_: the alert %, the squeeze %, capacity. */
  function coolerWarn(n) {
    const s = S(), cap = Math.max(1, s.coolerCap || 100), pct = Math.round(n / cap * 100);
    const level = n >= cap ? 'full' : pct >= (s.coldSqueezePct || 95) ? 'squeeze' : pct >= (s.coolerAlert || 80) ? 'alert' : '';
    const head = level === 'full' ? 'Cooler ' + (n > cap ? 'over' : 'at') + ' capacity: ' + n + ' of ' + cap + '.' : level ? 'Cooler ' + pct + '% full: ' + n + ' of ' + cap + '.' : '';
    const more = level === 'full' ? 'Check-ins still go through: make room.' : level === 'squeeze' ? 'Offer donation or private processing first; a cold-storage deer still comes in.' : level ? 'Process the oldest deer first.' : '';
    return { level: level, head: head, more: more };
  }
  function coolerBanner() {
    const w = coolerWarn(coolerCount());
    return w.level ? '<div class="note ' + (w.level === 'full' ? 'bad' : 'warn') + '" data-coolerwarn="' + w.level + '" style="font-size:17px"><b>' + esc(w.head) + '</b> ' + esc(w.more) + '</div>' : '';
  }
  // The server's warning, where a screen has it (coldgate, desk, fees): never a refusal.
  const gateWarn = g => g && g.warn ? '<div class="note ' + (g.full ? 'bad' : 'warn') + '">' + esc(g.warn) + '</div>' : '';

  /* ---------- home: what needs doing, then the day, then everything else ----------
   * The three commonest actions (start, finish, release) live on the Cooler board, so a home
   * screen that only lists buttons puts the work two screens down. This one leads with the one
   * thing to do now — and when a deer is on your table, with that deer and its button.
   */
  /* v174 (Joe, 3 December 2026): the "Start this one next" card is gone: it confused the crew and
     was not needed. What is left is the deer this person started and has on the table. The order
     itself is unchanged: the Deer Board still sorts donated first, then oldest, and shows urgency. */
  function leadDeer() {
    const mine = deerList().find(d => d.Status === 'Processing' && d['Processor number'] === st.staff.number);
    return mine ? { d: mine } : null;
  }
  /* v129 (Joe, 21 November): skinning is started, then finished. "Skin it" takes the lug number;
     "Finished skinning" takes the two checks. Which button a deer gets is whether it was started. */
  /* v154: on a deer that owes its confirmation number the three buttons are drawn disabled, and
     the reason is said under them with the way out. Nobody can override it. */
  const confOff = d => owesConf(d) ? ' disabled aria-disabled="true" data-confoff style="opacity:.38;filter:grayscale(1);cursor:not-allowed" title="' + esc(CONF_BLOCK) + '"' : '';
  const confHold = d => !owesConf(d) ? '' : '<div class="note bad" data-confhold style="margin:8px 0 0;flex-basis:100%;font-size:16px">' +
    'Can’t skin or process yet: no MassWildlife confirmation number. <a href="#" role="button" data-cfgo="' + esc(d.Band) + '" style="color:inherit;text-decoration:underline;font-weight:700">Enter it here</a>, ' +
    'or approve one from <a href="#" role="button" data-cfgo="" style="color:inherit;text-decoration:underline;font-weight:700">Numbers to approve</a>.</div>';
  const skinBtn = (d, attr) => d['Skinning started']
    ? '<button class="btn alt" data-' + attr + '="skindone"' + confOff(d) + '>Finished skinning</button> '
    : '<button class="btn alt" data-' + attr + '="skin"' + confOff(d) + '>Skin it</button> ';
  function leadCard(lead) {
    const d = lead.d;
    const donatedNoPack = d.Type === 'Donated' && !d['First pack #'], owed = weighOwedD(d);   // v174: the lugs are weighed before packaging
    const act = (owed ? '<button class="btn" data-la="weigh" data-bddone>Done breaking down: meat is in lugs</button> ' : '') +   // v176
      (donatedNoPack ? '<button class="btn alt" data-la="grind"' + weighOff(d) + '>Start packaging (get package numbers)</button> ' : '') +
      (bdDoneD(d) ? '<button class="btn" data-la="finish">Finish packaging</button>' : '');
    return '<div class="lead on" data-band="' + esc(d.Band) + '">' +
      '<div class="lh">On your table</div>' +
      '<div class="lb">' + esc(d.Band) + ' <span class="tag ' + (d.Type === 'Donated' ? 'don">DONATED' : 'prv">PRIVATE') + '</span></div>' +
      '<div class="ls">' + esc(d.Deer || 'Deer') + ' · ' + Math.floor(hoursHung(d)) + ' hours hung' +
      (d['Processing started'] ? ' · started ' + esc(when(d['Processing started'])) : '') +
      (d['Intake weight (lb)'] ? ' · ' + esc(d['Intake weight (lb)']) + ' lb in' + (d['Weighed as'] === 'Not dressed' ? ' (not dressed)' : '') : '') +
      (d['Carcass weight (lb)'] ? ' · ' + esc(d['Carcass weight (lb)']) + ' lb carcass' + corrTag(d, 'Carcass weight (lb)') : '') +
      (notWeighedD(d) ? ' · <b data-notweighed>carcass not weighed</b>' : '') +   // v180
      (d['First pack #'] ? ' · packages from ' + esc(d['First pack #']) + corrTag(d, 'First pack #') : '') + '</div>' +
      (owed ? '<div class="note bad" style="margin:8px 0 0">When the meat is in lugs, tap Done breaking down: it takes the lug weights. Packaging is locked until then.</div>'
        : donatedNoPack ? '<div class="note bad" style="margin:8px 0 0">Start packaging (get package numbers) before the grinder, so every label runs in order.</div>' : '') +
      // v132: the hunter of the deer in front of you, from Home as well as from its card.
      '<div class="actions">' + act + (isViewer() ? '' : ' <button class="btn ghost" data-la="msg">Message hunter</button>') + '</div><div class="form"></div></div>';
  }

  let homeNote = null;   // a confirmation stays on Home for 20 seconds, through background refreshes
  function showHome(note) {
    if (note) homeNote = { text: note, until: Date.now() + 20000 };
    else if (homeNote && Date.now() < homeNote.until) note = homeNote.text;
    const h = st.home, s = S(), m = h.mine || {}, inC = coolerCount();
    const next = (h.myShifts || [])[0];
    const here = (h.onSite || []).filter(x => x.number !== st.staff.number);
    const alone = !!h.clockedIn && !here.length;
    const preop = h.preopToday || {};
    const held = (preop.held || []).length;
    const processing = deerList().some(d => d.Status === 'Processing');

    if (isViewer()) {
      frame('home', '', '<div class="note ok">View-only sign-in: you can look at everything below, but nothing can be changed from this sign-in.</div>' +
        group('Check on things') +
        big('board', 'Deer Board', inC + ' of ' + s.coolerCap + ' in the cooler' + (inC >= s.coolerCap ? ' · ' + (inC > s.coolerCap ? 'OVER' : 'AT') + ' CAPACITY' : ''), 'view') +
        big('status', 'Facility status', 'Cooler, oldest deer, temperatures, who\'s here', 'view') +
        big('records', 'Sanitation records', 'Pre-op, operational and corrective actions signed today', 'view'), true);
      $app.querySelectorAll('[data-go]').forEach(b => b.onclick = () => GO[b.dataset.go]());
      return;
    }

    const lead = h.clockedIn ? leadDeer() : null;
    // v137: said beside the heading while a clock tap is on its way, and the button waits for the answer.
    const pend = clockPending ? ' <span class="pill wait" id="clockpend">sending…</span>' : '', pendOff = clockPending ? ' disabled' : '';
    const clockStrip = h.clockedIn
      ? '<div class="card strip"><div class="deer"><div><b>Clocked in' + (isMgr() ? ' · ' + (h.clockKind === 'Other' ? (h.clockReason === 'Management' ? 'management' : 'other: ' + esc(String(h.clockReason || 'no reason given').toLowerCase())) : 'processing') : '') + '</b>' + pend +
        '<div class="status">Since ' + esc(when(h.clockedIn)) + (h.expectedOut ? ' · finishing by ' + t12(h.expectedOut) : '') +
        (next ? ' · next booking ' + esc(dayName(next.date).split(',')[0]) + ' ' + t12(next.starts) : '') + '</div>' +
        (here.length ? '<div class="status">Also here: ' + esc(here.map(x => x.name).join(', ')) + '</div>' : '') +
        '</div><button class="btn alt" id="clock"' + pendOff + '>Clock out</button></div>' +
        (alone ? '<div class="note warn"><b>You are the only one clocked in.</b> Keep your phone on you.</div>' : '') +
        (h.expectedOut ? '<div class="status">You get a nudge ' + esc(nz(s.loneGrace, 30)) + ' minutes after ' + t12(h.expectedOut) +
          ' if you have not clocked out, and the managers hear at ' + esc(nz(s.mgrGrace, 60)) + ' minutes.</div>' : '') +
        /* What you are doing right now, and a tap to change it — managers only (Joe, 7 November).
           A processor's pay is the deer: $125 a deer processed and $25 a deer skinned, read off
           the board, so a processor just clocks in and out. A manager's day is two jobs paid two
           ways — management by the hour, skinning and processing by the deer — so a manager says
           which one the hours belong to. */
        /* v171 (Joe, 2 December): every shift starts as Processing and nobody is asked. A manager
           can switch to Other, and has to say what for; a Start, Skin, Grind, Finish or Set lugs
           tap puts the time back on Processing by itself. */
        (isMgr() ? '<div class="kindsw"><span class="status">Right now:</span>' +
          '<button type="button" data-kind="Processing"' + pendOff + (h.clockKind !== 'Other' ? ' class="on"' : '') + '>Processing</button>' +
          '<button type="button" id="otherpick"' + pendOff + (h.clockKind === 'Other' ? ' class="on"' : '') + '>' + (h.clockKind === 'Other' && h.clockReason === 'Management' ? 'Management' : 'Other' + (h.clockKind === 'Other' && h.clockReason ? ': ' + esc(h.clockReason) : '…')) + '</button></div>' +   // v178
          '<div class="kindsw" id="otherwhy" hidden><span class="status">Other time for:</span>' +
          (s.otherReasons || ['Management', 'Opening', 'Intake', 'Records', 'Training', 'Facility repair', 'Close-out']).map(r =>
            '<button type="button" data-kind="Other" data-reason="' + esc(r) + '"' + pendOff + (h.clockKind === 'Other' && h.clockReason === r ? ' class="on"' : '') + '>' + esc(r) + '</button>').join('') +
          '</div>' : '') +
        '<button class="plain" id="still">Still here: change my finish time</button>' +
        '<button class="plain" id="fixclock">Correct my times</button><div id="clock-err" class="err"></div></div>'
      : '<div class="card"><div class="deer"><div><b>' + (clockPending === 'out' ? 'Clocked out' : 'Not clocked in') + '</b>' + pend +
        '<div class="status">Clock in when you start work, including cleaning and training time.</div>' +
        (next ? '<div class="status">Next booking: ' + esc(dayName(next.date)) + ', ' + t12(next.starts) + '–' + t12(next.ends) + (next.kind === 'Skinning' ? ' (skinning)' : '') + '</div>' : '') +
        '</div><button class="btn" id="clock"' + pendOff + '>Clock in</button></div>' +
        '<button class="plain" id="fixclock">Correct my times</button><div id="clock-err" class="err"></div></div>';

    const mine = '<button class="seasonline" data-go="numbers"><span>Your season: <b>' + esc(m.deer || 0) + '</b> deer · <b>' +
      esc(m.skinned || 0) + '</b> skinned · <b>' + esc(fmt(m.packagedLb || 0)) + '</b> lb</span><span class="ch">›</span></button>';

    // Pre-op is a gate, so it says what to do. It only turns red once a deer is on the table without it.
    const preopCls = held ? 'red' : preop.done ? 'view' : processing ? 'red' : '';
    /* The close-out reads like the pre-op record: a tick when it is signed, the time and initials
       underneath, and red with the lines named when something was left. Without this nobody can
       tell from the home screen whether the place was closed out, which was the point of having
       the record at all. `big()` escapes the subtitle, so it is plain text here. */
    const closeout = h.closeoutToday || {};
    const closeoutLeft = (closeout.notDone || []).length;
    const closeoutSub = closeout.done
      ? (closeoutLeft
          ? closeoutLeft + ' not done: ' + (closeout.notDone || []).join(', ')
          : 'Closed out ' + (closeout.time || '') + ' by ' + (closeout.initials || ''))
      : 'Waste out, drains clear. The last thing before you lock up';
    const closeoutCls = closeoutLeft ? 'red' : closeout.done ? 'view' : '';
    // Unsigned pre-op moves to the top of Now and out of Today, so it is never below the work it
    // has to come before. A held line is a different problem and stays where it is, in red.
    const preopFirst = !preop.done && !held;
    const od = h.opsDuty || {};
    const preopSub = preop.done
      ? (held ? held + ' line' + (held === 1 ? '' : 's') + ' still not released — do not use it' : 'Signed ' + esc(preop.time || '') + ' by ' + esc(preop.initials || ''))
      : processing ? 'A deer is on the table — sign this now'
      : 'Start here — sign it before the first deer. Sixteen lines, A or U';

    /* ---- the home screen, in the order the day actually runs ----

       One screen used to serve everybody, so it carried every tile in a fixed order, and the
       result was both duplicated and wrong for most people: "Check in a deer" sat on Home AND
       inside the Front desk, and a processor who never touches the counter opened to it every
       morning (Joe, 6 November).

       Now the sequence is the same for everyone — clock in, start of shift, the work, the daily
       duties, the office — and only the ORDER of the two work tiles changes with the role,
       because the first thing on the screen should be the thing that person is about to do.
       Checking a deer in lives at the Front desk and nowhere else: one door for the counter,
       one for the floor.

       Scanning a band left the home screen on 9 November (Joe): a scan is how you pick the deer
       the hunter came for, so it belongs in the Front desk's "Going back out" card beside the
       collection list, not as a tile of its own. The floor still reaches any deer from the Deer
       Board, and a deer's own card still offers "Scan another band". */

    const doorFirst = atDoor() && !isMgr();      // Intake: the counter IS the job
    const boardTile = big('board', 'Deer Board',
      (preop.done ? '' : 'After pre-op · ') + inC + ' of ' + s.coolerCap + ' in the cooler' +
      (inC >= s.coolerCap ? ' · ' + (inC > s.coolerCap ? 'over' : 'at') + ' capacity' : '') + ' · skin, start, package, finish');
    /* The door is one job even though it is four actions, so it gets one tile and holds all four.
       Whoever is covering the counter should not have to work out which of four screens the hunter
       standing in front of them belongs to. */
    const deskTile = big('desk', 'Front desk',
      'Deer in, deer out, drop-offs and money — everything at the counter' +
      (h.storage && h.storage.hanging ? ' · ' + h.storage.hanging + ' to collect' : '') +
      (bandColour(new Date()) ? ' · today’s band: ' + bandColour(new Date()) : ''), 'alt');
    const colorsTile = big('bandcolors', 'Band colors', 'Today ' + (bandDay(0).name || '?') + ' · tomorrow ' + (bandDay(1).name || '?') + ' · the past and next week', 'view');

    /* v155: this box is "Booking". Book skinning time went (Book your time has a Skinning tab),
       Speed test went, and the two print screens are one, under Managers.
       v157 (Joe: "Split them"): it holds booking and nothing else. Facility status, Today's
       records and My numbers have a closed section of their own; Team numbers and Sensors,
       managers-only already, are under Managers. */
    const more =
      big('shifts', 'Book your time', 'Processing or skinning · up to ' + s.maxAtOnce + ' processors at once' +
        (h.skinRoom ? ' · hanging space to skin ' + h.skinRoom.room + ' more' : '')) +
      big('oncall', 'On call', (h.drops && h.drops.onCall ? first(h.drops.onCall.name) + ' today' : 'Nobody on call today') + ' · who covers an unclaimed drop-off', (h.drops && h.drops.onCall) ? 'view' : 'red');
    const numbers =
      '<button class="morebtn" id="numbtn"><span id="numarrow">' + (st.numOpen ? '▾' : '▸') + '</span> Numbers and records</button>' +
      '<div id="numbox"' + (st.numOpen ? '' : ' hidden') + '>' +
      big('status', 'Facility status', 'Temperatures, who\'s here, the oldest deer', 'view') +
      big('records', 'Today\'s records', 'Read back what has been signed today', 'view') +
      big('numbers', 'My numbers', 'Deer, pounds, hours and pay this week', 'view') + '</div>';

    const isIntake = /intake/i.test((st.staff && st.staff.role) || '');
    /* v155 (Joe, 28 November): one Managers section, closed until it is tapped, and for
       managers only. Donation report and Cold storage are gone from it; the two print screens
       came into it as Band printing. Intake keeps the Log book, under "Office", and a device
       that is the print station shows Band printing whoever is signed in.
       v157: the W-9 list went (Joe: "Remove it too"), and Team numbers and Sensors came in. */
    const logTile = big('daily', 'Log book', 'Sanitizer, thermometer, complaints, cash');
    const bandTile = big('printstation', 'Band printing', stationOn() ? 'Print station: on for this device · ' + (st.station.queued || 0) + ' waiting'
      : 'The print station, and every band sent to the printer', 'view');
    const office = isMgr()
      ? '<button class="morebtn" id="mgrbtn"><span id="mgrarrow">' + (st.mgrOpen ? '▾' : '▸') + '</span> Managers</button>' +
        '<div id="mgrbox"' + (st.mgrOpen ? '' : ' hidden') + '>' +
        // v171 (backend 148)
        big('day', 'Day', 'What happened on a day: who did what, every deer, the logs, and what needs your eye', 'view') +
        // v174 (backend 151)
        big('stops', 'Refusals', (h.stops || []).length ? (h.stops || []).length + ' waiting for a manager to open' : 'Every time the app said no in the last day, and who was told', (h.stops || []).length ? 'red' : 'view') +
        // v180 (backend 157)
        big('weightreviews', 'Weights to review', (h.weightReviews || []).length ? (h.weightReviews || []).length + ' confirmed at the bench with a note. Nothing is waiting on you: say what you found'
          : 'Yields outside the limits that the bench confirmed with a note, and what a manager found', (h.weightReviews || []).length ? 'alt' : 'view') +
        // v181 (backend 158)
        big('nolug', 'Deer without a lug', (h.noLug || []).length ? (h.noLug || []).length + ' started on the bench with no lug on the record: find the meat and set its lug'
          : 'Deer started on the bench with no lug on their record', (h.noLug || []).length ? 'red' : 'view') +
        big('hoursflags', 'Flagged shifts and hours', h.hoursFlags ? h.hoursFlags + ' to check: shifts closed automatically, or close-out answers not confirmed'
          : 'Auto-closed shifts, Other time with processing taps, clock-ins past 40 hours, close-out answers', h.hoursFlags ? 'red' : 'view') +
        big('mgmtlog', 'Management log', 'What each manager said the management work was, day by day', 'view') +   // v179
        big('privpause', s.privateOpen === false ? 'Private processing: PAUSED' : 'Private processing: open',
          s.privateOpen === false ? (s.privateNote ? s.privateNote + ' · ' : '') + 'tap to resume' : 'Pause it when you can’t take private deer. The public pages follow within a minute',
          s.privateOpen === false ? 'red' : 'view') +
        logTile + bandTile +
        big('team', 'Team numbers', 'Every processor, this week and the season', 'view') +
        big('sensors', 'Sensors', 'Cold storage and both MHUs · live temperatures and the record', 'view') + '</div>'
      : (isIntake || stationOn() ? group('Office') + (isIntake ? logTile : '') + (stationOn() ? bandTile : '') : '');

    /* The tiles whose job is to reach another person, behind one tap so the work above them is not
       buried. The count rides on the header, because a group that hides an unread message is worse
       than no group.

       Need help moved in here on Joe's instruction, 8 November, having been deliberately kept out
       in the open until then. Two things carry the safety weight instead, and neither is
       decoration: it is the FIRST tile in the group, and the button is labeled with it by name, so
       nobody has to already know that "tell someone" is where help lives. A badge cannot do the job
       here the way it does for messages and supplies — you need this button at the moment something
       goes wrong, with no warning and nothing counted in advance — which is why the label carries
       it. If this group is ever renamed, the word "help" has to survive the rename. */
    // v130: hunters' texts waiting on an answer (backend 117). Managers and intake are sent the count.
    const htWait = (h.hunterTexts && h.hunterTexts.unanswered) || 0;
    // v155: the unread counts left this button with the two message tiles; they are on the icons.
    const tellBadge = h.openSupplies ? ' (' + h.openSupplies + ' to order)' : '';
    const tell =
      '<button class="morebtn" id="tellbtn"><span id="tellarrow">' + (st.tellOpen ? '▾' : '▸') + '</span> Need help, supplies, corrective action' + tellBadge + '</button>' +
      '<div id="tellbox"' + (st.tellOpen ? '' : ' hidden') + '>' +
      /* First, always. See the note above: position and the button label are what replace being
         out in the open. */
      big('help', 'Need help', 'Sends a notification to everyone on the team', 'red') +
      big('supplies', 'Running low on something?', h.openSupplies
        ? h.openSupplies + (h.openSupplies === 1 ? ' thing waiting' : ' things waiting') + ' · tell the managers what we need'
        : 'Bags, gloves, sanitizer — two taps and the managers know', h.openSupplies ? 'red' : 'alt') +
      /* v155: Messages and Messages from hunters went. The icons at the top of every screen
         open both, with their counts. */
      /* Everybody, not just managers: the person who finds the problem is usually at the bench,
         and the operational sanitation screen sends them straight here. */
      big('corrective', 'Corrective action', 'Write up a problem and what you did about it', 'alt') +
      '</div>';

    frame('home', '',
      (note ? '<div class="note ok">' + note + '</div>' : '') +
      '<div id="alerts">' + alertsHtml() + dropCardsHtml() + '</div><div id="push"></div>' +
      stopsHtml() +   // v174: a refusal somebody wants a manager for
      procCapHtml() +   // v179: a manager on a weekly wage, near or past the week's processing hours
      closeMissHtml() +   // v175: a day with a deer packaged and no close-out signed
      issuesHtml() + tasksHtml() +
      (s.privateOpen === false && seesCounter() ? '<div class="note warn"><b>Private processing is paused</b>' + (s.privateNote ? ' (' + esc(s.privateNote) + ')' : '') +
        '. Donated deer and cold storage are open as usual.</div>' : '') +
      (lead ? leadCard(lead) : '') + clockStrip +
      /* One slim red button, on the first screen (Joe, 12 November). Need help went into the
         "Need help, supplies, messages" group on 8 November and stays first in it; but that made
         it a scroll and two taps at the one moment nobody has time for either. This is a single
         line, not the big tile coming back, so the work below it is not pushed down a screen. */
      /* v158 (Joe, 28 November): that button is gone. It was a second Need help; the one that is
         first in its group below is the one, and what it sends is unchanged. */
      mine +

      // Pre-op is a gate: until it is signed it IS the start of the day, and it sits above the
      // work it has to come before. Once signed it drops into the day's run, ticked.
      (preopFirst ? group('Do this first') + big('preop', 'Pre-op sanitation', preopSub, preopCls) : '') +

      group('On the Floor') +
      /* A processor gets no Front desk (v97, with backend 76 behind it): that screen is the
         collection list, with hunters' names and what each owes, and the counter is not his job
         (Joe, 9 November). The one thing on it that IS anybody's job is saying a deer is on its
         way, because a hunter may text or ring anyone, so that takes the tile's place. */
      // v162: from 3 PM, tomorrow's band; and Band colors right under the Front desk.
      tomorrowLine() +
      (doorFirst ? deskTile + colorsTile + boardTile
        : boardTile + (seesCounter() ? deskTile
          : big('raisedrop', 'A deer is coming in', 'A hunter texted or called · tells everyone on the team', 'alt')) + colorsTile) +
      /* v158: the scanner, where the work is. Anybody on staff: it opens a deer, it changes nothing. */
      big('scan', 'Scan a band', 'Point the camera at a band · what the deer needs, and where it is', 'view') +
      big('lugs', 'Lugs', 'Which deer is in each meat lug, and which are empty', 'view') +   // v165
      // v173: the tally, for the people who see the Front desk; and the manager's one-time cleanup.
      (atDoor() ? big('tally', 'Deer tally', 'Scan every band in the Cooler or an MHU · finds what the app has wrong', 'view') : '') +
      confTile() + quickTile() + placesTile() + wrTile() + noLugTile() +

      /* The three headings say WHEN, which is the question somebody actually has at seven in the
         morning; "Pre-op / Operational / Close-out" are the names of the records, which answers a
         different one (Joe, 9 Nov). "Do this first" is also what the hoist above is called, so the
         unsigned gate and the signed, ticked version read as the same thing in two places.
         Not "before leaving": the close-out is the lock-up, once a day, and a processor knocking
         off at two in the afternoon should not think it is theirs. */
      (preopFirst ? '' : group('Do this first') +
        big('preop', 'Pre-op sanitation' + (preop.done && !held ? ' ✓' : ''), preopSub, preopCls)) +
      group('Do this mid shift') +
      /* When the duty is on this person the tile has to say so before they meet it as a block at
         the bench. Red once it is live, amber while it is still coming. */
      big('opssop', 'Operational sanitation' + (od.done ? ' ✓' : ''),
        od.done ? 'Signed today by ' + (od.signedBy || 'someone on the crew')
          : od.mine && od.active ? 'Yours today, since ' + t12(od.from || '') + '. No deer starts until it is signed'
          : od.mine ? 'Yours today, from ' + t12(od.from || '')
          : od.chosen ? 'With ' + (od.name || 'someone on the crew') + ' today'
          : 'Every line C, N or N/A. At least once a day',
        od.done ? 'view' : od.mine && od.active ? 'red' : od.mine ? 'alt' : '') +
      group('Before you lock up') +
      big('closeout', 'Close-out' + (closeout.done && !closeoutLeft ? ' \u2713' : ''), closeoutSub, closeoutCls) +

      /* v158: Booking sits directly under Close-out. Need help, supplies and corrective action
         come after it, then Managers, then Numbers and records. */
      '<button class="morebtn" id="morebtn"><span id="morearrow">' + (st.moreOpen ? '▾' : '▸') + '</span> Booking</button>' +
      '<div id="morebox"' + (st.moreOpen ? '' : ' hidden') + '>' + more + '</div>' +
      tell +
      office +
      numbers +
      /* The last thing on Home, full width, and two taps (v99). The first says what signing out
         costs (signal and a PIN to get back in, and anything not yet sent) and arms the button;
         the second signs out. Same "sure?" pattern as Forfeit and the W-9. */
      '<button class="btn ghost" id="out" style="width:100%;margin-top:22px">Sign out</button><div id="outnote"></div>', true);
    { const ob = document.getElementById('out') || {};   // v177: guarded
      ob.onclick = () => {
        if (ob.dataset.armed === '1') return signOut();
        ob.dataset.armed = '1'; ob.textContent = 'Tap again to sign out';
        const waiting = st.outbox.filter(x => !x.error).length;
        document.getElementById('outnote').innerHTML = '<div class="note warn">Signing back in needs signal and your PIN.' +
          (waiting ? ' <b>' + waiting + (waiting === 1 ? ' entry has' : ' entries have') + ' not sent yet.</b> Wait for "Everything sent" first.' : '') +
          ' <button class="plain" id="outno" style="padding:0">Stay signed in</button></div>';
        elOr('outno').onclick = () => { ob.dataset.armed = '0'; ob.textContent = 'Sign out'; document.getElementById('outnote').innerHTML = ''; };
        document.getElementById('outnote').scrollIntoView({ block: 'nearest' });
      }; }

    $app.querySelectorAll('[data-go]').forEach(b => b.onclick = () => GO[b.dataset.go]());
    wireDrops(document.getElementById('alerts'));
    wireHomeExtras();
    const tb = document.getElementById('tellbtn');
    if (tb) tb.onclick = () => { st.tellOpen = !st.tellOpen; save();
      document.getElementById('tellbox').hidden = !st.tellOpen;
      document.getElementById('tellarrow').textContent = st.tellOpen ? '▾' : '▸'; };
    const gb = document.getElementById('mgrbtn');
    if (gb) gb.onclick = () => { st.mgrOpen = !st.mgrOpen; save();
      document.getElementById('mgrbox').hidden = !st.mgrOpen;
      document.getElementById('mgrarrow').textContent = st.mgrOpen ? '▾' : '▸'; };
    const nb = document.getElementById('numbtn');
    if (nb) nb.onclick = () => { st.numOpen = !st.numOpen; save();
      document.getElementById('numbox').hidden = !st.numOpen;
      document.getElementById('numarrow').textContent = st.numOpen ? '▾' : '▸'; };
    const mb = document.getElementById('morebtn') || {};   // v177: guarded
    mb.onclick = () => { st.moreOpen = !st.moreOpen; save();
      document.getElementById('morebox').hidden = !st.moreOpen;
      document.getElementById('morearrow').textContent = st.moreOpen ? '▾' : '▸'; };

    if (lead) {
      const card = $app.querySelector('.lead'), box = card.querySelector('.form');
      card.querySelectorAll('[data-la]').forEach(b => b.onclick = () => act(b.dataset.la, lead.d, box, showHome));
    }
    $app.querySelectorAll('[data-stop]').forEach(b => b.onclick = () => showStop(b.dataset.stop));   // v174
    $app.querySelectorAll('[data-closemiss]').forEach(b => b.onclick = () => showCloseOut(b.dataset.closemiss === isoDate(new Date()) ? '' : b.dataset.closemiss));   // v175

    const clockErr = msg => { const e = document.getElementById('clock-err'); if (e) e.innerHTML = msg; };
    /* v137 (Joe, 23 November: "pushing a button gives us an immediate result"). The card changes
       on the tap and the request goes behind it, marked "sending…" until the server answers.

       It is NOT queued to send later the way a deer is. The server stamps the clock with the time
       the request ARRIVES, and it is pay and the lone-worker watchdog: a clock-in that sat on a
       phone for an hour would be recorded an hour late and look like the truth. So if it does not
       get through, the card goes back to what it was and says so in words that cannot be read as
       success, on whatever screen the person has moved to. */
    const sendClock = async (b, body, atMs) => {   // v177: atMs is the time picked, when one was
      if (clockPending) return;
      const out_ = body.dir === 'out';
      st.clockUndo = { clockedIn: st.home.clockedIn || '', expectedOut: st.home.expectedOut || '', clockKind: st.home.clockKind || '' };
      clockPending = body.dir;
      st.home.clockedIn = out_ ? '' : stamp(atMs ? new Date(atMs) : undefined); st.home.expectedOut = out_ ? '' : (body.expected || '');
      save(); showHome();
      try {
        const out = await call(body);
        clockPending = ''; delete st.clockUndo;
        st.home.clockedIn = out.clockedIn; st.home.week = out.week;
        st.home.expectedOut = out.expectedOut || ''; st.home.clockKind = out.kind || ''; st.home.clockReason = out.reason || '';
        if (out.onSite) st.home.onSite = out.onSite;
        if (out_) { st.home.floorToday = false; delete st.floorDay; awayReset(); } else setTimeout(() => awayCheck(), 1500);   // v175
        // v177: when this shift ended, for the next picker; and an entered time is said once.
        if (out_) st.home.lastOut = (out.picked && out.picked.at) || stamp();
        if (out.picked && out.picked.flagged) toast('Saved as ' + clockPM(hhmm(out.picked.at)) + '. A manager approves an entered time before payday.', true);
        if (out.warn) { toast(out.warn); homeNote = { text: esc(out.warn), until: Date.now() + 20000 }; }   // v171: 36 hours this week
        save();
        if (current === 'home') {
          // Straight away, even if a redraw has to wait for a finger: "sending…" must not outlive the send.
          const pp = document.getElementById('clockpend'); if (pp) pp.remove();
          $app.querySelectorAll('#clock, [data-kind]').forEach(x => { x.disabled = false; });
          redraw(true);
        }
      } catch (x) {
        clockPending = '';
        if (st.clockUndo) { Object.assign(st.home, st.clockUndo); delete st.clockUndo; }
        save();
        const why = x.offline ? 'Clocking in or out needs signal. Tell Joe the time if you can\'t get signal.' : x.message;
        toast((out_ ? 'You are STILL clocked in: clocking out did not go through. ' : 'You are NOT clocked in: it did not go through. ') + why);
        if (current === 'home') { showHome(); const e = document.getElementById('clock-err'); if (e) e.innerHTML = esc(why); }
        if (!x.offline) refresh(true);
      }
    };
    // A finish time is asked for on every clock-in: it is the only thing that lets anyone know to check on you.
    const askFinish = (title, hint, go) => {
      const guess = (next && next.ends) || h.bookedEnd || fromHM(Math.min(21 * 60, nowMin() + 240));
      clockErr('<div class="card" style="margin:10px 0 0;text-align:left"><label for="eo">' + esc(title) + '</label>' +
        '<input id="eo" type="time" value="' + esc(hm2(guess)) + '">' +
        '<p class="status">' + esc(hint) + '</p><div id="eoerr" class="err"></div>' +
        '<button class="btn" id="eook">Save</button> <button class="btn ghost" id="eox">Cancel</button></div>');
      elOr('eox').onclick = () => showHome();
      elOr('eook').onclick = () => {
        const t = document.getElementById('eo').value;
        if (!/^\d{1,2}:\d{2}$/.test(t)) { document.getElementById('eoerr').textContent = 'Give the time you expect to finish.'; return; }
        go(t, document.getElementById('eook'));
      };
    };
    elOr('clock').onclick = e => {
      const b = e.target;
      if (h.clockedIn) {
        /* v171 (Joe, 2 December): anybody who worked a deer today is asked before the clock-out
           goes. v175: the close-out question and the station tick, and the last one off the floor
           on a processing day with no close-out signed. Nothing here can stop a clock-out. */
        // v177: the time first (now, unless it is changed), then the questions, about that time.
        /* v179: a manager with management time on this shift's day says what it was, after the time
           and before the close-out questions. Nobody else is asked, and nothing else changed. */
        return clockTimeAsk('out', h, clockErr, (extra, pick) => mgmtOutAsk(h, clockErr, duties =>
          clockOutAsk(b, h, sendClock, clockErr, duties ? Object.assign({}, extra, { duties: duties }) : extra, pick)));
      }
      /* v177: Clock in opens the time picker, set to now; tapping straight through is now. The finish
         time is filled in and shown on the card, with "change my finish time" under it. */
      const goIn = () => clockTimeAsk('in', h, clockErr, (extra, pick) => sendClock(document.getElementById('clock') || b,
        Object.assign({ action: 'clock', dir: 'in', expected: finishGuess() }, extra), pick ? pick.ms : 0));
      // v175 (backend 152): a last shift that was closed automatically is asked about first, once. It never stops the clock-in.
      const goAsk = () => { if (h.finishAsk && h.finishAsk.clockIn) return finishAsk(h.finishAsk, clockErr, goIn); goIn(); };
      // v179 (backend 156): a day of management time with nothing written is asked about first. It never stops the clock-in.
      if (isMgr() && h.mgmtOwed && h.mgmtOwed.date) return mgmtOwedAsk(h.mgmtOwed, clockErr, goAsk);
      goAsk();
    };
    const still = document.getElementById('still');
    /* Forgetting to clock out is the normal failure, not the rare one, and the honest fix is to
       let people say when they actually left. It is pay data, so nothing is silent: the row keeps
       what the clock recorded, and the managers get told about every correction. */
    $app.querySelectorAll('[data-kind]').forEach(b => b.onclick = async () => {
      if (b.classList.contains('on')) return;
      $app.querySelectorAll('[data-kind]').forEach(x => { x.disabled = true; });
      try {
        const out = await call({ action: 'switchkind', kind: b.dataset.kind, reason: b.dataset.reason || '' });
        st.home.clockKind = out.kind; st.home.clockReason = out.reason || ''; st.home.clockedIn = out.clockedIn; st.home.week = out.week; save();
        showHome(out.unchanged ? '' : 'Now on ' + (out.kind === 'Other' ? 'other time: ' + esc(out.reason || '') : 'processing time') + '.');
      } catch (e) {
        $app.querySelectorAll('[data-kind]').forEach(x => { x.disabled = false; });
        clockErr('<div class="err">' + esc(e.offline ? 'Needs signal to switch.' : e.message) + '</div>');
      }
    });
    { const op = document.getElementById('otherpick'), ow = document.getElementById('otherwhy');   // v171
      if (op && ow) op.onclick = () => { ow.hidden = !ow.hidden; }; }
    const fixc = document.getElementById('fixclock');
    /* v182 (backend 159, Joe 8 December 2026): "Correct my times". One of your own shifts from the
       last 7 days; the right clock-in, the right clock-out or both; and why. An earlier clock-out
       is applied at once, as it always was. Anything else goes to a manager, and the shift keeps
       its times until one of them approves it. */
    if (fixc) fixc.onclick = async () => {
      fixc.disabled = true;
      let shifts = [];
      try { shifts = (await call({ action: 'shiftlog', days: 7 })).shifts || []; }
      catch (e) { fixc.disabled = false; return clockErr('<div class="err">' + esc(e.offline ? 'Needs signal.' : e.message) + '</div>'); }
      fixc.disabled = false;
      if (!shifts.length) return clockErr('<div class="status">No shifts in the last 7 days to correct.</div>');
      clockErr('<div class="form"><div class="card" id="ctq" data-keep style="margin:10px 0 0;text-align:left;color:var(--ink)"><b style="font-size:18px">Correct my times</b>' +
        '<label for="cs">Which shift</label><select id="cs">' +
        shifts.map((x, i) => '<option value="' + i + '">' + esc(x.clockIn) + ' – ' + (x.clockOut ? esc(hhmm(x.clockOut)) + ' (' + esc(x.hours || '0') + ' h)' : 'still clocked in') +
          (x.autoClosed ? ' — closed automatically' : '') + (x.corrected || x.correctedIn ? ' — already corrected' : '') +
          (x.asked ? ' — a correction is waiting for a manager' : '') + '</option>').join('') + '</select>' +
        '<label for="ci">Clock in <span class="hint">leave it if it is right</span></label><input id="ci" type="time">' +
        '<div id="cobox"><label for="co">Clock out <span class="hint">leave it if it is right</span></label><input id="co" type="time"></div>' +
        '<p class="status" id="cosay"></p>' +
        '<label for="cwhy">Why <span class="hint">goes on the record beside the change</span></label>' + chips('clock', 'cwhy') + '<input id="cwhy" type="text" maxlength="200" placeholder="Or type what happened">' +
        '<p class="status">An earlier clock-out is applied at once. Anything else goes to a manager to approve. The time the clock recorded is kept alongside this, and the managers are told.</p>' +
        '<div id="coerr" class="err"></div><button class="btn" id="cook">Save the correction</button> <button class="btn ghost" id="cox">Cancel</button></div></div>');
      const el = id => document.getElementById(id), hmOf = v => (v ? hm2(hhmm(v)) : '');
      const fill = () => { const x = shifts[+el('cs').value] || shifts[0];
        el('ci').value = hmOf(x.clockIn); el('ci').dataset.was = hmOf(x.clockIn);
        el('co').value = hmOf(x.clockOut); el('co').dataset.was = hmOf(x.clockOut);
        el('cobox').hidden = !x.clockOut;
        el('cosay').textContent = x.asked ? 'Waiting for a manager: ' + x.asked.say + '. Saving again replaces what you asked.'
          : !x.clockOut ? 'This shift is still open: its clock-in can be corrected now, and its clock-out after you clock out.' : ''; };
      el('cs').onchange = fill; fill();
      elOr('cox').onclick = () => showHome();
      elOr('cook').onclick = async () => {
        const pick = shifts[+el('cs').value], tIn = el('ci').value, tOut = el('co').value;
        const why = (el('cwhy').value || '').trim(), okT = v => /^[0-9]{1,2}:[0-9]{2}$/.test(v);
        const e2 = m => { el('coerr').textContent = m; };
        const chIn = tIn !== el('ci').dataset.was, chOut = !!pick.clockOut && tOut !== el('co').dataset.was;
        if (!chIn && !chOut) return e2('Change the clock-in time, the clock-out time, or both.');
        if ((chIn && !okT(tIn)) || (chOut && !okT(tOut))) return e2('Give each time you are changing.');
        if (!why) return e2('Say why it is being changed. The reason is the record.');
        const b2 = el('cook'); b2.disabled = true;
        try {
          const out = await call(Object.assign({ action: 'correcttimes', clockIn: pick.clockIn, reason: why }, chIn ? { in: tIn } : {}, chOut ? { out: tOut } : {}));
          if (out.week) { st.home.week = out.week; save(); }
          showHome(out.waiting ? 'Sent to a manager: ' + esc(out.asked) + '. Your shift keeps its times until one of them approves it.'
            : 'Clock-out changed to ' + t12(hhmm(out.clockOut)) + ' — ' + out.hours + ' h.');
        } catch (x) { b2.disabled = false; e2(x.offline ? 'Needs signal.' : x.message); }
      };
    };
    if (still) still.onclick = () => askFinish('New finish time', 'Clears the overdue alert and starts the clock again from the new time.',
      async (t, bb) => {
        bb.disabled = true;
        try { const out = await call({ action: 'extend', expected: t }); st.home.expectedOut = out.expectedOut; save(); showHome('Finish time changed to ' + t12(out.expectedOut) + '.'); }
        catch (x) { bb.disabled = false; document.getElementById('eoerr').textContent = x.offline ? 'Needs signal.' : x.message; }
      });
    wireAlerts();
    renderPush();
  }
  const tile = (n, label) => '<div class="tile"><div class="n">' + esc(n) + '</div><div class="l">' + esc(label) + '</div></div>';
  const group = t => '<div class="grp">' + esc(t) + '</div>';
  (() => { const c = document.createElement('style');
    c.textContent = '.kindsw{display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin:8px 0 2px}' +
      '.kindsw>span{margin-right:2px}' +
      '.kindsw button{font:inherit;font-size:14px;padding:7px 13px;border-radius:99px;border:1px solid var(--line);' +
      'background:var(--card,transparent);color:var(--ink,inherit);cursor:pointer}' +
      '.kindsw button.on{background:var(--green-dark);color:#fff;border-color:var(--green-dark);font-weight:700}' +
      '.kindsw button:disabled{opacity:.5}' +
      '.grp{font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:.08em;color:var(--muted);margin:20px 2px 4px}' +
      /* Buttons inside a card need room of their own. Without this they butt straight up against
         the text above and below them, which on a phone reads as one covering the other. */
      '.deskrow{display:flex;flex-wrap:wrap;gap:10px;margin-top:12px}' +
      '.deskrow .btn{flex:1 1 180px;text-align:center}' +
      // Loud on purpose: it is the one thing on a card that cannot be put right afterwards.
      '.tag.skull{background:#8A4B08;color:#fff}' +
      /* ---- making a tap feel like a tap (Joe, 7 November) ----
         "pressing on a button does not lead to instantaneous results. a lot of times we are
         clicking the same tab repeatedly thinking it didn't click on the first try."

         Two causes, both here. Nothing on this app had a pressed state, so between the finger
         landing and the next screen painting there was no evidence at all that the tap had
         registered — and the next screen often waits on Apps Script, which is not fast. And
         without touch-action the browser holds every tap back a fraction of a second in case it
         turns into a double-tap zoom, which on a cold bench reads as the app ignoring you.

         The pressed state costs one frame and is the single biggest change here. */
      'button,.big,.btn,.trow[data-out],.trow[data-pay],.seasonline,.morebtn{touch-action:manipulation;-webkit-tap-highlight-color:transparent}' +
      '.big:active,.btn:active,.submit:active,.tabs button:active,.morebtn:active{transform:scale(.985);filter:brightness(.88)}' +
      '.plain:active,.seasonline:active{opacity:.55}' +
      '.trow[data-out]:active,.trow[data-pay]:active{background:var(--ok-bg,#EEF0E0)}' +
      '.big,.btn,.submit,.plain,.morebtn,.seasonline{transition:transform .06s ease,filter .06s ease,opacity .06s ease}' +
      '.big.view{background:var(--card);color:var(--green-dark);border:2px solid var(--green)}.big.view small{opacity:.8}' +
      'input.bad{outline:3px solid var(--bad,#B3261E);outline-offset:1px}.droperr:empty{display:none}.hrow{margin-top:6px}' +   // v169
      // v162: the drop-off line and the Band colors screen
      '.dropline{margin:-4px 0 6px;text-align:center}' +
      '#droplinebtn{width:100%;border:0;border-radius:0 0 10px 10px;background:var(--green-dark);color:#fff;font-size:13px;line-height:1.2;padding:5px 10px;letter-spacing:.01em}' +
      '#droplinebtn b{font-weight:700;white-space:nowrap}' +
      '.droplinemenu{display:flex;gap:8px;justify-content:center;padding:8px 0 2px}.droplinemenu[hidden]{display:none}.droplinemenu .btn{flex:0 1 140px;margin:0;text-align:center;text-decoration:none}' +
      '.bcrow{display:flex;align-items:center;gap:10px;padding:9px 10px;border-radius:10px}.bcrow+.bcrow{border-top:1px solid var(--line,#E4E0D4)}' +
      '.bcrow .bcday{flex:0 0 7.2em;font-weight:600}.bcrow .bcsw{flex:0 0 28px;height:28px;border-radius:7px;border:1px solid rgba(0,0,0,.25)}' +
      '.bcrow .bcmid{flex:1;display:flex;flex-direction:column;align-items:flex-start;gap:3px}.bcrow.past{opacity:.62}.bcrow.today{background:var(--ok-bg,#EEF0E0);font-weight:700}' +
      '.bcrow.tmr{background:#FFF4D6;border:2px solid #B8600F;font-weight:700}.bcrow .bctag{font-size:12px;font-weight:700;padding:2px 8px;border-radius:999px;background:var(--green-dark);color:#fff;white-space:nowrap}' +
      '.bcrow.tmr .bctag{background:#B8600F}' +
      '.tmrband{display:flex;align-items:center;gap:8px;width:100%;text-align:left;margin:4px 0 8px;padding:8px 10px;border:1px solid #B8600F;border-radius:10px;background:#FFF4D6;color:inherit;font-size:15px}' +
      // the lead card: the one thing to do now, with its own button, so the commonest action is one tap
      '.lead{background:#fff;border:3px solid var(--green);border-radius:16px;padding:14px 16px 16px;margin:12px 0}' +
      '.lead.on{border-color:var(--brown)}' +
      '.lead .lh{font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:.08em;color:var(--muted)}' +
      '.lead .lb{font-size:26px;font-weight:800;line-height:1.15;margin:2px 0 2px;display:flex;align-items:center;gap:8px;flex-wrap:wrap}' +
      '.lead .ls{font-size:15px;color:var(--muted);line-height:1.35}' +
      '.lead .actions button{margin-top:12px;width:100%;padding:16px;font-size:18px}' +
      '.lead .actions button+button{margin-top:8px}' +
      '.card.strip{padding:12px 14px}' +
      // the season line: a piece-rate worker should see their count, but not above the work
      '.seasonline{display:flex;align-items:center;width:100%;text-align:left;background:none;border:0;' +
      'padding:10px 2px;margin:2px 0 0;font:inherit;font-size:15px;color:var(--muted);cursor:pointer}' +
      '.seasonline b{color:var(--green-dark);font-size:17px}' +
      '.seasonline .ch{margin-left:auto;font-size:20px;color:var(--line)}' +
      // everything else: one tap down, not a second screen
      '.morebtn{display:block;width:100%;text-align:left;background:none;border:0;border-top:1px solid var(--line);' +
      'margin:22px 0 0;padding:16px 2px;font:inherit;font-size:16px;font-weight:700;color:var(--green-dark);cursor:pointer}' +
      '.morebtn span{display:inline-block;width:18px;color:var(--muted)}';
    document.head.appendChild(c); })();
  const big = (go, title, sub, cls) => '<button class="big' + (cls ? ' ' + cls : '') + '" data-go="' + go + '">' + esc(title) + '<small>' + esc(sub) + '</small></button>';

  function alertsHtml() {
    return (st.home.alerts || []).map(a => '<div class="card alert' + (/injury|food-safety|full/i.test(a.reason) ? ' red' : ' amber') + '">' +
      '<b>' + esc(a.mine ? 'You asked: ' : a.from === 'Home Ground' ? '' : a.name + ': ') + esc(a.reason) + '</b>' +
      (a.note ? '<div>' + esc(a.note) + '</div>' : '') +
      '<div class="status">' + esc(when(a.sent)) + (a.onWay.length ? ' · On the way: ' + esc(a.onWay.join(', ')) : '') + '</div>' +
      '<div class="actions">' + (!a.mine && a.onWay.indexOf(st.staff.name) < 0 ? '<button class="btn" data-ack="' + esc(a.id) + '">On my way</button>' : '') +
      (a.canClose ? '<button class="btn ghost" data-done="' + esc(a.id) + '">' + (a.mine ? 'Sorted, close it' : 'Close') + '</button>' : '') + '</div></div>').join('');
  }
  function wireAlerts() {
    const box = document.getElementById('alerts');
    if (!box) return;
    box.querySelectorAll('[data-ack],[data-done]').forEach(b => b.onclick = async () => {
      b.disabled = true;
      try { const out = await call(b.dataset.ack ? { action: 'helpack', id: b.dataset.ack } : { action: 'helpdone', id: b.dataset.done }); st.home.alerts = out.alerts; save(); box.innerHTML = alertsHtml(); wireAlerts(); }
      catch (e) { b.disabled = false; toast(e.offline ? 'Needs signal.' : e.message); }
    });
  }
  // If notifications aren't on, at least buzz and show one when a new request arrives while the app is open.
  function notifyNewAlerts() {
    let seen = [];
    try { seen = JSON.parse(localStorage.getItem('hg-fac-seen') || '[]'); } catch (e) { /* ignore */ }
    const fresh = (st.home.alerts || []).filter(a => !a.mine && seen.indexOf(a.id) < 0);
    if (!fresh.length) return;
    if (navigator.vibrate) navigator.vibrate([300, 150, 300]);
    const pushed = window.HGPush && HGPush.state() === 'granted';
    if (!pushed && window.Notification && Notification.permission === 'granted' && navigator.serviceWorker) {
      navigator.serviceWorker.getRegistration().then(reg => fresh.forEach(a => reg && reg.showNotification(a.reason, { body: (a.from === 'Home Ground' ? '' : a.name + ': ') + (a.note || ''), icon: 'icon-192.png', tag: a.id })));
    }
    try { localStorage.setItem('hg-fac-seen', JSON.stringify(seen.concat(fresh.map(a => a.id)).slice(-80))); } catch (e) { /* ignore */ }
  }
  const sendPushToken = (token, device) => call({ action: 'pushtoken', token, device });
  function renderPush() {
    const box = document.getElementById('push');
    if (!box || !window.HGPush) return;
    box.innerHTML = HGPush.panel();
    HGPush.wire(() => HGPush.enable(sendPushToken, 'hg-push-facility'));
    HGPush.refresh(sendPushToken, 'hg-push-facility');
  }

  /* ---------- cooler board ---------- */
  const RANK = { 'Donated': 1, 'Private': 2, 'Cold storage': 3 };
  const rankOf = d => RANK[d && d.Type] || 9;
  const rankName = r => ({ 1: 'donated', 2: 'custom processing', 3: 'cold storage' })[r] || 'other';
  // Within 24 hours of the maximum hold, rank stops mattering: this one is next either way.
  const urgentDeer = d => d.Type !== 'Cold storage' && hoursHung(d) >= (S().maxHold || 120) - 24;
  /* An unpaid custom-processing deer sits half a rank down, behind every private deer that has
     settled. Joe, 6 November: the longer they wait to pay, the longer it takes to process. No
     penalty and no surcharge — the hunters who have paid simply go first. */
  const unpaidDeer = d => { const o = owedOn(d); return !!(o && !o.settled); };
  const orderOf = d => urgentDeer(d) ? 0 : rankOf(d) + (unpaidDeer(d) ? 0.5 : 0);
  const sortKey = d => orderOf(d) * 1e6 - hoursHung(d);
  // v176: the queue as the board shows it. A Skin first deer still to skin is ahead of donated-first and oldest-first.
  const queueKey = d => skinFirstD(d) ? -1e12 - hoursHung(d) : sortKey(d);
  /* Deer of a higher priority than this one that are still waiting. Computed here rather than
     asked of the server, because the warning has to land before the action is queued \u2014 a
     queued start that bounces off the server tells the processor nothing until much later. */
  function aheadOf(d, all) {
    if (!d || d.Type === 'Cold storage' || urgentDeer(d)) return [];
    /* Two reasons a deer is ahead of this one, and an early version of this got the first
       backwards: a carcass near the maximum hold goes first WHATEVER its rank \u2014 being urgent
       makes it more entitled, not less \u2014 and a higher-rank deer goes first among the rest. */
    return (all || []).filter(x => x.Status === 'Hanging' && x.Band !== d.Band &&
      x.Type !== 'Cold storage' && (urgentDeer(x) || orderOf(x) < orderOf(d)))
      .sort((a, b) => sortKey(a) - sortKey(b));
  }

  const undoName = step => ({ skin: 'skinning', skinbegin: 'start of skinning', start: 'start processing', grind: 'package numbers',
    finish: 'finished', release: 'release' })[step] || step;

  /* Undo asks for a reason before it does anything, and says plainly what it is about to reverse.
     The heavy ones (finish, release) say what will NOT be reversed too \u2014 a release that took
     $300 does not hand the money back, and somebody has to know that before they tap it. */
  function askUndo(d, box, after) {
    const u = d.undo;
    if (!u || !u.step) return;
    if (!u.allowed) { toast(u.why, false); return; }
    const host = box;
    if (!host) return;
    host.innerHTML = '<div class="card"><b>Undo: ' + esc(undoName(u.step)) + '</b>' +
      '<div class="status">' + esc(u.label) + '</div>' +
      '<div class="note' + (u.heavy ? ' warn' : '') + '">This ' + esc(u.undoes) + '.' +
      (u.step === 'release' ? ' <b>It does not refund anything that was paid.</b>' : '') +
      (u.step === 'finish' ? ' <b>The first package number is kept</b>, so labels already written still match.' : '') +
      '</div>' +
      '<label for="uwhy">Why <span class="hint">goes on the deer and in the log</span></label>' +
      chips('undo', 'uwhy') +
      '<input id="uwhy" type="text" autocomplete="off" placeholder="Or type what happened">' +
      '<div class="err" id="uerr"></div>' +
      '<button class="submit" id="uok">Undo it</button> <button class="btn ghost" id="ux">Keep it as it is</button></div>';
    elOr('ux').onclick = () => { host.innerHTML = ''; };
    elOr('uok').onclick = async () => {
      const why = document.getElementById('uwhy').value.trim();
      if (!why) { document.getElementById('uerr').textContent = 'Say why. An undo with no reason is a hole in the record.'; return; }
      const b = document.getElementById('uok'); b.disabled = true; b.textContent = 'Undoing\u2026';
      try {
        const out = await call({ action: 'undo', fields: { band: d.Band, step: u.step, reason: why } });
        host.innerHTML = '';
        toast((out && out.note) || 'Undone.', true);
        if (after) after(); else showBoard();
        refresh(true);
      } catch (e) {
        b.disabled = false; b.textContent = 'Undo it';
        document.getElementById('uerr').textContent = e.offline ? 'Needs signal to undo.' : e.message;
      }
    };
  }

  /* Where a deer physically is. Until 7 November the board had one "Hanging" list, which lumped
     the receiving cooler in with both MHUs, and it ran in priority order rather than by place
     (Joe). Location is a field somebody set: check-in (Cooler), the "skinned — move to:" prompt,
     "Move to", the Deer tally. Cold storage never leaves the cooler.
     v173 (Joe, 3 December; Graham that day: a deer he skinned showed up in MHU-2 on its own):
     nothing here is guessed any more. See placeOf() below. */
  /* In the order hanging space actually fills (Joe, 7 November). Skin-on carcasses wait in the
     receiving cooler container. One is pulled, skinned in the front section of MHU-1, rinsed with
     hot water and sprayed with carcass wash, then hung in the COOLER PORTION OF MHU-2. Only when
     that is full do skinned deer go into the cooler portion of MHU-1. Each unit's non-cooler
     portion is where processors work, which is why MHU-1 is kept clearer: it is the room you skin
     in. Listing them Cooler, MHU-2, MHU-1 puts the likeliest destination at the top of the move
     list and reads down the board in the order a deer travels. */
  const PLACES = ['Cooler', 'MHU-2', 'MHU-1'];
  const RELEASED_SHOWN = 10;       // how many released deer the board lists; the count is the true total
  /* v173. The order above is where space FILLS. It is not something to assume for one deer, and
     this no longer does: a skinned deer with no Location has no place ('' here, "Place not
     recorded" on the screen), and a deer being processed with no Location is off the rail, broken
     down into lugs ("In lugs"). Neither counts toward a unit or the cooler. An unskinned deer
     with no Location is in the Cooler, where check-in hung it. The same rule as the backend's. */
  const placeOf = d => {
    if (d.Type === 'Cold storage') return 'Cooler';
    if (PLACES.indexOf(d.Location) >= 0) return d.Location;
    if (d.Status === 'Processing' || d['Skinner']) return '';
    return 'Cooler';
  };
  const placeWord = d => placeOf(d) || (d.Status === 'Processing' ? 'In lugs' : 'Place not recorded');
  /* The two kinds of deer the old guess covered, which a manager confirms once (Places to confirm):
     skinned with no place; and being processed, with lugs, yet still recorded on a rail and not
     confirmed there since the start. */
  const placeGuess = d => d.Status === 'Hanging' && d.Type !== 'Cold storage' && !!d['Skinner'] && !placeOf(d);
  const placeStale = d => d.Status === 'Processing' && d.Type !== 'Cold storage' && lugsOfD(d).length > 0 && PLACES.indexOf(d.Location) >= 0 &&
    !((parse(d['Moved at']) || 0) > (parse(d['Processing started']) || 0));
  const placesOwed = () => deerList().filter(d => placeGuess(d) || placeStale(d));
  const confOrBand = d => String(d['MassWildlife confirmation'] || d['Tribal tag'] || '').trim() || band(d.Band);
  /* v173: one small sheet over the screen, for a question that must be answered before a save.
     It sits outside #app, so a background redraw does not take it away. */
  function v173Css() {
    if (document.getElementById('v173css')) return;
    const c = document.createElement('style'); c.id = 'v173css';
    c.textContent = '.hgsheet{position:fixed;inset:0;z-index:900;background:rgba(0,0,0,.55);display:flex;align-items:center;justify-content:center;padding:14px}' +
      '.hgsheetin{background:#fff;border-radius:16px;padding:18px 16px;width:100%;max-width:440px;max-height:92vh;overflow:auto;box-shadow:0 10px 40px rgba(0,0,0,.4)}' +
      '.hgsheetin h2{font-size:22px;margin:0 0 12px}' +
      '.bigtick{display:flex;align-items:center;gap:14px;font-size:22px;font-weight:800;padding:16px 14px;border:2px solid var(--line);border-radius:12px;margin:8px 0}' +
      '.bigtick input{width:30px;height:30px;flex:none;margin:0}.bigtick.on{border-color:var(--green);background:#eef6ee}' +
      '.btn:disabled{opacity:.45}' +
      '.missnote{color:var(--bad,#B3261E);font-weight:700;font-size:14px;margin:2px 0 6px}' +
      '.missgroup{outline:3px solid var(--bad,#B3261E);outline-offset:3px;border-radius:8px}' +
      '#missban{position:sticky;top:0;z-index:5}#missban button{font-weight:800;color:inherit;padding:0 2px}' +
      '.tlyrow{display:flex;gap:8px;align-items:flex-start;padding:9px 0;border-top:1px solid var(--line)}.tlyrow>div{flex:1}.tlymark{flex:none;width:26px;font-size:20px;font-weight:800;text-align:center}' +
      '.selbox{width:26px;height:26px;flex:none;margin:0 10px 0 0}';
    document.head.appendChild(c);
  }
  function closeSheet() { const w = document.getElementById('hgsheet'); if (w) w.remove(); }
  function openSheet(html) {
    v173Css(); closeSheet();
    const w = document.createElement('div'); w.id = 'hgsheet'; w.className = 'hgsheet';
    w.innerHTML = '<div class="hgsheetin" role="dialog" aria-modal="true">' + html + '</div>';
    document.body.appendChild(w);
    return w;
  }
  /* "GJ8V93 skinned — move to:" (Joe, 3 December). Asked before the skin is saved, so the place
     is said by the person who hung it. Three big boxes, one only; Save is grey until one is
     ticked; Cancel saves nothing. This device remembers the last answer. */
  function askSkinPlace(d, done) {
    let last = ''; try { last = localStorage.getItem('hg-skin-place') || ''; } catch (e) {}
    const w = openSheet('<h2 id="skinaskh">' + esc(confOrBand(d)) + ' skinned — move to:</h2>' +
      ['MHU-2', 'MHU-1', 'Cooler'].map(p => '<label class="bigtick' + (last === p ? ' on' : '') + '"><input type="checkbox" name="skto" value="' + p + '"' + (last === p ? ' checked' : '') + '> <span>' + p + '</span></label>').join('') +
      '<div class="actions" style="margin-top:12px"><button class="btn" id="skinasksave"' + (last ? '' : ' disabled') + '>Save</button> <button class="btn ghost" id="skinaskno">Cancel</button></div>');
    w.id = 'hgsheet'; w.dataset.sheet = 'skinask';
    const boxes = Array.from(w.querySelectorAll('input[name="skto"]')), ok = w.querySelector('#skinasksave');
    boxes.forEach(b => b.onchange = () => {
      if (b.checked) boxes.forEach(o => { if (o !== b) o.checked = false; });
      boxes.forEach(o => o.closest('label').classList.toggle('on', o.checked));
      ok.disabled = !boxes.some(o => o.checked);
    });
    qsOr(w, '#skinaskno').onclick = () => closeSheet();
    ok.onclick = () => { const p = (boxes.find(o => o.checked) || {}).value; if (!p) return;
      try { localStorage.setItem('hg-skin-place', p); } catch (e) {}
      closeSheet(); done(p); };
  }
  let boardQuery = '';             // what is typed in the board's search box
  /* Where a deer is in the process, in words, for the search box. */
  function stageOf(d) {
    if (d.Status === 'Voided') return 'Voided' + (d['Void reason'] ? ': ' + d['Void reason'] : '');
    if (d.Status === 'Discarded') return 'Discarded ' + (d['Discarded'] || '') + (d['Discard reason'] ? ': ' + d['Discard reason'] : '');
    if (d.Status === 'Released') return 'Released ' + (d.Released || '') + (d['Released to'] ? ' to ' + d['Released to'] : '');
    if (d.Status === 'Ready') return 'Packaged, ready for pickup or delivery' + (d['First pack #'] ? ' · packs ' + d['First pack #'] + '–' + (d['Last pack #'] || '') : '');
    if (d.Status === 'Processing') return 'Being processed' + (d.Butcher ? ' by ' + d.Butcher : '') + ' · started ' + (d['Processing started'] || '');
    if (d.Type === 'Cold storage') return 'Cold storage only, waiting for the hunter';
    return (d['Skinner'] ? 'Skinned' + (d['Skinner name'] ? ' by ' + d['Skinner name'] : '') + ', waiting to be processed' : 'Checked in, skin on, waiting to be skinned');
  }
  const whereOf = d => d.Status === 'Hanging' || d.Status === 'Processing' ? placeWord(d) : d.Status === 'Ready' ? 'Out of the cooler' : '';
  // Hunter ID, confirmation number, name or band — any part of any of them, case and spaces ignored.
  /* v123 (Joe, 20 Nov): a search that is a date, 11/20/2026, is "who came in that day". */
  const dayOf = q => { const m = String(q || '').trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/); return m ? Number(m[1]) + '/' + Number(m[2]) + '/' + m[3] : ''; };
  const mdy = dt => (dt.getMonth() + 1) + '/' + dt.getDate() + '/' + dt.getFullYear();
  function searchDeer(q) {
    const day = dayOf(q);
    if (day) return deerList().filter(d => String(d.Intake || '').trim().split(' ')[0] === day)
      .sort((a, b) => String(a.Band).localeCompare(String(b.Band)));
    const k = String(q || '').toLowerCase().replace(/\s+/g, '');
    if (k.length < 2) return [];
    /* 'Lug' included: standing in front of a grey lug, the question is "whose is this", and the
       number on its side is the only way to ask it. */
    return deerList().filter(d => ['Hunter number', 'MassWildlife confirmation', 'Hunter name', 'Band', 'Lug']
      .some(f => String(d[f] || '').toLowerCase().replace(/\s+/g, '').indexOf(k) >= 0))
      .sort((a, b) => (a.Status === 'Released' || a.Status === 'Voided') - (b.Status === 'Released' || b.Status === 'Voided') || hoursHung(b) - hoursHung(a));
  }
  /* The board carries this week's deer; the server searches the whole season. Local hits show at
     once, the server's follow a moment later for anything older (Joe, 7 November). */
  let farHits = { q: '', deer: [], busy: false };
  /* v165: "lug 7" or "L7" asks the board which deer is in that lug. */
  let lugHit = { q: '', board: null, busy: false };
  function lugSearchHtml(q, k) {
    const total = Number(S().lugs) || 24;
    if (k < 1 || k > total) return '<p class="status" id="lughit">There is no lug ' + k + '. The lugs are numbered 1 to ' + total + '.</p>';
    const fromBoard = lugHit.q === q && lugHit.board ? (lugHit.board.lugs || []).find(x => x.lug === k) : null;
    const near = lugHolderD(k, '');
    const inBand = fromBoard && !fromBoard.empty ? fromBoard.band : near ? band(near.Band) : '';
    /* v181 (backend 158): no record lists the lug, but the Lug Log still puts a deer that is not
       finished in it. That deer is the answer, said as what it is. */
    if (!inBand && fromBoard && fromBoard.logDeer) {
      const g = fromBoard.logDeer, d = deerList().find(x => band(x.Band) === g.band) || {};
      return '<button type="button" class="hit" id="lughit" data-hit="' + esc(g.band) + '" data-lughit="' + k + '" data-luglog><span class="dwho"><b>Lug ' + ('0' + k).slice(-2) + ': ' +
        esc(d['Hunter name'] || g.hunter || '—') + '</b><span class="status">Band ' + esc(g.band) + ' · ' + esc(d.Band ? stageOf(d) : g.stage || '') +
        ' · by the Lug Log: put in lug ' + ('0' + k).slice(-2) + (g.by ? ' by ' + esc(g.by) : '') + ' ' + esc(when(g.at)) + (g.noLug ? ', and its record has no lug' : ', and its record lists other lugs') +
        ' · press Enter or tap to open</span></span></button>';
    }
    if (inBand) {
      const d = deerList().find(x => band(x.Band) === inBand) || {};
      return '<button type="button" class="hit" id="lughit" data-hit="' + esc(inBand) + '" data-lughit="' + k + '"><span class="dwho"><b>Lug ' + ('0' + k).slice(-2) + ': ' +
        esc(d['Hunter name'] || (fromBoard && fromBoard.hunter) || '—') + '</b><span class="status">Band ' + esc(inBand) + ' · ' + esc(d.Band ? stageOf(d) : (fromBoard && fromBoard.stage) || '') +
        ' · press Enter or tap to open</span></span></button>';
    }
    if (lugHit.q === q && lugHit.busy) return '<p class="status" id="lughit">Looking up lug ' + k + '…</p>';
    const last = fromBoard && fromBoard.last;
    return '<p class="status" id="lughit" data-lugempty="' + k + '"><b>Lug ' + k + ' is empty.</b>' +
      (last ? ' It last held band ' + esc(last.band) + (last.hunter ? ' (' + esc(last.hunter) + ')' : '') + ', ' + esc(String(last.action || '').toLowerCase()) + ' ' + esc(when(last.at)) + '.'
        : lugHit.q === q && lugHit.board ? ' It has not held a deer yet.' : '') + '</p>';
  }
  function searchHtml(q) {
    { const lm = String(q || '').match(LUG_Q); if (lm) return lugSearchHtml(q, parseInt(lm[1], 10)); }   // v165
    if (String(q || '').replace(/\s+/g, '').length < 2) return '';
    const near = searchDeer(q), seen = new Set(near.map(d => band(d.Band)));
    const far = farHits.q === q ? farHits.deer.filter(d => !seen.has(band(d.Band))).map(d => Object.assign({ far: true }, d)) : [];
    const hits = near.concat(far), day = dayOf(q), cap = day ? 200 : 20;
    const busy = farHits.busy && farHits.q === q ? '<p class="status">Looking through the rest of the season…</p>' : '';
    if (!hits.length) return busy || '<p class="status">' + (day ? 'No deer came in on ' + esc(day) + '.' : 'No deer matches “' + esc(q) + '”.') + '</p>';
    return (day ? '<p class="status" id="bdaycount"><b>' + hits.length + (hits.length === 1 ? ' deer' : ' deer') + '</b> came in on ' + esc(day) + '.</p>' : '') +
      hits.slice(0, cap).map(d => {
      const bc = colourOf(d), w = whereOf(d);
      // Every hit is a button (v122). Older deer used to be plain text: found, and then nothing to tap.
      return '<button type="button" class="hit" data-hit="' + esc(d.Band) + '"' + (d.far ? ' data-far="1"' : '') + '>' +
        '<span class="dot" style="background:' + (bc ? hexFor(bc) : '#fff') + '"></span>' +
        '<span class="dwho"><b>' + esc(d['Hunter name'] || '—') + (w ? ' · ' + esc(w) : '') + '</b>' +
        '<span class="status">' + esc(stageOf(d)) + '</span>' +
        '<span class="status">' + esc(d['Hunter number'] || '') + ' · ' + esc(d['MassWildlife confirmation'] || 'no confirmation #') + ' · ' + esc(d.Type || '') +
        // On the hit line, so "who is in lug 7" is answered without opening anything.
        (lugsOfD(d).length ? ' · <b>lug' + (lugsOfD(d).length > 1 ? 's ' : ' ') + esc(lugTxt(lugsOfD(d))) + '</b>' : d['Lug'] ? ' · <b>lug ' + esc(d['Lug']) + '</b>' : '') +   // v165
        (d.far ? ' · band ' + esc(d.Band) : '') + '</span></span></button>';
    }).join('') + (hits.length > cap ? '<p class="status">' + (hits.length - cap) + ' more: type more of it.</p>' : '') + busy;
  }
  /* What a search hit opens (v122): the few things somebody looking a deer up actually wants, on
     one screen, with nothing on it that can be changed. The question at the desk is usually "what
     is his customer ID" or "read me the confirmation number", and the hit line shows neither the
     ID nor a way to copy anything. It works for any deer in the season, where the full card only
     exists for the week the board carries; for those, the card is one more tap from here.
     Read-only for everyone, so a view-only sign-in sees exactly what a manager does. */
  const copyText = async t => {
    try { if (navigator.clipboard && navigator.clipboard.writeText) { await navigator.clipboard.writeText(t); return true; } } catch (e) { /* fall through */ }
    try {
      const ta = document.createElement('textarea'); ta.value = t; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select(); const ok = document.execCommand('copy'); ta.remove(); return ok;
    } catch (e) { return false; }
  };
  function showSummary(b) {
    b = band(b);
    const near = deerList().filter(x => band(x.Band) === b).pop();
    const d = near || farHits.deer.filter(x => band(x.Band) === b).pop();
    if (!d) return showDeer(b);
    const tribal = isTribalDeer(d), has = v => String(v == null ? '' : v).trim() !== '';
    const line = (id, k, v, copy) => '<div class="sumrow" id="' + id + '" style="display:flex;align-items:center;gap:10px;padding:9px 0;border-top:1px solid var(--line)">' +
      '<span style="flex:1"><span class="status" style="display:block">' + esc(k) + '</span><b style="font-size:18px;word-break:break-word">' + esc(has(v) ? v : '—') + '</b></span>' +
      (copy && has(v) ? '<button type="button" class="btn ghost" data-copy="' + esc(v) + '" style="margin:0">Copy</button>' : '') + '</div>';
    const opt = (id, k, v) => has(v) ? line(id, k, v) : '';
    const packs = has(d['First pack #']) ? d['First pack #'] + (has(d['Last pack #']) ? '–' + d['Last pack #'] : ' onward') : '';
    const donated = d.Type === 'Donated';
    frame('summary', 'Deer summary', '<div class="card" id="sumcard">' +
      '<div class="sumrow" id="sum-name" style="padding-bottom:9px"><span class="status" style="display:block">Hunter</span><b style="font-size:22px">' + esc(d['Hunter name'] || '—') + '</b></div>' +
      // A tribal deer has no MassWildlife customer ID or seal: its number is the tribe's band.
      line('sum-cid', 'Customer ID', tribal && !has(d['Customer ID']) ? 'None: tribal deer' : d['Customer ID']) +
      (tribal ? line('sum-conf', 'Tribal tag · Tribal', d['Tribal tag'], true)
        : line('sum-conf', 'MassWildlife confirmation', d['MassWildlife confirmation'], true)) +
      line('sum-band', 'Band', band(d.Band), true) +
      opt('sum-type', 'Type', d.Type) +
      opt('sum-stage', 'Status', stageOf(d)) +
      opt('sum-intake', 'Checked in', d.Intake) +
      opt('sum-town', 'Town of harvest', d['Town of harvest']) +
      opt('sum-lug', 'Lug', d['Lug']) +
      opt('sum-packs', 'Package numbers', packs) +
      (donated ? line('sum-martin', 'Sent to Martin', has(d['Sent to Martin']) ? String(d['Sent to Martin']).split(' ')[0] : 'Not yet') : '') +
      '</div>' +
      /* v123 (Joe, 20 Nov): the tag photo, from the search. Backend 107 says whether a deer from
         earlier in the season has one ('Has tag photo'); before that it did not, and then the
         button is there and the answer may be "No photo on this deer". Not for a view-only
         sign-in, as on the card. */
      (isViewer() ? '' : (tagCss(), '<div class="tagrow" id="sumtag">' +
        ((near ? d['Tag photo'] : d['Has tag photo'] !== 'No') || pendingPhoto(d.Band, 'tag')
          ? '<button type="button" class="btn ghost" id="sumtagshow" style="width:100%;margin-top:8px">' + (d['Tag lost'] === 'Yes' ? 'View the replacement tag record' : 'View the tag photo') + '</button>'
          : '<p class="status" id="sumnotag">No tag photo on this deer' + (d['Tag photo note'] ? ': ' + esc(d['Tag photo note']) : '.') + '</p>') +
        (near && (d['Harvest screenshot'] || pendingPhoto(d.Band, 'screen'))
          ? '<button type="button" class="btn ghost" id="sumscrshow" style="width:100%;margin-top:8px">View the hunter\u2019s phone</button>' : '') +
        '<div class="tagimg" id="sumtagimg"></div></div>')) +
      (!isViewer() && d.Status !== 'Voided' ? '<button type="button" class="btn ghost" id="summsg" style="width:100%;margin-top:8px">Message hunter</button>' : '') +
      (near ? '<button class="btn" id="sumopen" style="width:100%;margin-top:8px">Open this deer’s card</button>'
        : '<p class="status">This deer is from earlier in the season, so it has no card on the board. This summary is all there is to open.</p>') +
      '<button class="btn ghost" id="sumback" style="width:100%;margin-top:8px">Back to the search</button>', false, b);
    $app.querySelectorAll('[data-copy]').forEach(x => x.onclick = async () => {
      const ok = await copyText(x.dataset.copy);
      x.textContent = ok ? 'Copied' : 'Press and hold to copy';
      if (ok) setTimeout(() => { if (x.isConnected) x.textContent = 'Copy'; }, 2000);
    });
    const tagOut = document.getElementById('sumtagimg');
    const ts = document.getElementById('sumtagshow'); if (ts) ts.onclick = () => showTagImg(d, 'tag', tagOut);
    const ss = document.getElementById('sumscrshow'); if (ss) ss.onclick = () => showTagImg(d, 'screen', tagOut);
    const sm = document.getElementById('summsg'); if (sm) sm.onclick = () => showDropTexts(b, '', () => showSummary(b));
    const so = document.getElementById('sumopen'); if (so) so.onclick = () => showDeer(b);
    elOr('sumback').onclick = () => showBoard();
  }
  const boardOpen = new Set();     // which dropdowns are open, kept through the 45-second redraws
  const boardDeer = new Set();     // which deer rows are expanded to their full card

  // One line per deer: band colour, hunter, confirmation, hours — and the flags that change what you do.
  function deerRow(d) {
    const s = S(), h = hoursHung(d), bc = colourOf(d), isCold = d.Type === 'Cold storage', owe = owedOn(d);
    const flags =
      skinFirstTag(d) +   // v176
      (d.Status === 'Processing' ? (readyGrindD(d) ? '<span class="tag" data-rg>IN LUGS: READY TO GRIND</span>' : '<span class="tag">ON THE TABLE</span>') : '') +
      (d.Status === 'Processing' && !placeOf(d) && lugsOfD(d).length ? '<span class="tag" data-inlugs>LUGS ' + esc(lugTxt(lugsOfD(d))) + '</span>' : '') +   // v173
      (placeGuess(d) ? '<span class="tag red" data-noplace>PLACE NOT RECORDED</span>' : '') +
      (!isCold && h >= s.maxHold ? '<span class="tag red">OVER MAX HOLD</span>'
        : !isCold && urgentDeer(d) ? '<span class="tag red">NEAR MAX HOLD</span>'
        : !isCold && h >= s.startBy ? '<span class="tag amb">START NEXT</span>' : '') +
      (owe && !owe.settled ? '<span class="tag red">UNPAID</span>' : '') +
      (owesConf(d) ? '<span class="tag red" data-owes>OWES CONFIRMATION #</span>' + (d['Confirmation overdue'] ? '<span class="tag red" data-overdue>OVERDUE</span>' : '') : '') +
      (d['Skull kept'] === 'Yes' ? '<span class="tag skull">SKULL</span>' : '') +
      (quickOwed(d) ? '<span class="tag amb" data-quickowes>DETAILS OWED</span>' : '') +   // v163
      (d.pending ? '<span class="pill wait">not sent yet</span>' : '');
    const open = boardDeer.has(d.Band);
    return '<div class="drow' + (open ? ' open' : '') + '"><button type="button" class="drowbtn" data-row="' + esc(d.Band) + '">' +
      '<span class="dot" style="background:' + (bc ? hexFor(bc) : '#fff') + '" title="' + esc(bc || '') + '"></span>' +
      '<span class="dwho"><b>' + esc(d['Hunter name'] || d['Hunter number'] || '—') + '</b>' +
      '<span class="status">' + esc(d['MassWildlife confirmation'] || 'no confirmation #') + (flags ? ' ' : '') + '</span>' + flags + '</span>' +
      '<span class="dh">' + Math.floor(h) + ' h</span></button>' +
      (open ? deerCard(d) : '') + '</div>';
  }
  // Longest hanging on top, whatever the type or payment — the flags say the rest (Joe, 7 November).
  const byAge = list => list.slice().sort((a, b) => (skinFirstD(b) ? 1 : 0) - (skinFirstD(a) ? 1 : 0) || hoursHung(b) - hoursHung(a));   // v176: a Skin first deer still to skin is on top
  /* `note` replaces the right-hand summary text. The Released list uses it: "oldest 300 h" is
     meaningless for a deer that has already gone home. */
  function drop(key, title, list, inner, cap, note) {
    const open = boardOpen.has(key);
    const oldest = list.length ? Math.floor(Math.max.apply(null, list.map(hoursHung))) : 0;
    const right = note != null ? note : (list.length ? 'oldest ' + oldest + ' h' : 'empty');
    return '<details class="drop" data-drop="' + esc(key) + '"' + (open ? ' open' : '') + '><summary><span><b>' + esc(title) + '</b> · ' +
      list.length + (cap ? ' of ' + cap : '') + '</span><span class="status">' + esc(right) + '</span></summary>' +
      '<div class="dropin">' + (inner != null ? inner : (list.length ? byAge(list).map(deerRow).join('') : '<p class="status">Nothing here.</p>')) + '</div></details>';
  }

  function showBoard() {
    const s = S();
    const all = deerList();
    const keep = list => bandFilter ? list.filter(d => colourOf(d) === bandFilter) : list;
    const inside = keep(all.filter(d => d.Status === 'Hanging' || d.Status === 'Processing'));
    const at = p => inside.filter(d => placeOf(d) === p);
    const cooler = at('Cooler'), m1 = at('MHU-1'), m2 = at('MHU-2');
    // v173: off the rail and in lugs; and skinned with no place recorded. In no unit's list or count.
    const inLugs = inside.filter(d => d.Status === 'Processing' && !placeOf(d));
    const noPlace = inside.filter(d => d.Status === 'Hanging' && !placeOf(d));
    const hanging = all.filter(d => d.Status === 'Hanging').sort((a, b) => queueKey(a) - queueKey(b));   // v176: Skin first, then donated first and oldest first
    const readyGrind = inside.filter(readyGrindD).sort((a, b) => bdAt(a) - bdAt(b));   // v176: broken down and waiting for the grinder, oldest first
    const ready = all.filter(d => d.Status === 'Ready');
    /* Everything that has gone out, most recently released first — not by age, which for a deer
       that has left the building only says how long it hung. Shown even when empty: a category
       that disappears reads as a category that does not exist (Joe, 7 November). */
    const released = all.filter(d => d.Status === 'Released')
      .sort((a, b) => (parse(b.Released) || 0) - (parse(a.Released) || 0));
    const n = coolerCount();   // v170: the receiving cooler, not the MHUs
    const ofType = t => cooler.filter(d => d.Type === t);
    const coolerInner =
      drop('Cooler/Donated', 'Donated', ofType('Donated')) +
      drop('Cooler/Private', 'Private', ofType('Private')) +
      /* v155: what is owed and who to call sits above the cold-storage deer. It had a screen. */
      (cold => drop('Cooler/Cold storage', 'Cold storage only', cold,
        coldFeesBox() + (cold.length ? byAge(cold).map(deerRow).join('') : '<p class="status">Nothing here.</p>')))(ofType('Cold storage'));
    frame('board', 'Deer Board',
      /* One line, and only for the people whose duty it is — the backend sends coolerDuty as null
         to anybody not on the counter, so a processor never sees this (Joe, 10 November). It lives
         on the check-in page; this is the pointer to it, because the board is the screen that shows
         the cooler. */
      coolerDutyCard(true) +
      '<div class="card"><b>In the cooler: ' + n + ' of ' + s.coolerCap + '</b>' + coolerBanner() +
      (() => {
        const up = hanging.filter(d => d.Type !== 'Cold storage')[0];
        if (!up) return '<div class="status">Nothing waiting to be processed.</div>';
        return '<div class="note' + (urgentDeer(up) || skinFirstD(up) ? ' bad' : ' ok') + '"><b>Next up: ' + esc(up['Hunter name'] || up.Band) + '</b> ' + skinFirstTag(up) + (skinFirstD(up) ? ' <b>Skin and hang it next.</b>' : '') + ' · ' +
          esc(placeWord(up)) + ' · ' + esc(rankName(rankOf(up))) + ' · ' + Math.round(hoursHung(up)) + ' h hung' +
          (urgentDeer(up) ? ' — <b>near the maximum hold, so it goes first whatever its priority</b>'
            : unpaidDeer(up) ? ' — <b>unpaid</b>, so it cannot be started until the money is in' : '') +
          '</div>' +
          /* The board named the next deer and then made the processor go and find it: past the
             band colours, into Cooler, into Donated, down the list (seven steps, counted on
             11 November). The deer it names is one tap away now. */
          '<button class="btn" id="nextup" data-next="' + esc(up.Band) + '" style="width:100%">Open this deer</button>';
      })() +
      '<div class="status">Each list runs longest-hanging first. Tap a deer for its card. Amber: ' + s.startBy + ' hours hung, start processing. Red: over the maximum hold, tell Joe.</div>' +
      // v174: several deer broken down together are started together, each as its own start.
      (isViewer() ? '' : '<button class="btn alt" id="startmany" style="width:100%;margin:8px 0 0">Start several</button>') +
      '<button class="plain" id="reload">Refresh now</button></div>' +
      '<div class="card"><label for="bsearch">Find a deer <span class="hint">hunter ID, confirmation # or name</span></label>' +
      '<input id="bsearch" type="text" enterkeyhint="search" autocomplete="off" value="' + esc(boardQuery) + '" placeholder="1690575, MY4M3P or Bellabuono" autocorrect="off" spellcheck="false" autocapitalize="off">' +
      '<div style="display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin-top:8px">' +
      '<button type="button" class="btn ghost" id="bdaytoday" style="margin:0">Came in today</button>' +
      '<label for="bday" class="status" style="margin:0">or on</label>' +
      '<input id="bday" type="date" style="flex:1;min-width:140px;margin:0" aria-label="Deer that came in on another day"></div>' +
      '<div id="bhits">' + searchHtml(boardQuery) + '</div></div>' +
      (bandFilter ? '<div class="note ok">Showing ' + esc(bandFilter) + ' bands only. <button class="plain" id="clearband" style="padding:0">Show them all</button></div>' : '') +
      (noPlace.length ? '<div class="note bad" id="noplace"><b>' + noPlace.length + (noPlace.length === 1 ? ' skinned deer has' : ' skinned deer have') + ' no place recorded.</b> ' +
        'Nobody said where ' + (noPlace.length === 1 ? 'it was' : 'they were') + ' hung, so ' + (noPlace.length === 1 ? 'it is' : 'they are') + ' in no unit below. Open each and tap Set where it is' +
        (isMgr() ? ', or <button class="plain" data-go2="places" style="padding:0">confirm them all at once</button>' : '') + '.</div>' +
        drop('No place', 'Place not recorded', noPlace, null, null, 'say where each is') : '') +
      drop('Cooler', 'Cooler', cooler, coolerInner) +
      drop('MHU-2', 'MHU-2', m2, null, placeCap('MHU-2')) +   // v177: from Settings, no number of ours
      drop('MHU-1', 'MHU-1', m1, null, placeCap('MHU-1')) +
      drop('Ready to grind', 'Ready to grind', readyGrind, readyGrind.length ? readyGrind.map(deerRow).join('') : '<p class="status">Nothing is waiting for the grinder.</p>', null, readyGrind.length ? 'in lugs, oldest first' : 'none') +   // v176
      drop('In lugs', 'In lugs', inLugs, null, null, inLugs.length ? 'broken down, off the rail' : 'none') +
      drop('Ready', 'Ready for pickup or delivery', ready) +
      drop('Released', 'Released', released,
        released.length ? released.slice(0, RELEASED_SHOWN).map(d => deerRow(d)).join('')
          : '<p class="status">Nothing has gone out yet.</p>',
        null,
        released.length > RELEASED_SHOWN ? 'last ' + RELEASED_SHOWN + ' of ' + released.length
          : released.length ? 'most recent first' : 'none yet') +
      /* The band colours are a key, and a key goes after the thing it explains. Above the lists it
         was a screen of scrolling between a processor and the cooler on every visit. The "showing
         only" note stays above the lists, so a filter left on cannot be missed. */
      bandKeyHtml());
    { const nx = document.getElementById('nextup'); if (nx) nx.onclick = () => showDeer(nx.dataset.next); }
    coldFeesWire();
    { const many = document.getElementById('startmany'); if (many) many.onclick = () => { if (sm && sm.results) sm = null; showStartMany(); }; }   // v174
    elOr('reload').onclick = () => refresh();
    $app.querySelectorAll('[data-bandkey]').forEach(r => r.onclick = () => {
      bandFilter = bandFilter === r.dataset.bandkey ? '' : r.dataset.bandkey; showBoard();
    });
    const cb = document.getElementById('clearband');
    if (cb) cb.onclick = () => { bandFilter = ''; showBoard(); };
    const bs = document.getElementById('bsearch'), bh = document.getElementById('bhits');
    const wireHits = () => bh.querySelectorAll('[data-hit]').forEach(x => x.onclick = () => showSummary(x.dataset.hit));
    let timer = null;
    const paint = () => { if (bs.value === boardQuery) { bh.innerHTML = searchHtml(boardQuery); wireHits(); } };
    bs.oninput = () => {
      boardQuery = bs.value; clearTimeout(timer);
      const q = boardQuery;
      if (LUG_Q.test(q)) {   // v165: a lug number asks the board, not the season's deer
        lugHit = { q: q, board: null, busy: true };
        timer = setTimeout(() => call({ action: 'lugs' })
          .then(out => { if (lugHit.q === q) lugHit = { q: q, board: out, busy: false }; paint(); })
          .catch(() => { if (lugHit.q === q) lugHit.busy = false; paint(); }), 250);
      } else if (q.replace(/\s+/g, '').length >= 2) {
        farHits = { q: q, deer: [], busy: true };
        timer = setTimeout(() => call({ action: 'finddeer', q: q })
          .then(out => { if (farHits.q === q) farHits = { q: q, deer: (out && out.deer) || [], busy: false }; paint(); })
          .catch(() => { if (farHits.q === q) farHits.busy = false; paint(); }), 450);
      }
      paint();
    };
    wireHits();
    // v165: Enter on a lug search opens the deer in it.
    bs.addEventListener('keydown', e => { if (e.key !== 'Enter') return; const h = document.getElementById('lughit'); if (h && h.dataset.hit) { e.preventDefault(); showDeer(h.dataset.hit); } });
    // v123: the day buttons put the date in the search box, so it reads and clears like any search.
    const byDay = dt => { bs.value = mdy(dt); bs.oninput(); };
    elOr('bdaytoday').onclick = () => byDay(new Date());
    elOr('bday').onchange = e => { const m = String(e.target.value).match(/^(\d{4})-(\d\d)-(\d\d)$/); if (m) byDay(new Date(+m[1], +m[2] - 1, +m[3])); };
    // The cooler-duty pointer is the only data-go2 the board draws; wired here because the board
    // does not wire them generally.
    $app.querySelectorAll('[data-go2]').forEach(b => { b.onclick = () => {
      if (GO[b.dataset.go2]) GO[b.dataset.go2]();
      // The cooler duty is at the bottom of the check-in page now, so "Open it" has to take them to it.
      if (b.dataset.cd) setTimeout(() => { const w = document.getElementById('cdwrap'); if (w) w.scrollIntoView({ block: 'start' }); }, 60);
    }; });
    $app.querySelectorAll('details.drop').forEach(x => x.addEventListener('toggle', e => {
      e.stopPropagation(); if (x.open) boardOpen.add(x.dataset.drop); else boardOpen.delete(x.dataset.drop);
    }));
    $app.querySelectorAll('[data-row]').forEach(r => r.onclick = () => {
      const b = r.dataset.row; if (boardDeer.has(b)) boardDeer.delete(b); else boardDeer.add(b); showBoard();
    });
    $app.querySelectorAll('[data-band]').forEach(c => c.querySelectorAll('[data-a]').forEach(b => b.onclick = () => act(b.dataset.a, all.find(d => d.Band === c.dataset.band), c.querySelector('.form'))));
  }

  /* What is still owed on a privately processed deer.

     From 6 November custom processing is paid before the deer is cut, not when it is collected
     (Joe). The old way had the facility doing a day of skilled work on spec and then, if the money
     never came, holding a hunter's own venison over it — the worst of both ends. Asking at the
     door costs nothing and settles it. */
  function owedOn(d) {
    if (!d || d.Type !== 'Private') return null;
    const price = Number(d['Hunter price ($)'] || nz(S().privatePrice, 300)) || 0;
    const paid = Number(d['Paid ($)'] || 0) || 0;
    /* v134 (Joe, 22 November): "no charge" for private processing, with the reason. Backend 122
       keeps the reason on the deer; while it is there nothing is owing, whatever the price was. */
    const free = String(d['No charge'] || '').trim();
    if (free) return { price: paid, paid: paid, owing: 0, settled: true, free: free };
    const owing = Math.max(0, Math.round((price - paid) * 100) / 100);
    return { price: price, paid: paid, owing: owing, settled: owing <= 0 };
  }

  /* ---------- v171 (backend 148; Joe, 2 December 2026): crews ----------
     Who is on a deer. Everyone clocked in right now has a tickbox, already ticked; the person
     tapping is ticked and cannot be unticked; anybody else on staff can be added. `had` is a crew
     already saved on the deer. `o.free` is the close-out, where nobody is fixed; `o.wage` marks
     the people on a weekly wage, who are listed and not paid the fee. */
  const FLOOR_ACTIONS = ['start', 'finish', 'skinbegin', 'skin', 'setlugs', 'lugweights'];
  /* v176: nothing on a lug can be scanned, so the scan is gone. A tick that the tag on the lug
     says this band takes its place. It can be switched off by config, for the browser suites
     written before it (tests/serve-ui.py sets LUG_TAG_TICK: false). The live config.js does not
     name it, so it is on. */
  const TAG_TICK = CFG.LUG_TAG_TICK !== false;
  const deerTxt = v => (Math.round((Number(v) || 0) * 10) % 10 === 0 ? String(Math.round(Number(v) || 0)) : one(v));   // 3, or 0.4
  const usd = n => '$' + (Math.round((Number(n) || 0) * 100) / 100).toFixed(2);
  const one = n => (Math.round((Number(n) || 0) * 10) / 10).toFixed(1);
  const staffName = x => { const r = (st.home.staff || []).find(y => y.number === x); return r ? r.name : x; };
  const crewNames = v => String(v || '').split(/[,;\s]+/).filter(Boolean).map(x => first(staffName(x))).join(', ');
  const crewLine = d => (d['Breakdown crew'] || d['Packaging crew']) ? '<div class="status" data-crewline>' +
    (d['Breakdown crew'] ? 'Breakdown crew: <b>' + esc(crewNames(d['Breakdown crew'])) + '</b>' : '') + (d['Breakdown crew'] && d['Packaging crew'] ? ' · ' : '') +
    (d['Packaging crew'] ? 'Packaging crew: <b>' + esc(crewNames(d['Packaging crew'])) + '</b>' : '') + '</div>' : '';
  /* v174 (Joe, 3 December 2026): nobody is on a crew by default but the person tapping. The picker
     used to tick everyone clocked in, people tapped through it, and whoever was on the clock (Joe
     in the office, a manager on Other time) landed on crews they were never on: Joe on five deer
     on 3 December. Now everyone else clocked in is listed unticked; somebody on Other time is
     listed last, greyed. A crew already saved is shown as saved. `o.all` is the close-out's
     picker, which is as it was. */
  const otherNums = () => ((st.home || {}).onSite || []).filter(x => x.other).map(x => x.number);
  const crewRow = (id, x, ticked, mine, o) => { const other = !mine && otherNums().indexOf(x.number) >= 0;
    return '<label class="choice" data-crewrow' + (other ? ' data-crewother style="opacity:.6"' : '') + '><input type="checkbox" data-crew="' + id + '" value="' + esc(x.number) + '" data-crewname="' + esc(first(x.name)) + '"' +
      (ticked || mine ? ' checked' : '') + (mine ? ' disabled' : '') + '> <span>' + esc(x.name + ' (' + x.number + ')') + (mine ? ' <span class="hint">you</span>' : '') +
      (other ? ' <span class="hint">(on Other time)</span>' : '') +
      '</span></label>'; };   // v175 (backend 152): somebody on a weekly wage is paid his close-out share like anybody else
  function crewPick(id, label, had, o) {
    o = o || {};
    const me = st.staff.number, all = (st.home.staff || []).slice();
    if (!all.some(x => x.number === me)) all.unshift({ number: me, name: st.staff.name });
    const hadList = String(had || '').split(/[,;\s]+/).map(x => x.trim().toUpperCase()).filter(Boolean);
    const here = (st.home.onSite || []).map(x => x.number), oth = otherNums();
    const on = hadList.length ? hadList : o.all ? (here.length ? here : [me]) : (o.free ? [] : [me]);
    // The person tapping, then everyone else clocked in, then anybody on Other time who is not on the crew.
    const rank = x => (x.number === me ? 0 : oth.indexOf(x.number) >= 0 && on.indexOf(x.number) < 0 ? 2 : 1);
    const shown = all.filter(x => x.number === me || on.indexOf(x.number) >= 0 || here.indexOf(x.number) >= 0).map((x, i) => ({ x: x, i: i }))
      .sort((a, b) => rank(a.x) - rank(b.x) || a.i - b.i).map(q => q.x);
    const rest = all.filter(x => shown.indexOf(x) < 0);
    // "Same crew as last time": the crew this person was last on for this stage, to be looked at before saving.
    const last = o.stage ? (((st.home || {}).lastCrew || {})[o.stage] || []).filter(k => all.some(x => x.number === k)) : [];
    return '<div class="crew" data-crewbox="' + id + '" data-keep style="margin:10px 0"' + (o.wage ? ' data-wage="1"' : '') + '>' + (label ? '<label>' + label + '</label>' : '') +
      (last.some(k => k !== me) ? '<button type="button" class="btn ghost" data-crewlast="' + esc(last.join(',')) + '" style="margin:2px 0 6px">Same crew as last time</button>' : '') +
      shown.map(x => crewRow(id, x, on.indexOf(x.number) >= 0, x.number === me && !o.free, o)).join('') +
      (rest.length ? '<select data-crewadd="' + id + '" aria-label="Add somebody else" style="margin-top:6px"><option value="">Add somebody else…</option>' +
        rest.map(x => '<option value="' + esc(x.number) + '">' + esc(x.name + ' (' + x.number + ')') + '</option>').join('') + '</select>' : '') + '</div>';
  }
  const crewRead = id => Array.from(document.querySelectorAll('input[data-crew="' + id + '"]')).filter(x => x.checked).map(x => x.value);
  /* The button that saves names the crew it is about to save: "Save — crew: Ben, Hunter". */
  function crewBtn(id) {
    const names = Array.from(document.querySelectorAll('input[data-crew="' + id + '"]')).filter(x => x.checked).map(x => x.dataset.crewname || x.value);
    document.querySelectorAll('button[data-crewfor="' + id + '"]').forEach(b => { if (b.dataset.pressing) return;
      b.textContent = (b.dataset.crewbase || 'Save') + ' — crew: ' + (names.length ? names.join(', ') : 'nobody'); });
  }
  function wireCrew(root) {
    (root || document).querySelectorAll('[data-crewbox]').forEach(bx => {
      const id = bx.dataset.crewbox;
      if (bx.dataset.wired) { crewBtn(id); return; }
      bx.dataset.wired = '1';
      bx.addEventListener('change', e => { if (e.target && e.target.matches && e.target.matches('input[data-crew]')) crewBtn(id); });
      const addRow = k => {
        const x = (st.home.staff || []).find(y => y.number === k), sel = bx.querySelector('select[data-crewadd]');
        if (!x) return;
        const tmp = document.createElement('div');
        tmp.innerHTML = crewRow(id, x, true, false, { wage: bx.dataset.wage === '1' });
        if (sel) bx.insertBefore(tmp.firstChild, sel); else bx.appendChild(tmp.firstChild);
        if (sel) { const op = sel.querySelector('option[value="' + CSS.escape(k) + '"]'); if (op) op.remove(); sel.value = ''; if (sel.options.length < 2) sel.remove(); }
      };
      const sel = bx.querySelector('select[data-crewadd]');
      if (sel) sel.onchange = () => { if (sel.value) { addRow(sel.value); crewBtn(id); } };
      const last = bx.querySelector('[data-crewlast]');
      if (last) last.onclick = () => {
        const want = String(last.dataset.crewlast || '').split(',').filter(Boolean);
        want.forEach(k => { if (!bx.querySelector('input[data-crew][value="' + CSS.escape(k) + '"]')) addRow(k); });
        bx.querySelectorAll('input[data-crew]').forEach(i => { if (!i.disabled) i.checked = want.indexOf(i.value) >= 0; });
        crewBtn(id);
      };
      crewBtn(id);
    });
  }

  /* ---------- one lug, one deer at packaging (v171; v176: a tick, not a scan) ----------
     Nothing on a lug can be scanned. Before Start packaging or the finish form opens, the band and
     the hunter are shown large and "The tag on this lug says band ..." has to be ticked. The
     device then holds that one deer open for packaging until it is finished or closed here; a
     second deer is refused meanwhile. */
  function packOpen() {
    const p = st.packing;
    if (!p || !p.band) return null;
    const d = deerList().filter(x => band(x.Band) === p.band).pop();
    if (!d || d.Status !== 'Processing') { delete st.packing; save(); return null; }
    return p;
  }
  const packLine = d => { const p = st.packing;
    return (p && p.band === band(d.Band) && d.Status === 'Processing') ? '<div class="note ok" data-packing><b>Open for packaging on this device.</b> Lug tag checked' +
      '. <button class="plain" data-a="packclose" style="padding:0">Close packaging</button></div>' : ''; };
  function packGate(kind, d, box, after) {
    if (!TAG_TICK) return true;
    const b = band(d.Band), p = packOpen();
    if (p && p.band === b) return true;
    if (!box) return false;
    if (p) {
      box.innerHTML = '<div class="note bad" data-packbusy style="font-size:17px"><b>Band ' + esc(p.band) + ' is open for packaging on this device.</b> ' +
        'One deer at a time: finish that one first, or close it if it was opened by mistake.</div>' +
        '<button class="btn" id="pgopen">Open ' + esc(p.band) + '</button> <button class="btn ghost" id="pgclose">Close packaging on ' + esc(p.band) + '</button> <button class="btn ghost" id="pgx">Cancel</button>';
      elOr('pgopen').onclick = () => showDeer(p.band);
      elOr('pgclose').onclick = () => { delete st.packing; save(); act(kind, d, box, after); };
      elOr('pgx').onclick = () => { box.innerHTML = ''; };
      return false;
    }
    box.innerHTML = '<div class="card" data-packtick style="margin:0"><div class="status">One lug, one deer. Read the tag on the lug before you go on.</div>' +
      '<div id="ptband" style="font-size:38px;font-weight:800;letter-spacing:1px;line-height:1.1;margin:6px 0 0">' + esc(b) + '</div>' +
      '<div id="pthunter" style="font-size:26px;font-weight:700;margin:2px 0 10px">' + esc(d['Hunter name'] || 'No hunter name') + '</div>' +
      '<label class="choice" style="font-size:18px"><input type="checkbox" id="pttick"> <span><b>The tag on this lug says band ' + esc(b) + '.</b></span></label>' +
      '<div class="err" id="pterr"></div>' +
      '<button class="btn" id="ptgo">' + (kind === 'grind' ? 'Start packaging (get package numbers)' : 'Finish packaging') + '</button> <button class="btn ghost" id="pgx">Cancel</button></div>';
    try { box.scrollIntoView({ block: 'center' }); } catch (e) { /* an older browser: it is under the buttons */ }
    elOr('ptgo').onclick = () => {
      if (!document.getElementById('pttick').checked) { document.getElementById('pterr').textContent = 'Read the tag on the lug, then tick the box. Nothing goes ahead without it.'; return; }
      st.packing = { band: b, at: Date.now(), how: 'tag ticked' }; save();
      // The card says so at once, with its way out, without waiting for a redraw.
      const cardEl = box.closest ? box.closest('[data-band]') : null, ac = cardEl && !cardEl.querySelector('[data-packing]') ? cardEl.querySelector('.actions') : null;
      if (ac) { ac.insertAdjacentHTML('beforebegin', packLine(d)); const pc = cardEl.querySelector('[data-packing] [data-a="packclose"]'); if (pc) pc.onclick = () => act('packclose', d, box, after); }
      act(kind, d, box, after);
    };
    elOr('pgx').onclick = () => { box.innerHTML = ''; };
    return false;
  }

  /* ---------- v171: flagged shifts, and a clock-in past 40 hours (managers) ---------- */
  async function showHoursFlags(said) {
    if (!isMgr()) return showHome();
    if (redrawing && current === 'hoursflags' && document.getElementById('hfover')) return;   // a background redraw leaves the list, and a reason half typed, alone
    frame('hoursflags', 'Flagged shifts and hours', '<div id="hfbox"><p class="status">Loading…</p></div>');
    const box = document.getElementById('hfbox');
    const fail = e => { const x = document.getElementById('hferr'); const m = e.offline ? 'This needs signal.' : e.message; if (x) x.textContent = m; else toast(m); };
    const draw = (out, note) => {
      if (current !== 'hoursflags') return;
      const reasons = out.reasons || [], over = out.over || [], shifts = out.shifts || [];
      box.innerHTML = (note ? '<div class="note ok">' + esc(note) + '</div>' : '') + '<div class="err" id="hferr"></div>' +
        '<div class="card" id="hfover"><b>Clock-ins past ' + esc(out.cap || 40) + ' hours</b>' +
        (over.length ? over.map((x, i) => '<div class="trow" data-over="' + esc(x.number) + '" style="display:block"><b>' + esc(x.name) + '</b> is at <b>' + esc(one(x.hours)) + ' hours</b> this week and asked to clock in at ' + esc(t12(hhmm(x.asked))) + '.' +
          (x.approved ? '<div class="status">Approved by ' + esc(x.approved) + '</div>'
            : x.own ? '<div class="status">Another manager has to approve your own.</div>'
            : '<label for="ovwhy' + i + '">Why are the extra hours approved? <span class="hint">goes on the Hours row and to the alert list</span></label><input id="ovwhy' + i + '" type="text" maxlength="200" autocomplete="off">' +
              '<button class="btn" data-ovok="' + i + '" style="margin-top:8px">Approve the clock-in</button>') + '</div>').join('')
          : '<p class="status" style="margin:6px 0 0">Nobody is waiting. At ' + esc(out.cap || 40) + ' hours in the Sunday-to-Saturday week a clock-in is stopped until a manager approves it here, with a reason.</p>') + '</div>' +
        '<div class="card" id="hfshifts"><b>Shifts to check' + (shifts.length ? ' (' + shifts.length + ')' : '') + '</b>' +
        (shifts.length ? shifts.map((x, i) => '<div class="trow" data-shift="' + i + '" style="display:block"><b>' + esc(x.name) + '</b> · ' + esc(when(x.clockIn)) + ' to ' + (x.open ? 'still clocked in' : esc(t12(hhmm(x.clockOut)))) + ' · ' + esc(one(x.hours)) + ' h · ' +
          esc(x.kind === 'Other' ? 'Other' + (x.otherReason ? ': ' + x.otherReason : '') : 'Processing') +
          (x.why.indexOf('auto') >= 0 ? '<div class="status" style="color:var(--bad)" data-shwhy>' + (x.left ? 'Left site: seen away from Home Ground with no answer, clocked out at the time first seen away. Needs manager check.'
            : x.claim ? 'Closed automatically. They say they finished at ' + esc(t12(x.claim)) + ', which is later: approve the automatic time, or correct it to theirs.'
            : 'Auto closed — needs manager check.') + ' Left out of overtime until it is checked.</div>' : '') +
          // v177: a time picked on the clock card more than 10 minutes from the tap.
          (x.entered ? '<div class="status" style="color:var(--bad)" data-shent>' + esc(x.entered.say) + '. Left out of overtime until it is approved.</div>' : '') +
          // v182 (backend 159): "Correct my times" sent something only a manager can apply.
          (x.asked ? '<div class="status" style="color:var(--bad)" data-shask>' + esc(first(x.name)) + ' asks to correct this shift: ' + esc(x.asked.say) + '. Why: ' +
            esc(String(x.asked.reason || '').replace(/[.]+$/, '')) + '. Asked ' + esc(x.asked.at) + '. The shift keeps its times until this is answered.</div>' : '') +
          (x.away ? '<div class="status" data-shaway>Away check: ' + esc(x.away) + '</div>' : '') +
          (x.why.indexOf('taps') >= 0 ? '<div class="status" style="color:var(--bad)">Other time with ' + esc(x.taps) + ' processing tap' + (x.taps === 1 ? '' : 's') + ' inside it.</div>' : '') +
          (x.note ? '<div class="status">' + esc(x.note) + '</div>' : '') +
          (x.own ? '<div class="status" data-shown style="margin-top:8px">' + (x.asked ? 'Another manager has to answer a correction you asked for yourself.' : 'Another manager has to approve a time you entered yourself.') + '</div>'
            : x.asked ? '<div style="margin-top:8px"><button class="btn" data-askok="' + i + '">Approve the change</button> <button class="btn ghost" data-askno="' + i + '">Decline</button></div>'
            : '<div style="margin-top:8px"><button class="btn" data-shok="' + i + '">Approve</button>' + (x.open ? '' : ' <button class="btn ghost" data-shfix="' + i + '">Correct</button>') + '</div>') +
          '<div data-shform="' + i + '"></div></div>').join('')
          : '<p class="status" style="margin:6px 0 0">Nothing to check: no shift was closed automatically, no time was entered by hand, and no Other time has processing taps inside it.</p>') + '</div>' + hfMore(out);   // v175
      box.querySelectorAll('[data-ovok]').forEach(b => b.onclick = async () => {
        const x = over[+b.dataset.ovok], why = (document.getElementById('ovwhy' + b.dataset.ovok).value || '').trim();
        if (!why) return fail({ message: 'Say why the extra hours are approved. The reason is the record.' });
        try { draw(await call({ action: 'approvehours', staff: x.number, reason: why }), first(x.name) + ' can clock in now.'); } catch (e) { fail(e); }
      });
      box.querySelectorAll('[data-shok]').forEach(b => b.onclick = async () => {
        const x = shifts[+b.dataset.shok];
        try { draw(await call({ action: 'hourscheck', staff: x.number, clockIn: x.clockIn, approve: true }), 'Approved as it stands: ' + x.name + ', ' + when(x.clockIn) + '.'); refresh(true); } catch (e) { fail(e); }
      });
      box.querySelectorAll('[data-shfix]').forEach(b => b.onclick = () => {
        const i = b.dataset.shfix, x = shifts[+i], host = box.querySelector('[data-shform="' + i + '"]');
        host.innerHTML = '<div class="card" data-keep style="margin:10px 0 0"><label for="shout">Right clock-out time <span class="hint">leave as it is if only the category is wrong</span></label>' +
          '<input id="shout" type="time" value="' + esc(hm2(x.claim || hhmm(x.clockOut))) + '" data-was="' + esc(hm2(hhmm(x.clockOut))) + '">' +   // v175: the time they gave, to approve
          '<label for="shkind">Category</label><select id="shkind"><option value="Processing"' + (x.kind !== 'Other' ? ' selected' : '') + '>Processing</option>' +
          reasons.map(r => '<option value="Other|' + esc(r) + '"' + (x.kind === 'Other' && x.otherReason === r ? ' selected' : '') + '>Other: ' + esc(r) + '</option>').join('') + '</select>' +
          '<label for="shwhy">Why <span class="hint">goes on the Hours row and in the Log, with your name</span></label><input id="shwhy" type="text" maxlength="200" autocomplete="off">' +
          '<div class="err" id="sherr"></div><button class="btn" id="shsave">Save the correction</button> <button class="btn ghost" id="shx">Cancel</button></div>';
        elOr('shx').onclick = () => { host.innerHTML = ''; };
        elOr('shsave').onclick = async () => {
          const t = document.getElementById('shout'), k = document.getElementById('shkind').value.split('|'), why = (document.getElementById('shwhy').value || '').trim();
          const e2 = m => { document.getElementById('sherr').textContent = m; };
          if (!why) return e2('Say why it is being corrected. The reason is the record.');
          const body = { action: 'hourscheck', staff: x.number, clockIn: x.clockIn, reason: why, kind: k[0], otherReason: k[1] || '' };
          if (t.value && t.value !== t.dataset.was) body.out = t.value;
          try { draw(await call(body), 'Corrected: ' + x.name + ', ' + when(x.clockIn) + '.'); refresh(true); } catch (e) { e2(e.offline ? 'This needs signal.' : e.message); }
        };
      });
      // v182: the change is applied as asked, or declined with a reason; the person is told either way.
      box.querySelectorAll('[data-askok]').forEach(b => b.onclick = async () => {
        const x = shifts[+b.dataset.askok];
        try { draw(await call({ action: 'hourscheck', staff: x.number, clockIn: x.clockIn, ask: 'approve' }), 'Approved and applied: ' + x.name + ', ' + x.asked.say + '.'); refresh(true); } catch (e) { fail(e); }
      });
      box.querySelectorAll('[data-askno]').forEach(b => b.onclick = () => {
        const i = b.dataset.askno, x = shifts[+i], host = box.querySelector('[data-shform="' + i + '"]');
        host.innerHTML = '<div class="card" data-keep style="margin:10px 0 0"><label for="askwhy">Why is it declined? <span class="hint">goes in the Log, and to ' + esc(first(x.name)) + '</span></label>' +
          '<input id="askwhy" type="text" maxlength="200" autocomplete="off"><div class="err" id="askerr"></div>' +
          '<button class="btn" id="asksave">Decline the change</button> <button class="btn ghost" id="askx">Cancel</button></div>';
        elOr('askx').onclick = () => { host.innerHTML = ''; };
        elOr('asksave').onclick = async () => {
          const why = (document.getElementById('askwhy').value || '').trim(), e2 = m => { document.getElementById('askerr').textContent = m; };
          if (!why) return e2('Say why it is declined. The reason is the record.');
          try { draw(await call({ action: 'hourscheck', staff: x.number, clockIn: x.clockIn, ask: 'decline', reason: why }), 'Declined: ' + x.name + ', ' + x.asked.say + '. Nothing changed on the shift.'); refresh(true); }
          catch (e) { e2(e.offline ? 'This needs signal.' : e.message); }
        };
      });
      hfWire(out, box, draw, fail);   // v175
    };
    try { draw(await call({ action: 'hoursflags' }), said); }
    catch (e) { box.innerHTML = '<div class="note bad">' + esc(e.offline ? 'This list needs signal.' : e.message) + '</div>'; }
  }

  /* ---------- v171: the Day view (managers) ----------
     A month of days, a dot on each day anything happened (red where something needs a manager's
     eye), and the day itself as the backend's dayActivity() built it: "Needs your eye" first,
     then by person, by deer, and the logs. The chips filter; a deer opens its card; a name
     filters to that person. Nothing is worked out here but the filtering and the plain-text copy. */
  let dayAt = '', dayTab = 'person', dayWho = '', dayCat = '', dayData = null;
  const DAY_CATS = [['', 'Everything'], ['skinning', 'Skinning'], ['processing', 'Processing'], ['packaging', 'Packaging'], ['moves', 'Moves'], ['logs', 'Logs'], ['eye', 'Needs your eye']];
  function dayCss() {
    if (document.getElementById('day-css')) return;
    const c = document.createElement('style'); c.id = 'day-css';
    c.textContent = '.cal{display:grid;grid-template-columns:repeat(7,1fr);gap:4px;margin-top:8px}' +
      '.cal .wd{font-size:12px;color:var(--muted);text-align:center;font-weight:700}' +
      '.cal button{position:relative;border:1px solid var(--line);background:#fff;border-radius:9px;height:44px;font-size:16px;font-weight:700;color:inherit;cursor:pointer;padding:0}' +
      '.cal button.sel{background:var(--green);color:var(--on-green);border-color:var(--green)}' +
      '.cal button.today{outline:2px solid var(--brown);outline-offset:-2px}' +
      '.cal button:disabled{opacity:.35;cursor:default}' +
      '.ddot{display:inline-block;width:7px;height:7px;border-radius:50%;background:#8A8372}.ddot.eye{background:var(--bad)}' +
      '.cal button .ddot{position:absolute;left:50%;bottom:4px;margin-left:-3.5px}' +
      '.calhead{display:flex;align-items:center;justify-content:space-between;gap:8px}' +
      '.calhead button{border:1px solid var(--line);background:#fff;border-radius:9px;min-width:44px;height:40px;font-size:18px;font-weight:800;color:inherit;cursor:pointer}' +
      '.calhead button:disabled{opacity:.35}' +
      '.dchips{display:flex;flex-wrap:wrap;gap:6px;margin:8px 0}' +
      '.dchips button{border:1px solid var(--line);background:#fff;border-radius:99px;padding:8px 12px;font-size:14px;font-weight:700;color:var(--muted);cursor:pointer}' +
      '.dchips button.on{background:var(--green);color:var(--on-green);border-color:var(--green)}' +
      '.dtabs{display:flex;gap:6px;margin:10px 0}' +
      '.dtabs button{flex:1;border:1px solid var(--line);background:#fff;border-radius:9px;height:44px;font-size:15px;font-weight:800;color:var(--muted);cursor:pointer}' +
      '.dtabs button.on{background:var(--brown);color:var(--on-brown);border-color:var(--brown)}' +
      '.dline{display:flex;gap:10px;padding:8px 0;border-top:1px solid var(--line);font-size:15px;line-height:1.35}' +
      '.dline .tm{flex:none;width:96px;color:var(--muted);font-weight:700;font-size:13px}' +
      '.dline .tx{flex:1;min-width:0;overflow-wrap:anywhere}' +
      '.dline.eye .tx{color:var(--bad)}' +
      '.dband{border:0;background:none;padding:0;color:var(--green-dark);font-weight:800;text-decoration:underline;font-size:inherit;cursor:pointer}' +
      '.dname{border:0;background:none;padding:0;font-size:18px;font-weight:800;color:inherit;cursor:pointer;text-align:left}';
    document.head.appendChild(c);
  }
  function dayCal(month, sel, today) {
    const y = Number(sel.slice(0, 4)), m = Number(sel.slice(5, 7)), firstDow = new Date(y, m - 1, 1).getDay(), days = new Date(y, m, 0).getDate();
    const prev = isoDate(new Date(y, m - 1, 0)), nextFirst = isoDate(new Date(y, m, 1));
    let cells = ['S', 'M', 'T', 'W', 'T', 'F', 'S'].map(x => '<div class="wd">' + x + '</div>').join('');
    for (let i = 0; i < firstDow; i++) cells += '<div></div>';
    for (let d = 1; d <= days; d++) {
      const k = y + '-' + pad(m) + '-' + pad(d), dot = (month || {})[k];
      cells += '<button type="button" data-day="' + k + '" class="' + (k === sel ? 'sel' : '') + (k === today ? ' today' : '') + '"' + (k > today ? ' disabled' : '') +
        (dot ? ' data-dot="' + dot + '"' : '') + ' aria-label="' + esc(dayName(k)) + (dot === 'eye' ? ', needs your eye' : dot ? ', activity' : '') + '">' + d +
        (dot ? '<span class="ddot' + (dot === 'eye' ? ' eye' : '') + '"></span>' : '') + '</button>';
    }
    return '<div class="card" id="daycalcard"><div class="calhead"><button type="button" data-day="' + prev + '" aria-label="Previous month">‹</button><b id="calmonth">' +
      esc(new Date(y, m - 1, 1).toLocaleDateString('en-US', { month: 'long', year: 'numeric' })) + '</b>' +
      '<button type="button" data-day="' + nextFirst + '"' + (nextFirst > today ? ' disabled' : '') + ' aria-label="Next month">›</button></div>' +
      '<div class="cal">' + cells + '</div>' +
      '<p class="status" style="margin:8px 0 0"><span class="ddot eye"></span> needs your eye &nbsp; <span class="ddot"></span> activity</p></div>';
  }
  const dayFoot = p => 'Hours ' + one(p.hours) + (p.open ? ' (still clocked in)' : '') + (p.otherHours ? ' (' + one(p.processingHours) + ' processing, ' + one(p.otherHours) + ' other)' : '') +
    (p.uncheckedHours ? ' · ' + one(p.uncheckedHours) + ' h waiting for a manager’s check' : '') +
    ' · piece credit ' + one(p.credit) + ' deer (' + usd(p.piecePay) + ')' + (p.skinned ? ' · skinned ' + p.skinned + ' (' + usd(p.skinPay) + ')' : '') + (p.closePay ? ' · close-out ' + usd(p.closePay) : '');
  /* The whole day as plain text, for the records: not filtered by the chips. */
  function daySummary(o) {
    const L = ['Home Ground Facility: ' + dayName(o.date) + ', ' + o.date.slice(0, 4), ''];
    L.push('NEEDS YOUR EYE');
    if ((o.eye || []).length) o.eye.forEach(e => L.push('  ' + e.at + '  ' + e.who + ': ' + e.what + (e.band ? ' · band ' + e.band + (e.hunter ? ' (' + e.hunter + ')' : '') : '') + ' · Reason: ' + (e.reason || 'none recorded')));
    else L.push('  Nothing.');
    L.push('', 'BY PERSON');
    (o.people || []).forEach(p => { L.push(p.name + ' (' + p.number + ')'); p.lines.forEach(l => L.push('  ' + l.at + '  ' + l.text)); L.push('  ' + dayFoot(p), ''); });
    if (!(o.people || []).length) L.push('  Nobody clocked in or did anything in the app.', '');
    L.push('BY DEER');
    (o.deer || []).forEach(x => { L.push(x.band + (x.hunter ? ' ' + x.hunter : '') + (x.type ? ' · ' + x.type : '') + (x.lugs.length ? ' · lugs ' + x.lugs.join(', ') : ''));
      x.steps.forEach(q => L.push('  ' + q.at + '  ' + q.who + ': ' + q.text)); });
    if (!(o.deer || []).length) L.push('  No deer was touched.');
    L.push('', 'LOGS');
    (o.logs || []).forEach(l => L.push('  ' + (l.status === 'missing' ? 'MISSING  ' : l.status === 'warn' ? 'CHECK    ' : l.status === 'none' ? 'none     ' : 'done     ') + l.name + ': ' + l.text));
    return L.join('\n');
  }
  window.__hgDayText = () => (dayData ? daySummary(dayData) : '');   // so a test can read the summary
  window.__hgDay = d => showDay(d);                                    // and open a day without tapping through the months
  function wireDayCal() { $app.querySelectorAll('#daycal [data-day]').forEach(b => { b.onclick = () => showDay(b.dataset.day); }); }
  async function showDay(date) {
    if (!isMgr()) return showHome();
    dayCss();
    const today = isoDate(new Date());
    if (date && date !== dayAt) dayData = null;
    dayAt = date || dayAt || today;
    if (dayAt > today) dayAt = today;
    const held = redrawing && dayData && dayData.date === dayAt;
    frame('day', 'Day', '<div id="daycal">' + dayCal(dayData && dayData.date.slice(0, 7) === dayAt.slice(0, 7) ? dayData.month : {}, dayAt, today) + '</div>' +
      '<div id="daybox"><p class="status">Loading ' + esc(dayName(dayAt)) + '…</p></div>', false, dayAt);
    wireDayCal();
    if (held) return drawDay();
    const asked = dayAt;
    try { const out = await call({ action: 'day', date: asked }); if (current !== 'day' || dayAt !== asked) return; dayData = out; drawDay(); }
    catch (e) {
      if (current !== 'day' || dayAt !== asked) return;
      const box = document.getElementById('daybox');
      if (box) box.innerHTML = '<div class="note bad">' + esc(e.offline ? 'The Day view needs signal.' : e.message) + '</div>';
    }
  }
  function drawDay() {
    const o = dayData, box = document.getElementById('daybox'), cal = document.getElementById('daycal');
    if (!o || !box) return;
    if (cal) { cal.innerHTML = dayCal(o.month, dayAt, o.today || isoDate(new Date())); wireDayCal(); }
    const bandBtn = (html, bands) => { (bands || []).filter((b, i, a) => b && a.indexOf(b) === i).forEach(b => {
      html = html.split(esc(b)).join('<button type="button" class="dband" data-dband="' + esc(b) + '">' + esc(b) + '</button>'); }); return html; };
    const people = o.people || [], who = people.some(p => p.number === dayWho) ? dayWho : '';
    const catOk = c => !dayCat || c === dayCat;
    const eye = (o.eye || []).filter(e => !who || e.number === who);
    const eyeHtml = '<div class="card" id="dayeye"><b' + (eye.length ? ' style="color:var(--bad)"' : '') + '>Needs your eye' + (eye.length ? ' (' + eye.length + ')' : '') + '</b>' +
      (eye.length ? eye.map(e => '<div class="dline eye" data-eye><div class="tm">' + esc(e.at) + '</div><div class="tx"><b>' + esc(e.who) + '</b>: ' + esc(e.what) +
        (e.band ? ' · <button type="button" class="dband" data-dband="' + esc(e.band) + '">' + esc(e.band) + '</button>' + (e.hunter ? ' (' + esc(e.hunter) + ')' : '') : '') +
        // v174: a refusal and unrecorded work say what happened next in place of a reason; a refusal opens.
        '<div class="status">' + (e.note ? esc(e.note) : e.reason ? 'Reason: ' + esc(e.reason) : 'No reason recorded') + '</div>' +
        (e.stop ? '<button type="button" class="plain" data-daystop="' + esc(e.stop) + '" style="padding:4px 0">Open this refusal</button>' : '') + '</div></div>').join('')
        : '<p class="status" style="margin:6px 0 0">Nothing: no refusal, undo, void, discard, correction, auto clock-out, override, unrecorded work or station left unclean' + (who ? ' by this person' : '') + '.</p>') + '</div>';
    // v173: each Deer tally that day, with its counts. It opens read-only.
    const tallyHtml = (o.tallies || []).length ? '<div class="card" id="daytally"><b>Deer tally</b>' + o.tallies.map(t =>
      '<div class="dline" data-dtally="' + esc(t.id) + '"><div class="tm">' + esc(hhmm(t.started)) + '</div><div class="tx"><b>' + esc(t.by) + '</b>' + (t.finished ? '' : ' <span class="status">not finished</span>') +
      t.places.map(p => '<div>' + esc(p.place) + ': scanned ' + p.scanned + ' · matched ' + p.matched + ' · moved ' + p.moved + (p.undone ? ' (undone)' : '') + ' · not scanned ' + p.notScanned + ' · unknown ' + p.unknown + '</div>').join('') +
      '<button type="button" class="plain" data-dtallyopen="' + esc(t.id) + '" style="padding:4px 0">Open the results</button></div></div>').join('') + '</div>' : '';
    const chips = '<div class="dchips" id="daywho"><button type="button" data-who=""' + (who ? '' : ' class="on"') + '>Everyone</button>' +
      people.map(p => '<button type="button" data-who="' + esc(p.number) + '"' + (p.number === who ? ' class="on"' : '') + '>' + esc(first(p.name)) + '</button>').join('') + '</div>' +
      '<div class="dchips" id="daycat">' + DAY_CATS.map(c => '<button type="button" data-cat="' + c[0] + '"' + (c[0] === dayCat ? ' class="on"' : '') + '>' + c[1] + '</button>').join('') + '</div>';
    const tabs = '<div class="dtabs">' + [['person', 'By person'], ['deer', 'By deer'], ['logs', 'Logs']].map(t =>
      '<button type="button" data-dtab="' + t[0] + '"' + (t[0] === dayTab ? ' class="on"' : '') + '>' + t[1] + '</button>').join('') + '</div>';
    let body = '';
    if (dayTab === 'person') {
      body = people.filter(p => !who || p.number === who).map(p => {
        const ls = p.lines.filter(l => catOk(l.cat));
        if (dayCat && !ls.length) return '';
        return '<div class="card" data-dperson="' + esc(p.number) + '"><button type="button" class="dname" data-who="' + esc(p.number) + '">' + esc(p.name) + '</button> <span class="status">' + esc(p.number) + '</span>' +
          (ls.length ? ls.map(l => '<div class="dline' + (l.cat === 'eye' ? ' eye' : '') + '" data-dcat="' + esc(l.cat) + '"><div class="tm">' + esc(l.at) + '</div><div class="tx">' + bandBtn(esc(l.text), l.bands) + '</div></div>').join('')
            : '<p class="status">Clocked in; nothing else recorded in the app.</p>') +
          '<div class="status" data-dfoot style="border-top:1px solid var(--line);padding-top:8px;margin-top:4px">' + esc(dayFoot(p)) + '</div></div>';
      }).join('') || '<div class="card"><span class="status">' + (people.length ? 'Nothing matches that filter.' : 'Nobody clocked in or did anything in the app that day.') + '</span></div>';
    } else if (dayTab === 'deer') {
      body = (o.deer || []).map(x => ({ x: x, steps: x.steps.filter(q => catOk(q.cat) && (!who || q.number === who)) })).filter(q => q.steps.length).map(q =>
        '<div class="card" data-ddeer="' + esc(q.x.band) + '"><button type="button" class="dband" style="font-size:18px" data-dband="' + esc(q.x.band) + '">' + esc(q.x.band) + '</button> ' +
        '<span class="status">' + esc([q.x.hunter, q.x.type, q.x.status].filter(Boolean).join(' · ')) + (q.x.lugs.length ? ' · lugs ' + esc(q.x.lugs.join(', ')) : '') + '</span>' +
        q.steps.map(z => '<div class="dline' + (z.cat === 'eye' ? ' eye' : '') + '"><div class="tm">' + esc(z.at) + '</div><div class="tx"><b>' + esc(z.who) + '</b>: ' + esc(z.text) + '</div></div>').join('') + '</div>').join('') ||
        '<div class="card"><span class="status">' + ((o.deer || []).length ? 'Nothing matches that filter.' : 'No deer was touched that day.') + '</span></div>';
    } else {
      body = '<div class="card" id="daylogs">' + ((o.logs || []).map(l => '<div class="dline' + (l.status === 'missing' || l.status === 'warn' ? ' eye' : '') + '" data-dlog="' + esc(l.status) + '"><div class="tm">' +
        (l.status === 'missing' ? 'MISSING' : l.status === 'none' ? 'none' : l.status === 'warn' ? 'CHECK' : 'done') + '</div><div class="tx"><b>' + esc(l.name) + '</b>: ' + esc(l.text) + '</div></div>').join('') ||
        '<span class="status">No inspections or logs that day.</span>') + '</div>';
    }
    box.innerHTML = '<div class="card" id="dayhead"><b>' + esc(dayName(o.date)) + '</b> <span class="status">' + (o.live ? 'today, live' : 'a finished day') + ' · ' + people.length + ' ' + (people.length === 1 ? 'person' : 'people') +
      ' · ' + (o.deer || []).length + ' deer</span><div style="margin-top:8px"><button class="btn ghost" id="daycopy">Copy summary</button></div></div>' +
      eyeHtml + tallyHtml + chips + tabs + body;
    box.querySelectorAll('[data-dtallyopen]').forEach(b => { b.onclick = () => showTally(b.dataset.dtallyopen); });
    box.querySelectorAll('[data-daystop]').forEach(b => { b.onclick = () => showStop(b.dataset.daystop); });   // v174
    box.querySelectorAll('[data-who]').forEach(b => { b.onclick = () => { dayWho = b.dataset.who === dayWho && b.classList.contains('dname') ? '' : b.dataset.who; drawDay(); }; });
    box.querySelectorAll('[data-cat]').forEach(b => { b.onclick = () => { dayCat = b.dataset.cat; drawDay(); }; });
    box.querySelectorAll('[data-dtab]').forEach(b => { b.onclick = () => { dayTab = b.dataset.dtab; drawDay(); }; });
    box.querySelectorAll('[data-dband]').forEach(b => { b.onclick = () => showDeer(b.dataset.dband); });
    elOr('daycopy').onclick = async () => {
      const text = daySummary(o);
      try { await navigator.clipboard.writeText(text); toast('Copied the summary of ' + dayName(o.date) + '.', true); }
      catch (e) {
        const ta = document.createElement('textarea'); ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0'; document.body.appendChild(ta); ta.select();
        let ok = false; try { ok = document.execCommand('copy'); } catch (x) { ok = false; }
        ta.remove(); toast(ok ? 'Copied the summary of ' + dayName(o.date) + '.' : 'Could not copy on this device.', ok);
      }
    };
  }

  function deerCard(d) {
    const s = S();
    const h = hoursHung(d), bc = colourOf(d), isCold = d.Type === 'Cold storage';
    const owe = owedOn(d), live = d.Status !== 'Released' && d.Status !== 'Voided' && d.Status !== 'Discarded';
    const u = d.Status === 'Hanging' && !isCold ? urgency(d) : null;
    // Cold storage is not waiting to be processed, so the processing clock would mislabel it. Its
    // own limit is the Society's: five days, longer while there is room — a hunter to ring.
    const cls = d.Status !== 'Hanging' ? '' : isCold ? (h >= (s.coldDays || 7) * 24 ? ' amber' : '')
      : (h >= s.maxHold ? ' red' : h >= s.startBy ? ' amber' : '');
    const mineOrMgr = d['Processor number'] === st.staff.number || isMgr();
    /* The counter: taking a deer in, taking money for one, handing one back. Managers and intake
       only (Joe, 9 Nov). Until v76 the buttons were drawn for every processor and the backend
       accepted the action, so the rule lived in the order of the home tiles and nowhere else.
       The server is the gate; this only stops somebody tapping a button that is going to refuse
       them with a hunter standing there. */
    const counter = atDoor();
    const getSomeone = what => '<div class="note warn">' + esc(what) +
      ' is done by a manager or whoever is on intake. Get Joe, the facility manager or the person ' +
      'on the door — or tap <b>Need help</b> if nobody is here.</div>';
    const act = isViewer() ? '' : d.Status === 'Hanging' ? (isCold ? (counter ? '<button class="btn" data-a="release">Hunter collected it</button>' : getSomeone('Handing a deer back'))
      : (d['Skinner'] ? '' : skinBtn(d, 'a')) + '<button class="btn" data-a="start"' + confOff(d) + '>Start processing</button>' + confHold(d))
      // v171: anybody on staff; the packaging crew is often not who started it. v174: the lugs are weighed first.
      // v176: "Done breaking down" is the big button until the lugs are weighed; Finish packaging is only here once they are.
      : d.Status === 'Processing' ? ((weighOwedD(d) ? '<button class="btn" data-a="weigh" data-bddone style="font-size:20px;padding:16px 18px;flex-basis:100%">Done breaking down: meat is in lugs</button> ' : '') +
        (d.Type === 'Donated' && !d['First pack #'] ? '<button class="btn alt" data-a="grind"' + weighOff(d) + '>Start packaging (get package numbers)</button> ' : '') +
        (bdDoneD(d) ? '<button class="btn" data-a="finish">Finish packaging</button>' : '') +
        (weighOwedD(d) ? '' : ' <button class="btn ghost" data-a="weigh">' + (Object.keys(lugWeightsD(d)).length ? 'Re-weigh lugs' : 'Weigh lugs') + '</button>'))
      : d.Status === 'Ready' ? (counter ? '<button class="btn alt" data-a="release">Release</button>' : getSomeone('Releasing a deer')) : '';
    // A duplicate or a mistaken entry is not deleted, it is voided: the row stays and says so.
    const moveBtn = !isViewer() && !isCold && (d.Status === 'Hanging' || d.Status === 'Processing')
      ? ' <button class="btn ghost" data-a="move">Move to…</button>' : '';
    const voidBtn = !isViewer() && isMgr() && d.Status !== 'Voided'
      ? ' <button class="btn ghost" data-a="void">Void this check-in</button>' : '';
    /* v138 (Joe, 23 November): a deer that was checked in and cannot be used. Not a void: it was a
       deer, so its record stays whole and says it was thrown away, by whom and why. Managers and
       whoever is on intake (backend 125 is the gate). */
    const discardBtn = counter && live
      ? ' <button class="btn ghost" data-a="discard">Discard this deer</button>' : '';
    /* A typo in what the hunter said at the door is a typo, not a different deer. Correcting it is
       an amendment — the Edits tab keeps what it was, what it became, who changed it and why — so
       people fix the record instead of working around it. */
    const canEdit = !isViewer() && (isMgr() || /intake/i.test((st.staff || {}).role || ''));
    /* v127: a message to this deer's hunter, from the Home Ground line. Everyone but a view-only
       sign-in. 'Has hunter phone' comes from backend 111, because a processor is not sent the number. */
    /* v132 (Joe, 21 November: "could we also add 'message hunter' from their deer card?"). It was
       there only when the deer had a number, so on a deer without one there was simply no button
       and no reason given. It is on every live deer's card now; with no number, the screen it
       opens says so and how to add one. */
    const msgBtn = !isViewer() && d.Status !== 'Voided'
      ? ' <button class="btn ghost" data-a="msg">Message hunter</button>' : '';
    /* v133 (Joe, 22 November): "a deer that had its eye pecked out... I'd like to document that."
       A photo and a comment on the deer's own record, by anybody on staff, as many as it needs.
       'Photo notes' is the count, from backend 121; the second button is there once it has any. */
    const nNotes = Math.round(num(d['Photo notes'])) || 0;
    const noteBtn = isViewer() || d.Status === 'Voided' ? ''
      : ' <button class="btn ghost" data-a="note">Add photo &amp; comment</button>' +
        (nNotes ? ' <button class="btn ghost" data-a="notes">Photos &amp; comments (' + nNotes + ')</button>' : '');
    const editBtn = canEdit && d.Status !== 'Voided'
      ? ' <button class="btn ghost" data-a="edit">Correct the record</button>' : '';
    /* One step back. Every action here commits the instant it is tapped, which is right at a cold
       bench \u2014 but until 6 November almost none of them could be reversed, and the only way out
       was Void, which marks the whole deer as something that never happened. A mis-tapped start
       that also took a package number silently blocked the grinder for every other donated deer. */
    const undoBtn = (!isViewer() && d.undo && d.undo.step)
      ? ' <button class="btn ghost" data-a="undo"' + (d.undo.allowed ? '' : ' disabled title="' + esc(d.undo.why) + '"') +
        '>Undo: ' + esc(undoName(d.undo.step)) + '</button>' : '';
    // Money on a private deer, offered wherever the deer is: at the door, on the hook, on the
    // bench. It is first in the row because it is the thing that unblocks everything after it.
    const payBtn = (!isViewer() && owe && !owe.settled && live)
      ? (counter ? '<button class="btn alt" data-a="pay">Take $' + owe.owing + '</button> '
                 : '<div class="note warn">$' + owe.owing + ' is owing. A manager or whoever is on intake takes the payment — don’t take cash or a card yourself.</div>')
      : '';
    // v134: a manager can put the charge back on a deer that was marked no charge.
    const chargeBtn = (isMgr() && owe && owe.free && live)
      ? ' <button class="btn ghost" data-a="recharge">Charge for this deer after all</button>' : '';
    /* v139 (Joe, 23 November): "an after the fact option to add weight into the deer card after
       it's been skinned." The weight is asked for when skinning is finished and at Start
       processing, but a deer skinned before that, or started as "not weighed", had no way to get
       one. On any deer that has been skinned, by anybody on staff; with a weight already there it
       reads "Change". Backend 126 keeps the figure it replaced. */
    const hasCw = num(d['Carcass weight (lb)']) > 0;
    const cwBtn = !isViewer() && d.Status !== 'Voided' && (d['Skinner'] || d.Status !== 'Hanging')
      ? ' <button class="btn ghost" data-a="cw">' + (hasCw ? 'Change carcass weight' : 'Add carcass weight') + '</button>' : '';
    /* v174: a crew is edited while the deer is on the bench, by somebody on that crew or a manager.
       After Finish it is a record correction, as before. */
    const onCrew = v => String(v || '').toUpperCase().split(/[,;\s]+/).indexOf(String(st.staff.number || '').toUpperCase()) >= 0;
    const crewBtns = isViewer() || d.Status !== 'Processing' ? ''
      : ((isMgr() || onCrew(d['Breakdown crew'] || d['Processor number']) ? ' <button class="btn ghost" data-a="crewb">Edit breakdown crew</button>' : '') +
        ((String(d['Packaging crew'] || '').trim() || String(d['First pack #'] || '').trim()) && (isMgr() || onCrew(d['Packaging crew'])) ? ' <button class="btn ghost" data-a="crewp">Edit packaging crew</button>' : ''));
    // The lug weights, or that they are owed; and a finished deer's yield.
    const weighLine = (() => { const cell = String(d['Lug weights (gross lb)'] || '').trim(), w = lugWeightsD(d);
      if (!cell) return '';
      if (weighOwedD(d)) { const miss = lugsOfD(d).filter(k => !(w[k] > 0));
        return '<div class="note bad" data-weighowed style="font-size:17px"><b>When the meat is in lugs, tap Done breaking down.</b> It takes the lug weights. ' +
          (miss.length && Object.keys(w).length ? 'Lug' + (miss.length > 1 ? 's ' : ' ') + esc(lugTxt(miss)) + (miss.length > 1 ? ' are' : ' is') + ' not weighed yet. ' : '') +
          'Start packaging and Finish packaging stay locked until every lug on this deer is weighed.</div>'; }
      if (!Object.keys(w).length) return '';
      const cw = num(d['Carcass weight (lb)']), net = netVenD(d);
      return (readyGrindD(d) ? '<div class="note ok" data-readygrind style="font-size:17px"><b>In lugs: ready to grind.</b>' +
          (d['Breakdown finished'] ? ' Breakdown finished ' + esc(when(d['Breakdown finished'])) + (d['Breakdown finished by'] ? ' by ' + esc(String(d['Breakdown finished by']).replace(/^\S+\s+/, '')) : '') + '.' : '') + '</div>' : '') +
        '<div class="status" data-weighed>Lugs weighed: ' + esc(cell) + ' · net venison <b>' + esc(d['Net venison (lb)']) + ' lb</b>' + (cw > 0 ? ' · ' + r1(net / cw * 100) + '% of the carcass' : notWeighedD(d) ? ' · carcass not weighed, so there is no yield to check' : '') +
        (d['Lugs weighed by'] ? ' · ' + esc(String(d['Lugs weighed by']).replace(/^\S+\s+/, '')) : '') + '</div>'; })();
    const yieldLine = (() => { const p = d['Processing finished'] ? packYield(d) : null;
      if (p === null) return '';
      const out = yieldOut(p), seen = /\[yield [^\]]*(checked|approved)|\[weights reviewed /.test(String(d['Notes'] || '')),
        conf = /\[yield [^\]]*confirmed/.test(String(d['Notes'] || ''));   // v180: confirmed at the bench with a note
      return '<div class="' + (out ? 'note ' + (seen ? 'warn' : 'bad') : 'status') + '" data-yield="' + p + '">Yield: <b>' + p + '%</b> · ' + esc(d['Pounds packaged']) + ' lb packaged from a ' + esc(d['Carcass weight (lb)']) + ' lb carcass' +
        (out ? (seen ? ' · outside what one deer usually gives; a manager has looked at it' : conf ? ' · outside what one deer usually gives; confirmed with a note, and on Weights to review' : ' · <b>' + (p > (S().yieldStop || [15, 55])[1] ? 'more' : 'much less') + ' than one deer gives</b>: a manager checks it') : '') + '</div>'; })();
    return '<div class="card' + cls + (d.Type === 'Donated' ? ' donated' : '') + '" data-band="' + esc(d.Band) + '">' +
      '<div class="deer"><div><span class="band">' + esc(d.Band) + '</span> ' +
      '<span class="tag ' + (d.Type === 'Donated' ? 'don">DONATED' : 'prv">' + (isCold ? 'COLD STORAGE' : 'PRIVATE')) + '</span>' + (d['DDP deer'] === 'Yes' ? '<span class="tag">DDP</span>' : '') +
      (d.Type !== 'Donated' && d['Pork fat added'] === 'Yes' ? '<span class="tag">+ PORK FAT</span>' : '') +
      (d['Skull kept'] === 'Yes' ? '<span class="tag skull">KEEP THE SKULL</span>' : '') + skinFirstTag(d) +
      (notWeighedD(d) ? '<span class="tag" data-notweighed title="' + esc(d['Not weighed reason'] || '') + '">NOT WEIGHED</span>' : '') +   // v180
      (d.pending ? '<span class="pill wait">not sent yet</span>' : '') +
      (u ? '<span class="pill" style="background:' + u.colour + ';color:#fff;font-weight:700">' + u.level.toUpperCase() + '</span>' : '') +
      '<div class="status">' + (bc ? swatch(bc) + ' · ' : '') +
      'in ' + esc(d.Intake) + ' · ' + esc(d.Deer || '') + (d['Antler points'] ? ' (' + esc(d['Antler points']) + ' pts)' : '') + ' · ' + esc(d['Hunter number'] || d['Hunter name'] || '') +
      (d['Skinner name'] ? ' · skinned by ' + esc(d['Skinner name']) : '') +
      (d.Butcher ? ' · ' + esc(d.Butcher) + (d['Processor number'] ? ' (' + esc(d['Processor number']) + ')' : '') : '') +
      (d['Intake weight (lb)'] ? ' · ' + esc(d['Intake weight (lb)']) + ' lb in' + (d['Weighed as'] === 'Not dressed' ? ' (not dressed)' : '') + corrTag(d, 'Intake weight (lb)') : '') +
      (d['Carcass weight (lb)'] ? ' · ' + esc(d['Carcass weight (lb)']) + ' lb carcass' + corrTag(d, 'Carcass weight (lb)') : '') +
      (notWeighedD(d) ? ' · carcass <b>not weighed</b>' + (d['Not weighed reason'] ? ' (' + esc(d['Not weighed reason']) + ')' : '') : '') +   // v180
      (d['Pounds packaged'] ? ' · ' + esc(d['Pounds packaged']) + ' lb packaged' + corrTag(d, 'Pounds packaged') : '') + '</div>' +
      (d.Status === 'Hanging' || d.Status === 'Processing' ? '<div class="status" data-place="' + esc(placeOf(d)) + '">Where: <b>' + esc(placeWord(d)) + '</b>' +
        (placeOf(d) && d['Moved at'] ? ' since ' + esc(when(d['Moved at'])) : '') + '</div>' : '') + '</div>' +   // v173
      '<div class="hrs">' + (d.Status === 'Released' || d.Status === 'Discarded' ? '' : Math.floor(h) + ' h') + '</div></div>' +
      (d.Status === 'Discarded' ? '<div class="note bad" data-discarded><b>Discarded</b>' + (d['Discard reason'] ? ': ' + esc(d['Discard reason']) : '') +
        (d['Discarded by'] ? ' · ' + esc(d['Discarded by']) : '') + (d['Discarded'] ? ' · ' + esc(d['Discarded']) : '') + '</div>' : '') +
      (d.Status === 'Voided' ? '<div class="note bad"><b>Voided</b>' + (d['Void reason'] ? ': ' + esc(d['Void reason']) : '') +
        (d['Voided by'] ? ' · ' + esc(d['Voided by']) : '') + '</div>' : '') +
      (d.Cuts && d.Status !== 'Released' ? '<div class="note ok"><b>Cuts:</b> ' + esc(d.Cuts) + '</div>' : '') +
      (d['Permit year'] && d.Type === 'Donated' ? '<div class="status" data-py>Free permit license year: <b>' + esc(d['Permit year']) + '</b></div>' : '') +   /* v146 */
      correctedHtml(d) +   /* v147: every corrected food-safety value, who and when */
      /* Loud, and on every card, because it is read by whoever is about to take the head off and
         the cost of missing it cannot be undone. It stays visible after release too, so a hunter
         who comes back for the rack can be answered from the record. */
      (d['Skull kept'] === 'Yes'
        ? '<div class="note warn" style="font-size:17px"><b>Keep the skull and antlers.</b> ' +
          (d.Status === 'Released' ? 'It went with the deer.' :
            'The antler band reads SAVE FOR HUNTER, ' + esc(band(d.Band)) + '. Once skinned, the head goes in the original deer cooler for the hunter to pick up. It does not go in the waste barrel.') +
          '</div>' : '') +
      (owe && live && !owe.settled
        ? '<div class="note bad" style="font-size:17px"><b>$' + owe.owing + ' owing</b>' +
          (owe.paid ? ' of $' + owe.price + ' ($' + owe.paid + ' paid)' : '') +
          '. Custom processing is paid before it is cut' +
          (d.Status === 'Hanging' ? ' — it cannot be started until it is.' : '.') + '</div>'
        : owe && live && owe.free
          ? '<div class="note ok" data-nocharge><b>No charge for custom processing.</b> ' + esc(owe.free) +
            (owe.paid ? ' · $' + owe.paid + ' was paid before that' : '') + '</div>'
        : owe && live && owe.settled
          ? '<div class="note ok">Custom processing paid: <b>$' + owe.paid + '</b>' +
            (d['Payment method'] ? ' · ' + esc(d['Payment method']) : '') + '</div>' : '') +
      (lugOpenD(d) ? (lugsOfD(d).length ? '<div class="note ok" data-luglist><b>Lug' + (lugsOfD(d).length > 1 ? 's ' : ' ') + esc(lugTxt(lugsOfD(d))) + '</b> — where this deer\'s meat is now</div>'
          // v181 (backend 158): on the bench and in no lug. Nobody can find it by the lug until a manager sets one.
          : d.Status === 'Processing' ? '<div class="note bad" data-nolug><b>No lug on its record.</b> Its breakdown has started, so its meat is in a lug: ' +
            (isMgr() ? 'find it and set it on <button type="button" class="plain" data-nolugopen style="padding:0;text-decoration:underline">Deer without a lug</button>.' : 'tell a manager which lug it is in.') + '</div>' : '')
        : d['Lug'] ? '<div class="note ok"><b>Lug ' + esc(d['Lug']) + '</b> — where this deer\'s trim went</div>' : '') +   // v165
      crewLine(d) + packLine(d) +   // v171
      weighLine + yieldLine +       // v174
      (d['First pack #'] && d['Last pack #'] ? '<div class="note ok"><b>Package numbers ' + esc(d['First pack #']) + '–' + esc(d['Last pack #']) + '</b> (MassWildlife)</div>'
        : d['First pack #'] ? '<div class="note warn" style="font-size:17px">Label the 2 lb packages in order from <b>' + esc(d['First pack #']) + '</b>: ' + esc(d['First pack #']) + ', ' + esc(('000' + (parseInt(d['First pack #'], 10) + 1)).slice(-4)) + ', …</div>' : '') +
      (d.Status === 'Released' ? '<div class="status">Released ' + esc(d.Released) + ' to ' + esc(d['Released to']) + '</div>' : '') +
      quickNote(d, live) +   /* v163 */
      tagPhotoRow(d) +
      '<div class="actions">' + payBtn + act + moveBtn + (live && !isViewer() && lugOpenD(d) ? '<button class="btn ghost" data-a="lugs">Lugs</button>' : '') +   // v165
      crewBtns +   // v174
      (live && !isViewer() ? '<button class="btn ghost" data-a="print">Print band</button>' : '') +
      (live && !isViewer() && antlerBandFor(d) ? '<button class="btn ghost" data-a="antlerprint">Print antler band</button>' : '') + msgBtn + noteBtn + cwBtn + editBtn + chargeBtn + undoBtn + discardBtn + voidBtn + '</div><div class="form"></div></div>';
  }

  /* Starting work while clocked out is how hours go missing: nobody forgets to clock in on purpose,
     they forget because the deer is in front of them. So the two actions that mean "I am working
     now" ask first, with one tap to clock in and carry on. A manager recording someone else's
     skinning, or anyone who really is not on the clock, can carry on without (Joe, 7 November). */
  /* ---- the pre-op gate, at the bench ----
     A deer is processed in the unit it is hanging in, and skinning always happens in MHU #1's
     front room, so which record has to be signed is known without asking anybody (Joe, 9 Nov).
     The server enforces the same rule - an action queued offline replays through it - and this
     copy exists so the person at the bench is told why before they fill a form in, rather than
     after they press send. There is no override, deliberately. */
  const PRE_UNIT = { 'MHU-1': 'MHU #1', 'MHU-2': 'MHU #2', 'Cooler': 'MHU #1' };
  const preopState = () => st.home.preopToday || {};
  const unitReady = u => !!((preopState().ready || {})[u]);
  const few = l => (l || []).slice(0, 3).join(', ') + ((l || []).length > 3 ? ' and ' + (l.length - 3) + ' more' : '');
  const unitWhy = u => {
    const p = preopState(), b = (p.units || {})['Both units'], x = (p.units || {})[u];
    if (!p.done) return 'No pre-op sanitation record has been signed today.';
    if (b && (b.held || []).length) return 'Pre-op: ' + few(b.held) + ' is still not released, so nothing should be using it.';
    if (b && !b.complete) return 'The pre-op record is not finished \u2014 ' + few(b.missing) + ' still unanswered.';
    if (!x) return '';
    if ((x.held || []).length) return u + ': ' + few(x.held) + ' is still not released, so nothing should be using it.';
    if (!x.complete) return u + '\u2019s pre-op is not finished \u2014 ' + few(x.missing) + ' still unanswered.';
    return '';
  };
  /* One unit, never two: a carcass in MHU #2 is skinned by definition, so a blank Skinner is a
     records gap rather than an unskinned deer, and it must not put MHU #1's record in front of
     somebody working in MHU #2 (Joe, 9 Nov). */
  const unitsNeeded = (kind, d) => kind === 'skin' ? ['MHU #1'] : [PRE_UNIT[placeOf(d)] || 'MHU #1'];
  /* Why a deer cannot be skinned right now, or ''. Only a line marked unacceptable today and not
     released, on the shared list or MHU #1's. No pre-op record at all is not a reason (v124). */
  const skinHeld = () => {
    const p = preopState(), b = (p.units || {})['Both units'], x = (p.units || {})['MHU #1'];
    if (!p.done) return '';
    const held = (b && (b.held || []).length) ? b.held : (x && (x.held || []).length) ? x.held : null;
    return held ? 'Pre-op: ' + few(held) + ' is still not released, so nothing should be using it. Skinning waits for that.' : '';
  };
  const preopBlock = (kind, d) => {
    const need = unitsNeeded(kind, d).filter(u => !unitReady(u));
    if (!need.length) return null;
    const u = need[0], other = u === 'MHU #1' ? 'MHU #2' : 'MHU #1';
    /* "Is it still in MHU-1?" is only worth asking when the OTHER unit is signed off, because
       that is the one case where an unrecorded move is the likely explanation. Asked on every
       start it would be clicked through, and a prompt people dismiss by reflex is worse than no
       prompt at all - it trains the habit you need broken when it matters (Joe, 9 Nov). */
    return { unit: u, other: other, why: unitWhy(u),
      stale: kind === 'start' && unitReady(other) && PRE_UNIT[placeOf(d)] === u };
  };
  const preopStop = (g, d, box, after) => {
    if (!box) return toast(g.why, false);
    box.innerHTML = '<div class="note bad" style="font-size:17px"><b>' + esc(g.why) + '</b>' +
      (g.stale ? '<br><br>' + esc(band(d.Band)) + ' is on the board in <b>' + esc(placeOf(d)) + '</b>, and ' +
        esc(g.other) + '\u2019s pre-op is signed. If the deer has been moved, record the move on the deer board first.' : '') +
      '</div>' +
      '<button class="btn" id="pgpre">Go to ' + esc(g.unit) + '\u2019s pre-op</button> ' +
      (g.stale ? '<button class="btn alt" id="pgmove">Move it</button> ' : '') +
      '<button class="btn ghost" id="pgback">Back</button>';
    elOr('pgpre').onclick = () => GO.preop();
    const mv = document.getElementById('pgmove');
    if (mv) mv.onclick = () => act('move', d, box, after);
    elOr('pgback').onclick = () => { box.innerHTML = ''; if (after) after(); };
  };

  /* The day's operational sanitation duty. One person, one record, chosen by the server among
     whoever is on the floor and standing on the fewest signed records. It blocks that person's
     NEXT deer rather than interrupting the one in their hands (Joe, 9 Nov) — which is why this
     sits beside the pre-op gate in act() and nowhere else. */
  const opsDuty = () => st.home.opsDuty || {};
  const opsStop = (box, after) => {
    const o = opsDuty();
    if (!box) return toast('Operational sanitation is yours today. Sign it before the next deer.', false);
    box.innerHTML = '<div class="note bad" style="font-size:17px"><b>Operational sanitation is yours today.</b>' +
      '<br><br>It came up at ' + esc(t12(o.from || '')) + ' and has not been signed. Walk the building, ' +
      'mark every line C, N or N/A, and this deer starts straight after.</div>' +
      '<button class="btn" id="odgo">Go to Operational sanitation</button> ' +
      '<button class="btn ghost" id="odback">Back</button>';
    elOr('odgo').onclick = () => GO.opssop();
    elOr('odback').onclick = () => { box.innerHTML = ''; if (after) after(); };
  };

  let clockNudged = false;
  /* v138: what a discard did, on its own screen. A toast is gone in seconds, and "Joe was not texted"
     or "the email was not drafted" is something somebody has to act on. */
  function showDiscarded(d, why, out, after) {
    const b = band(d.Band), donated = d.Type === 'Donated';
    const texted = out.already ? '' : out.texted
      ? '<div class="note ok" id="dctext">Joe has been texted' + (out.textTo ? ' at ' + esc(out.textTo) : '') + '.</div>'
      : '<div class="note bad" id="dctext" style="font-size:17px"><b>Joe has NOT been texted.</b> ' + esc(out.textWhy ? 'Why: ' + out.textWhy + '. ' : '') + 'Ring or text him yourself now.</div>';
    const drafted = out.already || !donated ? '' : out.drafted
      ? '<div class="note ok" id="dcmail">The email to MassWildlife and Tick Free MV is saved as a draft in the Home Ground Gmail for Joe to read and send' +
        (out.draftTo ? '' : ', with nobody on the To line yet') + '. Nothing has been sent, and nothing has changed on the Donations tab.</div>'
      : '<div class="note bad" id="dcmail" style="font-size:17px"><b>The email to MassWildlife and Tick Free MV was NOT drafted.</b> ' + esc(out.draftWhy ? 'Why: ' + out.draftWhy + '. ' : '') +
        'Tell Joe it has to be written by hand.</div>' +
        (out.email ? '<div class="card"><b>' + esc(out.email.subject || '') + '</b><div id="dcwords" style="white-space:pre-wrap;margin-top:8px">' + esc(out.email.body || '') + '</div></div>' : '');
    frame('discarded', 'Deer discarded',
      '<div class="card"><span class="band">' + esc(b) + '</span> ' + esc(d['Hunter number'] || d['Hunter name'] || '') +
      '<div class="note bad" style="margin-top:8px"><b>Discarded.</b> ' + esc(why) + '</div>' +
      (out.already ? '<div class="note warn">It was already recorded as discarded. Nothing was texted or drafted a second time.</div>' : '') +
      texted + drafted +
      (d['First pack #'] ? '<div class="note warn">Its package numbers: <b>' + esc(d['First pack #']) + (d['Last pack #'] ? ' to ' + esc(d['Last pack #']) : ' onward') + '</b>.</div>' : '') + '</div>' +
      '<button class="btn" id="dcback" style="width:100%">Back to the board</button>', false, b);
    elOr('dcback').onclick = () => (after ? after() : showBoard());
  }
  /* v163: what a quick check-in still owes, on the deer's card, with the way to finish it. */
  function quickNote(d, live) {
    if (!quickOwed(d)) return '';
    const miss = quickMissing(d);
    return '<div class="note warn" data-quicknote style="font-size:16px"><b>Quick check-in: details owed.</b> ' +
      (miss.length ? 'Still to take: ' + esc(miss.join(', ')) + '. ' : '') +
      '<span class="status">Nothing waits on it; finish it while the hunter is here if you can.</span>' +
      (live && atDoor() ? '<div style="margin-top:8px"><button class="btn" data-a="finishin">Finish check-in</button></div>' : '') + '</div>';
  }
  function act(kind, d, box, after) {
    if (kind === 'finishin') { showIntake(null, d); return; }   // v163
    // v179: at the week's processing hours, a manager on a weekly wage is asked before Start processing or Skin it. Never refused.
    if ((kind === 'skin' || kind === 'start') && procCapStop(kind === 'skin' ? 'Skin it' : 'Start processing', () => act(kind, d, box, after))) return;
    if (kind === 'packclose') { delete st.packing; save(); toast('Packaging closed on this device for band ' + band(d.Band) + '.', true); if (after) after(); return; }   // v171
    // v174: packaging waits for the lug weights. Any way into the two forms lands on the weights instead.
    if ((kind === 'grind' || kind === 'finish') && weighOwedD(d)) { toast('Done breaking down comes first. Packaging is locked until every lug on this deer is weighed.'); kind = 'weigh'; }
    // v171: one lug, one deer. v176: the tag on the lug is ticked before package numbers or the finish form open.
    if ((kind === 'grind' || kind === 'finish') && !isViewer() && !packGate(kind, d, box, after)) return;
    // v175: Start on a deer that is already being processed (a card drawn before it was) shows who has it.
    if (kind === 'start' && d) { const live = deerList().filter(x => band(x.Band) === band(d.Band)).pop(); if (live && live.Status === 'Processing') return showDeer(d.Band, false, 'already'); }
    lugCss();   // v165
    // v154: the buttons are disabled; this is for any other way into the three forms.
    if ((kind === 'skin' || kind === 'skindone' || kind === 'start') && owesConf(d)) { toast(CONF_BLOCK); return; }
    // v158 (backend 139): an equipment issue logged with "Stop processing until fixed". The backend refuses it too.
    if (kind === 'start' && stopIssue()) { toast(stopText()); return; }
    if ((kind === 'skin' || kind === 'start') && !isViewer() && !st.home.clockedIn && !clockNudged && box) {
      box.innerHTML = '<div class="note warn" style="font-size:17px"><b>You\'re not clocked in.</b> Clock in now and carry on?</div>' +
        '<div class="err" id="cnerr"></div>' +
        '<button class="btn" id="cnin">Clock in and carry on</button> <button class="btn ghost" id="cnskip">Carry on without</button>';
      elOr('cnskip').onclick = () => { clockNudged = true; act(kind, d, box, after); clockNudged = false; };
      elOr('cnin').onclick = async e => {
        e.target.disabled = true;
        try { await clockInNow(); act(kind, d, box, after); }
        catch (x) { e.target.disabled = false; document.getElementById('cnerr').textContent = x.offline ? 'Clocking in needs signal. Carry on without and tell Joe the time.' : x.message; }
      };
      return;
    }
    /* Starting a deer needs its unit's pre-op signed. Skinning does not (Joe, 20 November, v124):
       it was held to the same gate, so a deer could not be skinned at the end of a shift on a day
       nobody had processed. Skinning is its own job now. What still stops it is a pre-op that WAS
       signed today and marks something skinning uses unacceptable and not released: somebody
       having said "do not use this" is not the same as nobody having looked. Backend 108 holds
       the same line. */
    if (kind === 'start' && !isViewer()) {
      const g = preopBlock(kind, d);
      if (g) return preopStop(g, d, box, after);
    }
    if (kind === 'skin' && !isViewer()) {
      const why = skinHeld();
      if (why) return preopStop({ unit: 'MHU #1', other: 'MHU #2', why: why, stale: false }, d, box, after);
    }
    /* Starting a deer only. Skinning is left alone deliberately: a carcass that has been skinned
       and not hung is the one thing in the building that cannot wait, and the duty can. */
    if (kind === 'start' && !isViewer() && opsDuty().blocking) return opsStop(box, after);
    if (kind === 'msg') return showDropTexts(band(d.Band), '', after || (() => showBoard()));
    if (kind === 'note') return addDeerNote(d, box, after);
    if (kind === 'notes') return showDeerNotes(d, box);
    if (kind === 'print') return printBand(d);
    if (kind === 'antlerprint') return printAntlerBand(d);
    if (kind === 'tagshow' || kind === 'scrshow') return showTagImg(d, kind === 'tagshow' ? 'tag' : 'screen', box);
    if (kind === 'tagadd') return addTagPhoto(d, box, after);
    if (kind === 'scradd') return addTagPhoto(d, box, after, 'screen');   // v168
    if (kind === 'taghist') return showTagHist(d, box);                  // v168
    if (kind === 'grind') return grindAsk(d, box, after);   // v171: with the packaging crew
    if (kind === 'undo') return askUndo(d, box, after);
    const s = S();
    const fatPct = d.Type === 'Donated' ? s.fatDonated : (d['Pork fat added'] === 'Yes' ? s.fatPrivate : 0), fatOn = fatPct > 0, fat = fatPct / 100;
    // Donated deer have their package numbers reserved before grinding, so the last label written
    // is known and the count follows from it. Everything else is still counted.
    const firstPack = parseInt(d['First pack #'], 10) || 0;
    const byLast = d.Type === 'Donated' && firstPack > 0;
    // Donated, on the bench, and no number drawn yet. The one state the finish form cannot answer.
    const needsPack = d.Type === 'Donated' && !firstPack;
    const owe = owedOn(d), isCold = d.Type === 'Cold storage';
    const v = id => (document.getElementById(id) || {}).value || '';
    const opts = (list, cur) => ['<option value=""></option>'].concat(list.map(x =>
      '<option' + (String(cur) === x ? ' selected' : '') + '>' + esc(x) + '</option>')).join('');
    /* The two skinning forms share who and which lug (v129). Whoever started it is the default at
       the finish; a manager can name anybody, everyone else records themselves. */
    /* v147 (backend 132): the full set, for the people on the Settings row "Full record
       correction". Each row is [key the backend knows, label, kind, column, food-safety record?].
       Every input carries what it showed when the form opened (data-was), and only a value that
       was changed is sent, so opening the form and correcting a phone number corrects nothing else. */
    const FULL_FIELDS = [
      // v175 (backend 152): what the deer is. Managers only; the backend moves the money with it and says what moved.
      ['h', 'What it is'], ['type', 'Type', ['Donated', 'Cold storage'], 'Type'],
      ['h', 'Check-in'],
      ['intakeAt', 'Checked in', 'time', 'Intake', 1], ['shotAt', 'Shot', 'text', 'Shot at', 1],
      ['intakeBy', 'Checked in by', 'text', 'Intake by'], ['hunterNumber', 'Hunter number', 'text', 'Hunter number'],
      ['bandColour', 'Band color', 'text', 'Band colour'], ['confirmationChecked', 'Confirmation checked', 'yn', 'Confirmation checked'],
      ['dressed4h', 'Field dressed within 4 h', 'yn', 'Field dressed within 4 h'], ['ddp', 'DDP deer', 'yn', 'DDP deer'], ['iap', 'IAP deer', 'yn', 'IAP deer'],
      ['h', 'Where it is'],
      ['status', 'Status', ['Hanging', 'Processing', 'Ready', 'Released'], 'Status'], ['location', 'Location', PLACES, 'Location'],
      ['movedAt', 'Moved at', 'time', 'Moved at', 1], ['movedBy', 'Moved by', 'text', 'Moved by'],
      ['h', 'Skinning'],
      ['lug', 'Lug number', 'lug', 'Lug'], ['skinningStarted', 'Skinning started', 'time', 'Skinning started', 1],
      ['skinningBy', 'Skinning started by', 'text', 'Skinning by'], ['skinner', 'Skinner', 'staff', 'Skinner'],
      ['skinnedAt', 'Skinned at', 'time', 'Skinned at', 1], ['skinnedAtStation', 'Skinned at the station', 'yn', 'Skinned at station'],
      ['antimicrobial', 'Antimicrobial spray', 'yn', 'Antimicrobial spray', 1],
      ['h', 'Processing'],
      ['processor', 'Butcher and processor', 'staff', 'Processor number'], ['processingStarted', 'Processing started', 'time', 'Processing started', 1],
      ['breakdownCrew', 'Breakdown crew (staff numbers, like P-002, P-005)', 'text', 'Breakdown crew'], ['packagingCrew', 'Packaging crew (staff numbers)', 'text', 'Packaging crew'],   // v171
      ['processingFinished', 'Processing finished', 'time', 'Processing finished', 1], ['carcassWeight', 'Carcass weight (lb), or N/A', 'text', 'Carcass weight (lb)', 1],
      ['porkFat', 'Pork fat added', ['Yes', 'No', 'No (out of stock)'], 'Pork fat added'],
      ['groundPackages', 'Ground packages', 'int', 'Ground packages', 1], ['groundLb', 'Ground venison (lb)', 'num', 'Ground venison (lb)', 1],
      ['porkLb', 'Pork fat (lb)', 'num', 'Pork fat (lb)', 1], ['intactPackages', 'Intact cut packages', 'int', 'Intact cut packages', 1],
      ['intactLb', 'Intact cuts (lb)', 'num', 'Intact cuts (lb)', 1], ['poundsPackaged', 'Pounds packaged', 'num', 'Pounds packaged', 1],
      ['firstPack', 'First pack #', 'text', 'First pack #', 1], ['lastPack', 'Last pack #', 'text', 'Last pack #', 1],
      ['lot', 'Lot number', 'text', 'Lot number', 1], ['allergen', 'Allergen labels', 'yn', 'Allergen labels', 1],
      ['grinderCleared', 'Grinder cleared', 'yn', 'Grinder cleared', 1], ['woundTrim', 'Wound trim confirmed', 'yn', 'Wound trim confirmed', 1],
      ['h', 'Release'],
      ['releasedAt', 'Released', 'time', 'Released', 1], ['releasedTo', 'Released to', 'text', 'Released to'],
      ['releasedBy', 'Released by', 'text', 'Released by'], ['poundsOut', 'Pounds out', 'num', 'Pounds out', 1],
    ];
    // "11/5/2026 9:00" <-> "2026-11-05T09:00", which is what a date-and-time input holds.
    const stampToLocal = t => { const m = String(t || '').trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4}) (\d{1,2}):(\d{2})/); return m ? m[3] + '-' + pad(m[1]) + '-' + pad(m[2]) + 'T' + pad(m[4]) + ':' + m[5] : ''; };
    const localToStamp = t => { const m = String(t || '').match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/); return m ? Number(m[2]) + '/' + Number(m[3]) + '/' + m[1] + ' ' + Number(m[4]) + ':' + m[5] : String(t || '').trim(); };
    const fullForm = () => {
      const fs = '<span class="hint">food-safety record</span>';
      const one = r => {
        if (r[0] === 'h') return '</div><h3 style="margin:14px 0 4px">' + esc(r[1]) + '</h3><div class="grid2">';
        if (r[0] === 'type' && !isMgr()) return '';   // v175
        const k = r[0], id = 'x_' + k, kind = r[2], raw = String(d[r[3]] == null ? '' : d[r[3]]).trim();
        const lab = '<label for="' + id + '">' + esc(r[1]) + (r[4] ? ' ' + fs : '') + '</label>';
        const was = w => ' data-full="' + k + '" data-was="' + esc(w) + '"';
        if (Array.isArray(kind) || kind === 'yn') {
          const list = kind === 'yn' ? ['Yes', 'No'] : kind, cur = list.indexOf(raw) >= 0 ? raw : '';
          return '<div>' + lab + '<select id="' + id + '"' + was(cur) + '>' + opts(list, cur) + '</select>' +
            (raw && !cur ? '<p class="status">Now: ' + esc(raw) + '. Left alone unless you choose.</p>' : '') +
            (k === 'type' ? '<p class="status" id="x_type_hint"></p>' : '') + '</div>';
        }
        if (kind === 'staff') {
          const list = (st.home.staff || []).slice();
          if (raw && !list.some(x => x.number === raw)) list.unshift({ number: raw, name: d[r[3] === 'Skinner' ? 'Skinner name' : 'Butcher'] || raw });
          return '<div>' + lab + '<select id="' + id + '"' + was(raw) + '><option value=""></option>' +
            list.map(x => '<option value="' + esc(x.number) + '"' + (x.number === raw ? ' selected' : '') + '>' + esc(x.name + ' (' + x.number + ')') + '</option>').join('') + '</select></div>';
        }
        if (kind === 'time') {
          const loc = stampToLocal(raw);
          // A time the app cannot read as one is shown as it stands, to be typed over as 11/25/2026 14:05.
          return '<div>' + lab + (loc || !raw ? '<input id="' + id + '" type="datetime-local" data-time="1"' + was(loc) + ' value="' + esc(loc) + '">'
            : '<input id="' + id + '" type="text"' + was(raw) + ' value="' + esc(raw) + '">') + '</div>';
        }
        if (kind === 'lug') return '<div>' + lab + '<input id="' + id + '" type="number" inputmode="numeric" min="1" max="' + esc(nz(s.lugs, 24)) + '" step="1"' + was(raw) + ' value="' + esc(raw) + '"></div>';
        if (kind === 'num' || kind === 'int') return '<div>' + lab + '<input id="' + id + '" type="number" inputmode="' + (kind === 'int' ? 'numeric' : 'decimal') + '" min="0" step="' + (kind === 'int' ? '1' : '0.1') + '"' + was(raw) + ' value="' + esc(raw) + '"></div>';
        return '<div>' + lab + '<input id="' + id + '" type="text" autocomplete="off" autocorrect="off" spellcheck="false"' + was(raw) + ' value="' + esc(raw) + '"></div>';
      };
      return '<div id="e_full" style="margin-top:14px;border-top:2px solid #0002;padding-top:8px">' +
        '<p class="note warn"><b>Full correction.</b> Only the people on the Settings row “Full record correction” see this part. ' +
        'Change only what is wrong: a field left as it is stays as it is. The band cannot be changed. ' +
        'Times, weights, packages, pounds, the lot number and the grinder, allergen, antimicrobial and wound-trim boxes are food-safety records: ' +
        'the value there now is kept, and the deer’s card will say who corrected it and when.</p>' +
        '<div class="grid2">' + FULL_FIELDS.map(one).join('') + '</div></div>';
    };
    const skinBy = String(d['Skinning by'] || '').split(' ')[0];
    const skinDef = (st.home.staff || []).some(x => x.number === skinBy) ? skinBy : st.staff.number;
    const skinWho = label => isMgr()
      ? '<label for="sk">' + label + '</label><select id="sk">' + (st.home.staff || []).map(x => '<option value="' + esc(x.number) + '"' + (x.number === skinDef ? ' selected' : '') + '>' + esc(x.name + ' (' + x.number + ')') + '</option>').join('') + '</select>'
      : '<p class="status">' + label + ': <b>' + esc(st.staff.name + ' (' + st.staff.number + ')') + '</b></p>';
    /* v165 (backend 144): several lugs to a deer, one deer to a lug. Every lug is a button; one
       holding another deer is crossed out and says whose it is. The box beside them takes "7" or
       "7, 12" for anyone who would rather type. */
    const lugPick = (id, label) => {
      const max = Number(s.lugs) || 24, mine = lugsOfD(d);
      let chips = '';
      for (let k = 1; k <= max; k++) {
        const h = lugHolderD(k, d.Band), on = mine.indexOf(k) >= 0;
        chips += '<button type="button" class="lugchip' + (on ? ' on' : '') + (h ? ' used' : '') + '" data-lugpick="' + id + '" data-lug="' + k + '"' +
          (h ? ' data-lugby="' + esc(lugBusyText(k, h)) + '" aria-disabled="true"' : '') + '>' + ('0' + k).slice(-2) + '</button>';
      }
      return '<label for="' + id + '">' + label + ' <span class="hint">tap each lug the meat is in; crossed out is another deer\u2019s</span></label>' +
        '<div class="lugchips" data-lugfor="' + id + '">' + chips + '</div>' +
        '<input id="' + id + '" type="text" inputmode="text" autocomplete="off" value="' + esc(lugTxt(mine)) + '" placeholder="e.g. 7 or 7, 12 (1 to ' + max + ')">';
    };
    /* v174: the lug's tag is written when the lug is chosen. "Write <band> / <confirmation #> on
       lug <n>'s tag now", and "Tag written" has to be ticked before anything saves. A change of
       lug unticks it. */
    const confNo = String(d['MassWildlife confirmation'] || d['Tribal tag'] || '').trim() || 'no confirmation number';
    const tagText = L => 'Write <b>' + esc(band(d.Band)) + ' / ' + esc(confNo) + '</b> on ' +
      (L.length > 1 ? 'the tags of lugs ' + esc(lugTxt(L).replace(/, ([^,]*)$/, ' and $1')) : 'lug ' + esc(lugTxt(L)) + '’s tag') + ' now';
    const tagAsk = (lugId, tickId) => '<div class="note warn" data-tagline="' + lugId + '" style="font-size:17px" hidden></div>' +
      '<label class="choice" data-tagrow="' + lugId + '" hidden><input id="' + tickId + '" type="checkbox"> <span><b>Tag written</b></span></label>';
    const crewNow = v => String(v || '').toUpperCase().split(/[,;\s]+/).filter(Boolean);
    const lugsAsked = (id, err, allowNone) => {
      const max = Number(s.lugs) || 24, raw = v(id).trim(), out = [];
      for (const t of raw.split(/[^0-9]+/).filter(Boolean)) {
        const k = parseInt(t, 10);
        if (!(k >= 1 && k <= max)) { err('There is no lug ' + t + '. The lugs are numbered 1 to ' + max + '.'); return null; }
        if (out.indexOf(k) < 0) out.push(k);
      }
      if (!out.length && !allowNone) { err('Which lug is this deer\u2019s meat going into? Read the number off the side of it.'); return null; }
      // v174: a lug that is another deer's is a stop, not a line of small print to work around.
      for (const k of out) { const h = lugHolderD(k, d.Band); if (h) { err(lugBusyText(k, h)); stopLocal('lug', d.Band, ('0' + k).slice(-2), lugBusyText(k, h)); return null; } }
      return out.sort((a, b) => a - b);
    };
    // v167 (Joe, 30 November): optional at skinning. One that is given is checked as everywhere else.
    const skinLug = () => lugPick('klug', 'Lugs (optional at skinning)');
    const skinLugAsked = err => lugsAsked('klug', err, true);
    const lugSend = L => (L && L.length ? { lug: L[0], lugs: L } : {});   // none given: the deer's lugs are left as they are
    const forms = {
      /* Only what was said at the door. The band is absent on purpose: it is printed on the
         carcass and every lot number is built from it, so a wrong band is a void and a fresh
         check-in. The weights, times, packages and tickboxes are absent too — those are
         measurements made by doing the work, not answers that can be mistyped. */
      edit: () => '<p class="status">Corrects what was taken down at check-in. Every change is kept with what it was before, your name and the reason. The band cannot be changed here — a wrong band is a void and a new check-in.</p>' +
        '<div class="grid2"><div><label for="e_firstName">First name</label><input id="e_firstName" type="text" value="' + esc(d['Hunter first name'] || splitName(d['Hunter name']).first) + '" autocapitalize="words" autocorrect="off" spellcheck="false"></div>' +
        '<div><label for="e_lastName">Last name</label><input id="e_lastName" type="text" value="' + esc(d['Hunter last name'] || splitName(d['Hunter name']).last) + '" autocapitalize="words" autocorrect="off" spellcheck="false"></div></div>' +
        '<div class="grid2"><div><label for="e_customerId">MassWildlife customer ID</label><input id="e_customerId" type="text" inputmode="numeric" value="' + esc(d['Customer ID'] || '') + '"></div>' +
        '<div><label for="e_phone">Phone</label><input id="e_phone" type="tel" inputmode="numeric" autocomplete="off" value="' + esc(d['Hunter phone'] || '') + '"></div></div>' +
        (isTribalDeer(d)
          ? '<label for="e_tribalTag">Tribal band number</label><input id="e_tribalTag" type="text" value="' + esc(d['Tribal tag'] || '') + '" autocapitalize="characters" autocorrect="off" autocomplete="off" spellcheck="false">' +
            '<label for="e_townOfHarvest">Town of harvest</label><select id="e_townOfHarvest">' + townOptions(d['Town of harvest'] || '') + '</select>' +
            /* Martin, 10 November. Worth spelling out on the form, because the field looks
               optional and on a donated tribal deer it is the row's surname. */
            '<p class="status">Taken under tribal authority: no MassWildlife customer ID and no seal number. On his sheet it goes across as TRIBAL, the town of harvest in place of the surname, and the band number as the confirmation.' +
            (!String(d['Town of harvest'] || '').trim() && d['Type'] === 'Donated'
              ? ' <b>The town is still missing, so this one cannot go to Martin yet.</b>' : '') + '</p>'
          : '<label for="e_confirmation">MassWildlife confirmation</label><input id="e_confirmation" type="text" autocapitalize="characters" value="' + esc(d['MassWildlife confirmation'] || '') + '" autocorrect="off" autocomplete="off" spellcheck="false">' +
            /* A deer is sometimes only discovered to be tribal after it is on the rail — the hunter
               is not always the person who dropped it off — and a tag typed into the confirmation
               box because there was nowhere else for it has to be movable. Ticking this clears both
               state fields, and the Edits tab records what was in them. */
            (isMgr() && !d['Sent to Martin']
              ? '<label class="choice"><input id="e_tribal" type="checkbox"> This is a tribal deer <span class="hint">No MassWildlife customer ID or seal number. Checking this clears both and asks for the tribal band number instead — what was in them is kept on the Edits tab.</span></label>' +
                '<div id="e_tribalnew" hidden><label for="e_tribalTag2">Tribal band number</label><input id="e_tribalTag2" type="text" autocapitalize="characters" autocorrect="off" autocomplete="off" spellcheck="false">' +
                  '<label for="e_townOfHarvest2">Town of harvest</label><select id="e_townOfHarvest2">' + townOptions('') + '</select>' +
                  '<p class="status">Martin reads the town as the last name on a tribal row, so it goes across in place of the hunter’s surname.</p></div>'
              : '')) +
        (d['Sent to Martin'] ? '<p class="note warn">This deer is already on MassWildlife’s sheet. Changing the customer ID, the name or the confirmation number makes his copy wrong, so it gets flagged for correcting rather than pasted again.</p>' : '') +
        /* What the deer IS, not a typo in what was written down — a hunter changing his mind about
           what happens to it (Joe, 10 November: Bill Courtney moving a deer from cold storage to
           donation). Managers only, and never once it is on Martin's sheet, because changing it
           then means retracting a row from a state record. */
        (isMgr() && !canFullEdit()   /* v175: somebody with the full form changes the type there */
          ? (d['Sent to Martin']
              ? '<p class="status"><b>This deer is already on MassWildlife’s sheet.</b> Change its type only once Martin has changed it on his sheet.</p>' +
                '<label class="choice"><input id="e_martin" type="checkbox"> <span>Martin has already changed this deer on his sheet</span></label>' +
                '<label for="e_type">Type</label><select id="e_type" disabled>' + opts(['Donated', 'Private', 'Cold storage'], d.Type) + '</select>' +
                '<p class="status">Changing this moves the money with it: the TFMV payment, the hunter’s price, the cut sheet and any storage charge.</p>'
              : '<label for="e_type">Type</label><select id="e_type">' + opts(['Donated', 'Private', 'Cold storage'], d.Type) + '</select>' +
                '<p class="status">Changing this moves the money with it: the TFMV payment, the hunter’s price, the cut sheet and any storage charge. A storage charge is waived rather than deleted, so the record of it stays.</p>')
          : '') +
        '<label for="e_email">Email</label><input id="e_email" type="email" inputmode="email" autocapitalize="off" value="' + esc(d['Hunter email'] || '') + '">' +
        '<label for="e_address">Mailing address</label><input id="e_address" type="text" value="' + esc(d['Hunter mailing address'] || '') + '">' +
        '<div class="grid2"><div><label for="e_deer">Deer</label><select id="e_deer">' + opts(['Doe', 'Button buck', 'Sub-legal adult male', 'Antlered buck'], d['Deer']) + '</select></div>' +
        '<div><label for="e_points">Antler points</label><input id="e_points" type="number" inputmode="numeric" min="0" step="1" value="' + esc(d['Antler points'] || '') + '"></div></div>' +
        // A hunter changes his mind about the rack, and he is usually standing there when he does.
        /* v147: on a donated buck again. The v146 rule that a donated deer's head is not
           released was wrong and is undone (Joe, 25 November). */
        (/antlered/i.test(d['Deer'] || '') && d.Type !== 'Cold storage'
          ? '<label for="e_skull">Skull and antlers</label><select id="e_skull">' +
            opts(['Yes', 'No'], d['Skull kept']) + '</select>' +
            '<p class="status">Yes keeps the head for the hunter. Once it has gone out with the waste, changing this to Yes does not bring it back.</p>'
          : '') +
        (isMgr() && d.Type !== 'Cold storage' ? skfEditHtml(d) : '') +   // v176: a manager sets or clears Skin first
        /* v146 (MassWildlife, 24 November): the license year of the free replacement permit, on a
           donated deer. A manager's field; blank means 2027. */
        (isMgr() && d.Type === 'Donated'
          ? '<label for="e_permitYear">Free permit license year <span class="hint">shotgun season; blank means ' + esc(((S().shotgun || {}).years || ['2026', '2027'])[1]) + '</span></label>' +
            '<select id="e_permitYear" style="max-width:200px">' + opts((S().shotgun || {}).years || ['2026', '2027'], d['Permit year']) + '</select>'
          : '') +
        '<label for="e_takenWith">Taken with</label><select id="e_takenWith" style="max-width:260px">' + opts(['Archery', 'Shotgun slug', 'Muzzleloader', 'Not known'], d['Taken with']) + '</select>' +   // v176: no ammunition
        /* The weight at the door (Joe, 20 November, v125; needs backend 109). It is asked at
           check-in and often not known until the deer is on the scale later, and there was no way
           to add it afterward. Labeled as what it is, because the carcass weight from the hanging
           scale is a different number and is not corrected here. */
        '<div class="grid2"><div><label for="e_intakeWeight">Weight at intake (lb) <span class="hint">as it came in, hide and head on. Not the carcass weight. Blank if it was not weighed</span></label>' +
          '<input id="e_intakeWeight" type="number" inputmode="decimal" min="0" max="500" step="0.1" value="' + esc(d['Intake weight (lb)'] || '') + '"></div>' +
        '<div><label for="e_weighedAs">Weighed as</label><select id="e_weighedAs">' +
          ['Field dressed', 'Not dressed'].map(x => '<option' + ((d['Weighed as'] || 'Field dressed') === x ? ' selected' : '') + '>' + x + '</option>').join('') + '</select></div></div>' +
        '<label for="e_notes">Notes</label><input id="e_notes" type="text" value="' + esc(d['Notes'] || '') + '">' +
        (canFullEdit() ? fullForm() : '') +   /* v147 */
        '<label for="er">Why <span class="hint">goes on the record beside the change</span></label>' + chips('edit', 'er') + '<input id="er" type="text" placeholder="Or type what happened">',
      discard: () => '<div class="note warn" style="font-size:17px"><b>This deer is being thrown away.</b> Use this for a deer that was checked in and cannot be used. ' +
        'For a check-in that was a mistake or a duplicate, use Void instead.</div>' +
        '<p class="status">Its record stays, marked discarded with your name and the reason. It comes off this board and out of the cooler count. ' +
        'Joe is texted straight away.' + (d.Type === 'Donated' ? ' Because it is a donated deer, an email to MassWildlife and Tick Free MV is drafted for Joe to read and send. ' +
        'Nothing is sent to them by the app, and nothing changes on the Donations tab.' : '') + '</p>' +
        (d['First pack #'] ? '<p class="note bad">This deer has package numbers' + (d['Last pack #'] ? ': <b>' + esc(d['First pack #']) + ' to ' + esc(d['Last pack #']) + '</b>' : ' from <b>' + esc(d['First pack #']) + '</b>') +
          '. They go in the email, so MassWildlife knows which packages it was.</p>' : '') +
        '<label for="dr">Why is it being discarded? <span class="hint">goes on the record, in the text to Joe' + (d.Type === 'Donated' ? ' and in the email' : '') + '</span></label>' +
        chips('discard', 'dr') + '<input id="dr" type="text" maxlength="300" placeholder="Or type what is wrong with it">',
      void: () => '<p class="status">The row stays on the record and is marked voided, with your name and the reason on it. It stops counting in the cooler, on this board, in the totals and on the Donations tab. Nothing is deleted.</p>' +
        (d['First pack #'] && d['Last pack #'] ? '<p class="note bad">This deer was packaged: <b>' + esc(d['First pack #']) + ' to ' + esc(d['Last pack #']) + '</b>. Voiding it frees those package numbers, and nothing renumbers the deer that came after. Fix the numbering by hand before the next drop-off.</p>' : '') +
        '<label for="vr">Why</label>' + chips('void', 'vr') + '<input id="vr" type="text" placeholder="Or type it: duplicate of 1017202601">',
      /* There used to be a warning here that a skin-on carcass should not go into MHU-2. That was
         wrong: unskinned carcasses go into MHU-2 by design, and MHU-2 is filled before MHU-1
         (Joe, 7 November). A warning nobody should heed teaches people to dismiss the ones that
         matter, so it is gone rather than softened. */
      // v165: the Lugs button on the card. Also how a deer handed to another processor gets its lugs right.
      lugs: () => '<p class="status">Which lugs is ' + esc(d['Hunter name'] || band(d.Band)) + '\u2019s meat in? Leave none chosen to take every lug off this deer.</p>' + lugPick('llug', 'Lugs') + tagAsk('llug', 'ltag'),
      /* v174 (backend 151): every lug weighed full at the end of breakdown. The app takes the
         empty lug off and shows the net and the yield before anything is saved. */
      weigh: () => { const L = lugsOfD(d), w = lugWeightsD(d);
        return (weighOwedD(d) ? '<b style="font-size:18px">Done breaking down: meat is in lugs</b>' : '') + '<p class="status">Weigh every lug of ' + esc(d['Hunter name'] || band(d.Band)) + '’s meat at the end of breakdown, <b>with the meat in it</b>. Enter the full weight: the app takes off the ' + esc(emptyLug()) + ' lb an empty lug weighs.</p>' +
          (L.length ? L.map(k => '<label for="wl' + k + '">Lug ' + ('0' + k).slice(-2) + ': full weight (lb)</label><input id="wl' + k + '" data-wlug="' + k + '" type="number" inputmode="decimal" min="0" step="0.1" value="' + esc(w[k] > 0 ? w[k] : '') + '">').join('')
            : '<div class="note bad">This deer has no lugs on its record. Tap <b>Lugs</b> on its card first, then weigh them.</div>') +
          '<div class="calc" id="wcalc"></div>'; },
      crewb: () => '<p class="status">Who is breaking ' + esc(d['Hunter name'] || band(d.Band)) + ' down? Tick or untick, and say why. The $' + esc(nz(s.breakdownRate, 75)) + ' breakdown rate is split across the crew as it is saved.</p>' +
        crewPick('ecrew', 'Breakdown crew', d['Breakdown crew'] || d['Processor number'], { free: true, stage: 'breakdown' }) +
        '<label for="ecwhy">Why is the crew changing? <span class="hint">D left at 8pm, Cameron joined</span></label><input id="ecwhy" type="text" maxlength="200" autocomplete="off">',
      crewp: () => '<p class="status">Who is grinding and packaging ' + esc(d['Hunter name'] || band(d.Band)) + '? Tick or untick, and say why. The $' + esc(nz(s.packRate, 50)) + ' grind and package rate is split across the crew as it is saved.</p>' +
        crewPick('ecrew', 'Packaging crew', d['Packaging crew'], { free: true, stage: 'packaging' }) +
        '<label for="ecwhy">Why is the crew changing? <span class="hint">D left at 8pm, Cameron joined</span></label><input id="ecwhy" type="text" maxlength="200" autocomplete="off">',
      move: () => '<p class="status">Where is ' + esc(d['Hunter name'] || band(d.Band)) + ' now? ' + (placeOf(d) ? 'Records who moved it and when.' : 'Nobody has recorded where it hangs. Records who said so and when.') + '</p>' +
        PLACES.filter(p => p !== placeOf(d)).map(p => '<label class="choice"><input type="radio" name="mv" value="' + p + '"> <span><b>' + p + '</b></span></label>').join(''),
      skin: () => (skinFirstD(d) ? '<div class="note bad" data-skinfirstnote style="font-size:17px"><b>SKIN FIRST' + (d['Skin first reason'] ? ': ' + esc(d['Skin first reason']) : '') + '.</b> This deer cannot wait skin-on in the cooler. Skin and hang it next.</div>' : '') +
        (d['Skull kept'] === 'Yes'
          ? '<div class="note warn" style="font-size:17px"><b>This hunter wants the skull and antlers.</b> ' +
            'Check the antler band reads SAVE FOR HUNTER, ' + esc(band(d.Band)) + ', and put the head in the <b>original deer cooler</b>. ' +
            (S().skullAuto === false ? 'He is texted to collect it after a skull trailer check.' : 'Saving this texts the hunter that it is ready for pickup there.') + '</div>'
          : antlerBandFor(d) ? '<div class="note ok">The hunter gave up the head. Its antler band reads <b>OK TO DISCARD</b>; it goes out with the waste.</div>' : '') +
        '<p class="status">Records that this deer is being skinned, and which lug is its lug from here on. ' +
        'When it is skinned, tap <b>Finished skinning</b> on this card.</p>' +
        skinWho('Skinning it') + skinLug(),
      /* v129 (Joe, 21 November): the two checks moved here from "Skin it", because they are things
         that have been done, and at the start of skinning neither has. The lug shows again, filled
         in, for the deer that ended up in a different one. */
      skindone: () => '<p class="status">Skinning started' + (d['Skinning started'] ? ' ' + esc(when(d['Skinning started'])) : '') +
        (d['Skinning by'] ? ' by ' + esc(String(d['Skinning by']).replace(/^\S+\s+/, '')) : '') +
        '. The $' + esc(nz(s.skinRate, 25)) + ' skinning premium goes to whoever is named here, whether or not they process it.</p>' +
        skinWho('Skinned by') +
        '<label class="choice"><input id="k1" type="checkbox"> Skinned and head removed inside MHU #1</label>' +
        '<label class="choice"><input id="k2" type="checkbox"> Antimicrobial spray applied</label>' +
        /* The carcass is weighed straight after skinning, so the weight is taken here and is
           required (Joe, 21 November). Start processing shows it again, filled in. */
        '<label for="kw">Carcass weight (lb) <span class="hint">On the hanging scale: field dressed, skin and head off</span></label>' +
        '<input id="kw" type="number" inputmode="decimal" min="0" step="0.1">' +
        // v180: no number is forced here either. Left blank, Start processing asks again (for the weight, or for why not).
        '<button type="button" class="btn ghost" id="kwna" style="margin-top:6px">Couldn’t weigh it</button>' +
        '<div id="kwnabox" class="note warn" hidden style="margin-top:8px"><b>No weight for now.</b> It is left blank: don’t guess one. Start processing asks again, for the weight or for why it couldn’t be weighed. ' +
        '<button type="button" class="btn ghost" id="kwback" style="margin-top:8px">I have a weight after all</button></div>' +
        skinLug(),
      /* Money on a private deer, taken wherever the deer happens to be. The same two ways as every
         other charge in the app: hand it to Square on this device, or write down how they paid.
         Part payment is allowed because a hunter putting half down at the door is better than a
         hunter putting nothing down, and the deer simply stays unstarted until the rest arrives. */
      pay: () => {
        const o = owe || { price: 0, paid: 0, owing: 0 };
        return '<div class="note ' + (o.owing > 0 ? 'bad' : 'ok') + '" style="font-size:17px">' +
          '<b>$' + o.owing + ' owing</b> of $' + o.price + ' for custom processing' +
          (d['Pork fat added'] === 'Yes' ? ' (includes the pork fat add-on)' : '') +
          (o.paid ? ' · $' + o.paid + ' already paid' : '') + '</div>' +
          '<p class="status">' + esc(d['Hunter name'] || 'The hunter') + ' · ' + esc(band(d.Band)) + '</p>' +
          (squareReady()
            ? '<button class="btn" id="psq">Take $' + o.owing + ' on Square</button>' +
              '<div class="status">Hands the amount to Square on this device and brings the receipt back. Or record it by hand:</div>'
            : '') +
          '<label for="pm2">How are they paying?</label><select id="pm2"><option value="">Choose…</option>' +
          (s.payMethods || ['Cash', 'Card (Square)', 'Check']).map(m => '<option>' + esc(m) + '</option>').join('') + '</select>' +
          '<label for="pa2">Amount taken ($) <span class="hint">leave as is unless they are paying part of it</span></label>' +
          '<input id="pa2" type="number" inputmode="decimal" min="0" step="0.01" value="' + esc(o.owing) + '">' +
          '<p class="status">Cash goes in an envelope for the safe at close-out. Never in a pocket or the truck.</p>' +
          /* v134 (Joe, 22 November): "no charge" for private processing, with a box for why. A
             manager's call, like starting a deer unpaid. */
          (isMgr()
            ? '<label class="choice"><input id="pnc" type="checkbox"> <span><b>No charge for this deer</b>' +
              (o.paid ? ': take off the $' + o.owing + ' still owing' : '') + '</span></label>' +
              '<div id="pncbox" hidden><label for="pncw">Why is there no charge? <span class="hint">goes on the deer’s record and to the other managers</span></label>' +
              '<textarea id="pncw" rows="2" maxlength="200" placeholder="Landowner’s deer, agreed with Joe"></textarea></div>'
            : '<p class="status">If this deer is not being charged, a manager marks it no charge here.</p>');
      },
      // v139: the carcass weight, added or put right after skinning.
      cw: () => '<p class="status">' + (num(d['Carcass weight (lb)']) > 0
          ? 'The record has <b>' + esc(d['Carcass weight (lb)']) + ' lb</b>. Saving a different weight keeps that figure in the deer’s notes.'
          : 'No carcass weight was recorded for ' + esc(band(d.Band)) + (notWeighedD(d) ? ': it was started as not weighed (' + esc(d['Not weighed reason'] || 'no reason given') + '). Enter one only if it really was weighed' : d['Carcass weight (lb)'] === 'N/A' ? ': it was started as not weighed' : '') + '.') +
        (d['Pounds packaged'] ? ' The venison yield is worked out again from it.' : '') + '</p>' +
        '<label for="cwv">Carcass weight (lb) <span class="hint">On the hanging scale: field dressed, skin and head off</span></label>' +
        '<input id="cwv" type="number" inputmode="decimal" min="0" step="0.1" value="' +
        esc(num(d['Carcass weight (lb)']) > 0 ? d['Carcass weight (lb)'] : '') + '">',
      recharge: () => '<div class="note warn" style="font-size:17px"><b>Put the charge back on ' + esc(band(d.Band)) + '?</b> ' +
        'It was marked no charge: ' + esc((owe || {}).free || '') + '. The posted price goes back on' +
        (d['Pork fat added'] === 'Yes' ? ', with the pork fat add-on' : '') +
        ', less anything already paid, and it is owing again.</div>',
      start: () => (owe && !owe.settled
        ? '<div class="note bad" style="font-size:17px"><b>$' + owe.owing + ' is still owing on this deer.</b> ' +
          'Custom processing is paid before it is cut. Take the payment first — the button is on the card above.' +
          (isMgr()
            ? '<label for="fup">Or start it anyway, and say why <span class="hint">goes on the record and to the other managers</span></label>' +
              '<input id="fup" type="text" placeholder="Card machine down, paying Thursday">'
            : '<br>If it has to go on now, a manager can start it with a reason.') + '</div>'
        : '') +
        (d['Skull kept'] === 'Yes' && !d['Skinner']
          ? '<div class="note warn" style="font-size:17px"><b>This hunter wants the skull and antlers.</b> ' +
            'The head comes off here. Check the antler band reads SAVE FOR HUNTER, ' + esc(band(d.Band)) + ', and put it in the <b>original deer cooler</b>, do not bin it. ' +
            'Ticking it as skinned texts the hunter that it is ready for pickup there.</div>' : '') +
        '<div class="note warn" style="font-size:17px">Tag confirmation number: <b>' + esc(d['MassWildlife confirmation'] || 'none recorded') + '</b></div>' +
        '<label class="choice"><input id="f0" type="checkbox"> The confirmation number on the deer\'s tag matches</label>' +
        (d['Skinner name'] ? '<div class="note ok">Skinned by <b>' + esc(d['Skinner name']) + '</b>' + (d['Skinned at'] ? ' · ' + esc(d['Skinned at']) : '') + '. The skinning premium is theirs.</div><input id="f8" type="checkbox" checked hidden>'
          /* Who skinned it is its own question (Joe, 20 November, v124). Ticking this box used to
             make whoever was starting the deer its skinner, with no way to say otherwise, so a
             deer one person skinned and another started paid the premium to the wrong one unless
             "Skin it" had been tapped first. The processor is still the default: most of the
             time it is the same person. */
          : '<label class="choice"><input id="f8" type="checkbox"> Skinned and head removed inside MHU #1</label>' +
            '<label for="fsk">Who skinned it? <span class="hint">The $' + esc(nz(s.skinRate, 25)) + ' skinning premium goes to them, whoever processes it</span></label>' +
            '<select id="fsk">' + ((st.home.staff || []).some(x => x.number === st.staff.number) ? (st.home.staff || []) : [st.staff].concat(st.home.staff || []))
              .map(x => '<option value="' + esc(x.number) + '"' + (x.number === st.staff.number ? ' selected' : '') + '>' + esc(x.name + ' (' + x.number + ')') + '</option>').join('') + '</select>') +
        (d['Antimicrobial spray'] === 'Yes' ? '<input id="f9" type="checkbox" checked hidden>'
          : '<label class="choice"><input id="f9" type="checkbox"> Antimicrobial spray applied in MHU #1</label>') +
        // v171: the Processor number is whoever tapped Start, manager or not. Who worked on it is the crew, below.
        '<p class="status">Processor: ' + esc(st.staff.name + ' (' + st.staff.number + ')') + ', who tapped Start.</p>' +
        '<label>Carcass weight (lb) <span class="hint">On the hanging scale: field dressed, skin and head off</span></label><input id="f1" type="number" inputmode="decimal" min="0" step="0.1" value="' +
          // v129: weighed at Finished skinning, so it is usually here already.
          esc(num(d['Carcass weight (lb)']) > 0 ? d['Carcass weight (lb)'] : '') + '">' +
        /* v180 (Joe, 7 December 2026): "stop forcing guesses". A carcass that could not be weighed
           is said so, with why, and the weight is left blank. (v174 had taken "Not weighed" away,
           and a number was typed in its place.) Only where the record has no weight yet: one taken
           at Finished skinning stands. */
        (num(d['Carcass weight (lb)']) > 0 ? '' :
          '<button type="button" class="btn ghost" id="f1nw" style="margin-top:6px">Couldn’t weigh it</button>' +
          '<div id="nwbox" class="note warn" hidden style="margin-top:8px"><b>Why couldn’t it be weighed?</b> <span class="hint">The weight is left blank. Don’t guess one.</span>' +
          nwReasons().map(r => '<label class="choice"><input type="radio" name="nwr" value="' + esc(r) + '"> ' + esc(r) + '</label>').join('') +
          '<label class="choice"><input type="radio" name="nwr" value="Other"> Other</label>' +
          '<input id="nwother" type="text" maxlength="120" autocomplete="off" placeholder="What happened" hidden>' +
          '<button type="button" class="btn ghost" id="nwback" style="margin-top:8px">I have a weight after all</button></div>') +
        /* The lug, asked when the deer goes ON the table and not only when it comes off (Joe,
           19 November, v122). Until now the number was written down at Finished, so for the whole
           time the meat was actually sitting in a lug the record did not say whose it was, which
           is exactly when somebody walks up to one and asks. Finished still shows the field,
           filled in from here, for the deer whose trim ended up somewhere else. Required in the
           app and not by the server, for the same reason as at Finished. */
        lugPick('slug', 'Lugs') +   // v165: several, one deer to a lug
        tagAsk('slug', 'stag') +    // v174
        crewPick('screw', 'Breakdown crew <span class="hint">everyone breaking this deer down; they share the $' + esc(nz(s.breakdownRate, 75)) + ' breakdown rate evenly</span>', d['Breakdown crew'], { stage: 'breakdown' }),
      // Donated deer get their numbers before grinding, so by the time this form opens the first
      // number is known and the last one is on the bench in front of them.
      finish: () => '<p class="status">Started ' + esc(d['Processing started'] || '') + corrTag(d, 'Processing started') + (notWeighedD(d) ? ' · carcass <b>not weighed</b>' : ' · carcass ' + esc(d['Carcass weight (lb)'] || '?') + ' lb' + corrTag(d, 'Carcass weight (lb)')) + '</p>' +
        // v171: who ground and packaged it. Filled in from Start packaging where that was tapped.
        crewPick('fcrew', 'Packaging crew <span class="hint">everyone grinding and packaging this deer; they share the $' + esc(nz(s.packRate, 50)) + ' grind and package rate evenly</span>', d['Packaging crew'], { stage: 'packaging' }) +
        // A processor at the end of a donated deer knows the number on the last label they wrote.
        // Counting the packages back is a second, avoidable chance to get it wrong, so ask for the
        // thing they are holding and work the count out from it. Private deer have no package
        // numbers, so they are still counted.
        /* A donated deer with no package number yet used to fall back to the bag-count field,
           silently, which is the field this design exists to avoid. Graham found it on 6 November
           and learned to tap around the screen until the right prompt appeared. It is not a
           fallback now: the form says what is missing and gets the number from here. */
        (needsPack
          ? '<div class="note bad"><b>No package numbers on this deer yet.</b> Get them before you ' +
            'label anything, so the numbers run in order on the state\u2019s sheet.</div>' +
            /* Said before the button is tapped rather than after it fails. One donated deer holds
               the sequence at a time, and the one thing the processor needs to know is which. */
            (() => {
              const g = (st.home.packs || {}).grinder;
              return (g && g.band && band(g.band) !== band(d.Band))
                ? '<div class="note warn"><b>' + esc(band(g.band)) + ' is on the grinder</b> with packages from ' +
                  esc(g.first) + '. Numbers run in order, one donated deer at a time, so finish that one ' +
                  'first and this deer picks up where it left off.' +
                  '<button class="plain" id="fother" style="margin-top:6px">Open ' + esc(band(g.band)) + '</button></div>'
                : '';
            })() +
            '<button class="btn" id="fgp">Start packaging (get package numbers)</button>' +
            '<p class="status">Then come back here and enter the number on your last label.</p>'
          : '') +
        '<div class="grid2"' + (needsPack ? ' hidden' : '') + '><div>' + (byLast
          ? '<label>Last package number <span class="hint">the number on the last label you wrote</span></label><input id="f1" type="number" inputmode="numeric" min="0" step="1" placeholder="' + esc(d['First pack #']) + '\u2026">'
          : '<label>Ground packages (' + esc(s.pkgSize) + ' lb)</label><input id="f1" type="number" inputmode="numeric" min="0" step="1">') + '</div>' +
        (d.Type === 'Donated' ? '<input id="f2" type="hidden" value="0"><input id="f3" type="hidden" value="0"></div><p class="status">Donated deer: all grind, to the state standard, on the MassWildlife label.</p>'
          : '<div><label>Intact cut packages</label><input id="f2" type="number" inputmode="numeric" min="0" step="1" value="0"></div>' +
          '<div><label>Intact cuts total (lb)</label><input id="f3" type="number" inputmode="decimal" min="0" step="0.1" value="0"></div></div>') +
        /* Which numbered lug the trim went into. Asked at the bench, where the processor is
           standing next to it and can read the number off the side — not reconstructed afterwards
           from memory, which is how a deer's record came to say "in the third, untagged lug".
           Required here, in the app, rather than refused by the server: the server takes the
           finish either way, because bouncing the packages and the lot number back over a lug
           number is how a record gets stranded and then thrown away. */
        /* v174 (backend 151): where the lugs were weighed, the pork fat that went in is weighed
           too. It is the record, and the package count is checked against the two together. */
        (fatOn && netVenD(d) > 0 ? '<div id="fporkbox"><label for="fpork">Pork fat added (lb) <span class="hint">weighed. At ' + esc(fatPct) + '% this deer’s ' + esc(one(netVenD(d))) + ' lb of venison wants about ' + esc(one(netVenD(d) * fat / (1 - fat))) + ' lb</span></label>' +
          '<input id="fpork" type="number" inputmode="decimal" min="0" step="0.1"></div>' : '') +
        '<label for="flug">Lug number <span class="hint">the number on the lug this deer’s trim went into</span></label>' +
        '<input id="flug" type="number" inputmode="numeric" min="1" step="1" max="' + esc(s.lugs || 24) +
        '" value="' + esc(String(d['Lug'] || '').replace(/^0+/, '')) + '" placeholder="1 to ' + esc(s.lugs || 24) + '">' +
        '<div class="calc" id="calc"></div>' +
        (d.Type === 'Donated' && !d['First pack #'] ? '<div class="note bad">Tap <b>Start packaging (get package numbers)</b> before grinding, so the labels run in order.</div>' : '') +
        '<div class="note ' + (fatOn ? 'warn">Grind with <b>' + esc(fatPct) + '% pork fat</b>.' : 'ok">All-venison grind: <b>no pork fat</b>.') + '</div>' +
        (fatOn && d.Type !== 'Donated' ? '<label class="choice"><input id="f7" type="checkbox"> Out of pork fat: grind all venison and take the $' + esc(nz(s.porkAddOn, 20)) + ' off the hunter\'s price</label>' : '') +
        // The one hazard in this process that reaches a food pantry as an undeclared allergen. It is
        // asked here, at the bench, by the person who applied the stickers — not assumed afterwards.
        // CCP 4. The wording follows how the deer was taken, because a broadhead and a lead slug
        // are not the same hazard and asking the same question about both teaches people to tick
        // without reading.
        '<label class="choice"><input id="fw" type="checkbox"> ' +
        (/archery/i.test(d['Taken with'] || '')
          ? 'Wound channel trimmed out, and no broadhead fragments in the meat'
          : 'No meat within 6 inches of the wound channel went into the grind') + '</label>' +   // v176: the ammunition is no longer asked
        '<label class="choice"><input id="f5" type="checkbox"> Allergen sticker on every package' +
        (fatOn ? ', and \u201cContains pork\u201d where pork fat was added' : '') + '</label>' +
        (d.Type === 'Private' ? '<label class="choice"><input id="f6" type="checkbox"> Grinder cleared before the next hunter\'s deer, so no meat is mixed</label>' : '') +
        '<p class="status">Same food-safety steps for every deer. Full clean-down of the grinder and equipment at least once a day, signed off on the next morning\'s pre-op record.</p>',
      release: () => (d['Skull kept'] === 'Yes'
          ? '<div class="note warn" style="font-size:17px"><b>The skull and antlers go with him.</b> ' +
            'It is tagged ' + esc(band(d.Band)) + '. Do not let him leave without it.</div>' +
            (!d['Skull picked up'] && !d['Skull discarded'] ? '<label class="choice"><input id="skullwent" type="checkbox"> <span><b>The skull went with him</b></span></label>' : '') : '') +   // v176
        '<label>Released to</label><select id="f1"><option value="">Choose…</option><option' + (isCold ? ' selected' : '') + '>Hunter pickup</option>' +
        (s.pantries || []).map(p => '<option>' + esc(p) + '</option>').join('') + '<option value="other">Other…</option></select>' +
        '<input id="f3" type="text" placeholder="Who?" hidden style="margin-top:8px">' +
        /* Nothing was packaged, so there is nothing to weigh out: a cold-storage hunter is handed
           back the whole carcass he brought in. Hidden rather than removed, so the release still
           posts a figure and the field cannot come back as undefined. */
        (isCold
          ? '<input id="f2" type="hidden" value="0">'
          : '<label>Pounds out</label><input id="f2" type="number" inputmode="decimal" min="0" value="' + esc(d['Pounds packaged'] || '') + '">') +
        /* Paid up front from 6 November, so by the time a private deer reaches this form the money
           is usually already in. Asking for it again is how a payment gets recorded twice. */
        (owe && owe.free ? '<div class="note ok"><b>No charge:</b> ' + esc(owe.free) + '. Nothing to collect.</div>'
          : owe && owe.settled ? '<div class="note ok">Paid in full: <b>$' + owe.paid + '</b>' +
          (d['Payment method'] ? ' · ' + esc(d['Payment method']) : '') + '. Nothing to collect.</div>' : '') +
        (d.Type === 'Private' && owe && !owe.settled ? '<div class="note warn">Hunter pickup: collect <b>$' + esc(owe.owing) + '</b>' + (owe.paid ? ' still owing of $' + esc(owe.price) : '') + (d['Pork fat added'] === 'Yes' ? ' (price includes the pork fat add-on)' : '') + '.</div>' +
          '<div class="grid2"><div><label for="pm">Paid by</label><select id="pm"><option value="">Choose…</option>' + (s.payMethods || ['Cash', 'Card (Square)', 'Check']).map(m => '<option>' + esc(m) + '</option>').join('') + '</select></div>' +
          '<div><label for="pa">Amount collected ($)</label><input id="pa" type="number" inputmode="decimal" min="0" step="0.01" value="' + esc(owe.owing) + '"></div></div>' +
          '<label for="pn">Receipt, check number or note <span class="hint">optional</span></label><input id="pn" type="text" maxlength="100">' +
          '<p class="status">Cash goes in an envelope for the safe at close-out. Never in a pocket or the truck.</p>' : ''),
    };
    box.innerHTML = forms[kind]() + '<div class="err" id="ferr"></div><button class="btn" id="fok" style="margin-top:12px">' +
      (kind === 'void' ? 'Void it' : kind === 'discard' ? 'Discard this deer' : kind === 'edit' ? 'Save the correction' : kind === 'pay' ? 'Record the payment' : kind === 'recharge' ? 'Put the charge back' : kind === 'cw' ? 'Save the weight' : 'Save') +
      '</button> <button class="btn ghost" id="fx">Cancel</button>';
    /* Cancel is bound FIRST, before anything that can throw. It used to be bound after the
       field wiring below, so a single missing element took the whole binding run down with it and
       left somebody holding a form with no way out. A way out is the one control that must never
       depend on the rest of the screen being right. */
    elOr('fx').onclick = () => { box.innerHTML = ''; };
    // v174: the save button names the crew it is about to save.
    { const cid = ({ start: 'screw', finish: 'fcrew', crewb: 'ecrew', crewp: 'ecrew' })[kind];
      if (cid) { const fb = document.getElementById('fok'); fb.dataset.crewfor = cid; fb.dataset.crewbase = 'Save'; } }
    wireCrew(box);   // v171
    /* v180: "Couldn't weigh it". At Start it opens the reasons and takes the weight box out of
       play; at Finished skinning it only leaves the weight blank, and Start asks again. */
    { const pair = (btnId, boxId, backId, inId) => {
        const nb = document.getElementById(btnId), bx = document.getElementById(boxId), w = document.getElementById(inId), bk = document.getElementById(backId);
        if (!nb || !bx || !w) return;
        const set = on => { bx.hidden = !on; nb.hidden = on; w.disabled = on; if (on) w.value = ''; const fe = document.getElementById('ferr'); if (fe) fe.textContent = ''; };
        nb.onclick = () => set(true);
        if (bk) bk.onclick = () => { set(false); w.focus(); };
      };
      pair('f1nw', 'nwbox', 'nwback', 'f1'); pair('kwna', 'kwnabox', 'kwback', 'kw');
      box.querySelectorAll('input[name="nwr"]').forEach(r => { r.onchange = () => { const o = document.getElementById('nwother'); if (!o) return; o.hidden = r.value !== 'Other'; if (!o.hidden) o.focus(); }; }); }
    // v174: the tag line follows the lugs in the box. On the Lugs form it is about the lugs being added.
    box.querySelectorAll('[data-tagline]').forEach(line => {
      const inp = document.getElementById(line.dataset.tagline), row = box.querySelector('[data-tagrow="' + line.dataset.tagline + '"]'), tick = row ? row.querySelector('input') : null;
      let was = null;
      const paint = () => {
        let L = String(inp.value || '').split(/[^0-9]+/).filter(Boolean).map(Number).filter(k => k >= 1);
        if (kind === 'lugs') L = L.filter(k => lugsOfD(d).indexOf(k) < 0);
        const sig = L.join(',');
        line.hidden = !L.length; if (row) row.hidden = !L.length;
        if (L.length) line.innerHTML = tagText(L);
        if (was !== null && sig !== was && tick) tick.checked = false;
        was = sig;
      };
      inp.addEventListener('input', paint); paint();
    });
    // v174: the weights as they are typed: each lug's net, the total, and what that is of the carcass.
    if (kind === 'weigh') {
      const wc = () => { const el = document.getElementById('wcalc'); if (!el) return;
        const e = emptyLug(), cw = num(d['Carcass weight (lb)']); let net = 0, any = false;
        const parts = lugsOfD(d).map(k => { const g = num(v('wl' + k)); if (!(g > 0)) return ''; any = true; const nt = Math.max(0, r1(g - e)); net += nt; return ('0' + k).slice(-2) + ': ' + one(nt) + ' lb net'; }).filter(String);
        net = r1(net);
        el.innerHTML = any ? parts.join(' · ') + '<br>Net venison: <b>' + one(net) + ' lb</b>' + (cw > 0 ? ' · <b>' + r1(net / cw * 100) + '%</b> of the ' + esc(d['Carcass weight (lb)']) + ' lb carcass' : ' · no carcass weight to compare it with') : ''; };
      box.querySelectorAll('[data-wlug]').forEach(i => i.addEventListener('input', wc)); wc();
    }
    const on = (id, ev, fn) => { const el = document.getElementById(id); if (el) el[ev] = fn; };
    on('e_martin', 'onchange', e => { const sel = document.getElementById('e_type'); if (sel) sel.disabled = !e.target.checked; });
    on('x_type', 'onchange', () => typeHint(d));   // v175
    if (kind === 'release') on('f1', 'onchange', e => {
      const f3 = document.getElementById('f3'); if (f3) f3.hidden = e.target.value !== 'other'; });
    /* Square leaves the app, so whatever is needed to finish has to be handed over before it goes.
       Only the band: the amount is read back off the deer when the queued action lands, so a
       payment and a price that moved while Square was open cannot disagree. */
    /* v134: ticking "No charge" swaps the payment questions for the reason, and the button says
       what it is about to do. */
    on('pnc', 'onchange', e => {
      const free = e.target.checked;
      document.getElementById('pncbox').hidden = !free;
      ['pm2', 'pa2', 'psq'].forEach(id => { const el = document.getElementById(id); if (el) el.disabled = free; });
      document.getElementById('fok').textContent = free ? 'Mark it no charge' : 'Record the payment';
      document.getElementById('ferr').textContent = '';
      if (free) document.getElementById('pncw').focus();
    });
    on('psq', 'onclick', () => {
      const ok = squareStart({ amount: (owe || {}).owing, band: band(d.Band), hunter: d['Hunter name'] || '',
        action: 'paydeer', label: 'Processing payment', fields: { band: band(d.Band) } });
      if (!ok) document.getElementById('ferr').textContent = 'Square is not set up on this device. Record it by hand instead.';
    });
    const calc = () => {
      const drop = !!(document.getElementById('f7') || {}).checked, fr = drop ? 0 : fat;
      const entered = Math.round(num(v('f1')));
      // With the last number entered, the count is the span including both ends.
      const pk = byLast ? (entered >= firstPack ? entered - firstPack + 1 : 0) : entered;
      const il = num(v('f3')), groundLb = pk * s.pkgSize;
      const ven = r1(groundLb * (1 - fr)), pork = r1(groundLb * fr), total = r1(groundLb + il), carcass = num(d['Carcass weight (lb)']);
      // v174: with no pork fat going in there is none to weigh; and the yield the limits are set on is said as it is typed.
      { const fp = document.getElementById('fpork'); if (fp) { fp.disabled = drop; const fb = document.getElementById('fporkbox'); if (fb) fb.hidden = drop; } }
      const ylim = s.yieldStop || [15, 55], yp = carcass && total > 0 ? r1(total / carcass * 100) : null;
      const el = document.getElementById('calc');
      if (el) el.innerHTML = (byLast ? '<b>' + pk + ' package' + (pk === 1 ? '' : 's') + '</b> · ' : '') +
        'Ground: <b>' + fmt(groundLb) + ' lb</b> (' + fmt(ven) + ' lb venison + ' + fmt(pork) + ' lb pork fat) · Intact: <b>' + fmt(il) + ' lb</b><br>' +
        'Total packaged: <b>' + fmt(total) + ' lb</b>' + (carcass ? ' · Venison yield: <b>' + Math.round((ven + il) / carcass * 100) + '%</b> of ' + fmt(carcass) + ' lb carcass' : '') +
        (d['First pack #'] && pk + num(v('f2')) > 0 ? '<br>Package numbers: <b>' + esc(d['First pack #']) + '–' + ('000' + (firstPack + pk + Math.round(num(v('f2'))) - 1)).slice(-4) + '</b>' : '') +
        (yp !== null && (yp < ylim[0] || yp > ylim[1]) ? '<br><b style="color:var(--bad)" id="calcyield">' + (yp > ylim[1] ? 'More meat than one deer gives' : 'Much less than one deer gives') + ': ' + fmt(total) + ' lb packaged is ' + yp + '% of the carcass. You will be asked to count again, or to say what you found.</b>' : '');
      return { pk, il, total };
    };
    if (kind === 'finish') {
      ['f1', 'f2', 'f3'].forEach(id => on(id, 'oninput', calc));
      on('f7', 'onchange', calc);
      // v174: a figure confirmed after "Are you sure?" is confirmed for that figure only.
      ['f1', 'f2', 'f3', 'fpork'].forEach(id => { const el = document.getElementById(id); if (el) el.addEventListener('input', () => { finSure = {}; }); });
      /* Draw the number from inside the form and re-open it, so the processor never has to go
         looking for the button on another screen. */
      on('fother', 'onclick', () => { const g = (st.home.packs || {}).grinder; if (g && g.band) showDeer(band(g.band)); });
      on('fgp', 'onclick', () => grind(d, box, () => {
        /* grind() writes the new number into the cached list, not into this closure's copy of the
           deer, so take it across before re-opening \u2014 otherwise the form rebuilds still
           believing there is no number and asks for it again. */
        const fresh = (st.home.deer || []).find(x => band(x.Band) === band(d.Band) && x.Status !== 'Released');
        if (fresh && fresh['First pack #']) d['First pack #'] = fresh['First pack #'];
        act('finish', d, box, after);
      }, crewRead('fcrew')));
      try { calc(); } catch (e) { /* a sum that will not add up must not strand the form */ }
    }
    /* v165: a lug chip adds its number to the box, or takes it out; one holding another deer says whose. */
    box.querySelectorAll('[data-lugpick]').forEach(c => c.onclick = () => {
      const inp = document.getElementById(c.dataset.lugpick), fe = document.getElementById('ferr');
      // v174: another deer's lug is a stop. (Max could not enter lug 1 and picked another: that is the deer that was lost.)
      if (c.dataset.lugby) { if (fe) fe.textContent = c.dataset.lugby; stopLocal('lug', d.Band, ('0' + c.dataset.lug).slice(-2), c.dataset.lugby); return; }
      const k = +c.dataset.lug, cur = String(inp.value || '').split(/[^0-9]+/).filter(Boolean).map(Number).filter(x => x >= 1);
      const next = cur.indexOf(k) >= 0 ? cur.filter(x => x !== k) : cur.concat(k);
      inp.value = lugTxt(Array.from(new Set(next)).sort((a, b) => a - b));
      c.classList.toggle('on', next.indexOf(k) >= 0);
      if (fe) fe.textContent = '';
      inp.dispatchEvent(new Event('input'));   // v174: the tag line follows
    });
    let skinTo = '';   // v173: where the skinned carcass was hung, from the prompt
    let roomSaid = '';   // v177: the place somebody has just confirmed there is room in
    let weighNote = {}, finNote = {};   // v180: the note that confirmed a yield outside the limits, and the figures it was for
    let weighSure = '', weighFirst = '', finSure = {};   // v174: what was confirmed after "Are you sure?", and the first weights where they were re-entered
    elOr('fok').onclick = () => {
      const err = m => { document.getElementById('ferr').textContent = m; };
      if (kind === 'edit') {
        const why = v('er').trim();
        if (!why) return err('Say why it is being corrected. The reason goes on the record.');
        const fields = ['firstName', 'lastName', 'customerId', 'phone', 'email', 'address', 'confirmation', 'deer', 'points', 'takenWith', 'skinFirst', 'skinFirstReason', 'notes'];
        const changes = {};
        fields.forEach(k => { if (document.getElementById('e_' + k)) changes[k] = v('e_' + k).trim(); });
        // v177: a number that was changed is 10 digits or blank. One left as it was is sent back as it was.
        if (changes.phone && changes.phone !== String(d['Hunter phone'] || '').trim() && !phoneOk(changes.phone)) return err(PHONE_BAD + '.');
        if (changes.skinFirst === '') changes.skinFirstReason = '';   // v176: no Skin first, no reason
        // Only on the form for a manager, and only while the deer is off Martin's sheet.
        if (document.getElementById('e_type') && !document.getElementById('e_type').disabled) changes.type = v('e_type').trim();
        if ((document.getElementById('e_martin') || {}).checked) changes.martinChanged = true;
        if (document.getElementById('e_tribalTag')) changes.tribalTag = v('e_tribalTag').trim();
        if (document.getElementById('e_townOfHarvest')) changes.townOfHarvest = v('e_townOfHarvest').trim();
        if (document.getElementById('e_tribal') && document.getElementById('e_tribal').checked) {
          const tag2 = v('e_tribalTag2').trim();
          if (!tag2) return err('Enter the tribal band number. It is the only number this deer has.');
          // Donated only: Martin's sheet is the only place the town is read, and a deer that is
          // not donated never reaches it. Asked for anyway when it is there to be answered.
          const town2 = v('e_townOfHarvest2').trim();
          if (!town2 && d['Type'] === 'Donated') return err('Which town was it taken in? Martin reads the town as the last name on a tribal row.');
          if (town2) changes.townOfHarvest = town2;
          changes.tribal = 'Yes'; changes.tribalTag = tag2;
          delete changes.confirmation; delete changes.customerId;   // the backend clears both, and logs what was there
        }
        // Only sent when the question was on the form at all, so a correction to a doe cannot
        // write a skull answer onto a deer that never had one.
        if (document.getElementById('e_skull')) changes.skull = v('e_skull').trim();
        if (document.getElementById('e_permitYear')) changes.permitYear = v('e_permitYear').trim();   // v146
        // v125: the door weight, and how it was weighed. Checked here so a slipped finger is caught
        // before the round trip; the server holds the same limits.
        if (document.getElementById('e_intakeWeight')) {
          const wRaw = v('e_intakeWeight').trim();
          if (wRaw !== '' && !(Number(wRaw) > 0 && Number(wRaw) <= 500)) return err('Check the weight at intake: a number up to 500 lb, or leave it blank if the deer was not weighed.');
          changes.intakeWeight = wRaw; changes.weighedAs = v('e_weighedAs');
        }
        if (!changes.firstName && !changes.lastName) return err('A deer needs a hunter’s name on it.');
        // v147: the full set. Only what was changed on the form goes; the backend checks who is asking.
        document.querySelectorAll('#e_full [data-full]').forEach(el => {
          const now = String(el.value || '').trim();
          if (now === el.dataset.was) return;
          changes[el.dataset.full] = el.dataset.time ? localToStamp(now) : now;
        });
        // v175 (backend 152): Type. Blocked once the TFMV check has gone; to donated with no number, it is said once and then it owes one.
        if (changes.type && changes.type !== d.Type) {
          if (!isMgr()) return err('A manager changes what a deer is.');
          if (d.Type === 'Donated' && changes.type === 'Cold storage' && String(d['TFMV check sent'] || '').trim())
            return err('The TFMV check for this deer has been sent (' + d['TFMV check sent'] + '), so it cannot become cold storage here. Speak to Joe.');
          const conf = String(changes.confirmation !== undefined ? changes.confirmation : (d['MassWildlife confirmation'] || '')).trim();
          if (changes.type === 'Donated' && !conf && !isTribalDeer(d) && box.dataset.owesok !== '1') { box.dataset.owesok = '1';
            return err('This deer has no MassWildlife confirmation number. Enter it above; or tap Save again and it will owe one: no skinning or processing until it has it.'); }
        }
        // Live, like a void: the duplicate check and the Martin flag both need the whole log, and
        // replaying a blind correction from a phone that was offline is how records get worse.
        // v177: a place corrected to one at or over its capacity asks first, and is never refused.
        if (changes.location && changes.location !== placeOf(d) && roomOver(changes.location, d.Band) && roomSaid !== changes.location) { const to = changes.location;
          roomAsk(to, d.Band, () => { roomSaid = to; const b2 = document.getElementById('fok'); if (b2) b2.click(); }); return; }
        if (changes.location && roomSaid === changes.location) changes.overOk = 'true';
        const btn = document.getElementById('fok');
        btn.disabled = true;
        call({ action: 'editdeer', band: d.Band, changes: changes, reason: why, clientId: 'edit-' + d.Band + '-' + Date.now() })
          .then(out => {
            box.innerHTML = '';
            if (!out.changed) { toast('Nothing changed.'); return; }
            toast(out.changed + (out.changed === 1 ? ' change saved' : ' changes saved') + ' on ' + d.Band);
            if (out.martin) toast('Flagged: MassWildlife’s copy of this row needs correcting.', true);
            if (changes.skull && changes.skull !== (d['Skull kept'] || '') && d['Type'] !== 'Cold storage')
              toast('Skull answer is now ' + changes.skull + '. Print a new antler band from the card and swap it on the rack.', true);
            if ((out.fields || []).some(x => x.field === 'Skin first')) toast('Skin first is now ' + (changes.skinFirst === 'Yes' ? 'on' : 'off') + '. Print a new band from the card and put it on the deer.', true);   // v176
            if (out.also && out.also.length) toast('Also changed: ' + out.also.join('; ') + '.', true);   // v175: what moved with the type, said last so it is the line that stays
            refresh(); if (after) after();
          })
          .catch(e => { btn.disabled = false; err(e.offline ? 'Needs signal to correct a record.' : e.message); });
        return;
      }
      if (kind === 'discard') {
        const why = v('dr').trim();
        if (!why) return err('Say why it is being discarded. The reason is the record.');
        // Not queued, like a void: it texts Joe and drafts an email, and those must happen once, now, with somebody watching.
        const btn = document.getElementById('fok');
        btn.disabled = true; btn.textContent = 'Discarding…';
        call({ action: 'discarddeer', band: d.Band, reason: why, clientId: uid() })
          .then(out => {
            st.home.deer = (st.home.deer || []).filter(x => band(x.Band) !== band(d.Band)); save();
            showDiscarded(d, why, out || {}, after);
            refresh(true);
          })
          .catch(e => { btn.disabled = false; btn.textContent = 'Discard this deer'; err(e.offline ? 'Needs signal to discard a deer. Nothing has been recorded yet.' : e.message); });
        return;
      }
      if (kind === 'void') {
        const why = v('vr').trim();
        if (!why) return err('Say why. The row stays, so the reason is the record.');
        // Not queued: voiding needs a manager and a live check, and it is rare enough to wait for
        // signal rather than replay blind from a phone that was offline.
        const btn = document.getElementById('fok');
        btn.disabled = true;
        call({ action: 'voiddeer', band: d.Band, reason: why })
          .then(() => { box.innerHTML = ''; toast('Voided ' + d.Band); refresh(); if (after) after(); })
          .catch(e => { btn.disabled = false; err(e.offline ? 'Needs signal to void a check-in.' : e.message); });
        return;
      }
      /* v149: every action below is queued through q(), which darkens this button and blocks a
         second tap BEFORE anything is sent, and the success message is held by say() until the
         save has landed. */
      const sent = []; let H = null, said = '', bdJust = false;   // v176: bdJust, the lug weights that finish a breakdown
      const q = function () { if (!H) { H = pressOn(document.getElementById('fok'), d.Band); if (kind === 'start') H.say('Starting…'); }   // v175
        if (FLOOR_ACTIONS.indexOf(arguments[0]) >= 0) st.floorDay = isoDate(new Date());   // v171: clock-out will ask about the station
        const id = queue.apply(null, arguments); sent.push(id); return id; };
      const say = m => { said = m; };
      if (kind === 'lugs') {   // v165
        const L = lugsAsked('llug', err, true); if (!L) return;
        // v181 (backend 158): a deer being processed is never left with no lug.
        if (!L.length && d.Status === 'Processing') return err('Band ' + band(d.Band) + ' is being processed, so its meat is in a lug. Pick the lug it is in: a deer that is not finished is never left with no lug.');
        const added = L.filter(k => lugsOfD(d).indexOf(k) < 0);   // v174: a lug put on this deer has its tag written first
        if (added.length && !(document.getElementById('ltag') || {}).checked) return err('Write ' + band(d.Band) + ' / ' + confNo + ' on the tag of lug ' + lugTxt(added) + ', then tick Tag written.');
        q('setlugs', Object.assign({ band: d.Band, lugs: L }, added.length ? { tagWritten: true } : {}), 'Lugs ' + d.Band);
        say(L.length ? 'Band ' + d.Band + ' is in lug' + (L.length > 1 ? 's ' : ' ') + lugTxt(L) + '.' : 'Band ' + d.Band + ' has no lugs now.', true);
      }
      if (kind === 'move') {
        const pick = document.querySelector('input[name="mv"]:checked');
        if (!pick) return err('Choose where it went.');
        /* v177: never refused. A place at or over its capacity asks first; There's room: move it
           comes back through here with the answer. (v173: with no place before, this is a place
           being recorded, not a move.) */
        if (roomOver(pick.value, d.Band) && roomSaid !== pick.value) { const to = pick.value; err('');
          roomAsk(to, d.Band, () => { roomSaid = to; const b2 = document.getElementById('fok'); if (b2) b2.click(); }); return; }
        q('move', Object.assign({ band: d.Band, to: pick.value }, roomSaid === pick.value ? { overOk: true } : {}, placeOf(d) ? {} : { found: true, reason: 'Place set from the card' }), 'Move ' + d.Band + ' to ' + pick.value);
        say(placeOf(d) ? (d['Hunter name'] || d.Band) + ' moved to ' + pick.value + '.' : (d['Hunter name'] || d.Band) + ' is recorded in ' + pick.value + '.', true);
      }
      if (kind === 'skin') {
        const lugK = skinLugAsked(err); if (!lugK) return;
        const who = isMgr() ? v('sk') : st.staff.number;
        const wn = ((st.home.staff || []).find(x => x.number === who) || st.staff).name;
        q('skinbegin', Object.assign({ band: d.Band, skinner: who, skinnerName: wn }, lugSend(lugK)), 'Skinning ' + d.Band);
        say('Skinning started, band ' + d.Band + (lugK.length ? ', lug' + (lugK.length > 1 ? 's ' : ' ') + lugTxt(lugK) : '') + '. Tap Finished skinning when it is done.', true);
      }
      if (kind === 'skindone') {
        if (!document.getElementById('k1').checked) return err('Skin it and remove the head inside MHU #1, then check the box.');
        if (!document.getElementById('k2').checked) return err('Apply the antimicrobial spray, then check the box.');
        const kwBox = document.getElementById('kwnabox'), kwNa = !!(kwBox && !kwBox.hidden), kw = num(v('kw'));   // v180
        if (!kwNa) {
          if (!(kw > 0)) return err('Weigh the carcass on the hanging scale and enter the weight. If it can’t be weighed now, tap Couldn’t weigh it.');
          if (kw < 15 || kw > 250) return err(v('kw') + ' lb is outside the range a deer carcass falls in (15–250 lb). Check the scale.');
        }
        const lugK = skinLugAsked(err); if (!lugK) return;
        const who = isMgr() ? v('sk') : st.staff.number;
        const wn = ((st.home.staff || []).find(x => x.number === who) || st.staff).name;
        /* v173: the form is complete, and nothing has been sent. Ask where it was hung; Save there
           comes back through here with the answer, and the skin and the move go together. */
        if (!skinTo) { err(''); askSkinPlace(d, p => { skinTo = p; const b = document.getElementById('fok'); if (b) b.click(); }); return; }
        // v177: the place it was hung in is at or over its capacity: ask, never refuse. Cancel goes back to the place prompt.
        if (roomOver(skinTo, d.Band) && roomSaid !== skinTo) { const to = skinTo;
          roomAsk(to, d.Band, () => { roomSaid = to; const b2 = document.getElementById('fok'); if (b2) b2.click(); }, () => { skinTo = ''; }); return; }
        q('skin', Object.assign({ band: d.Band, skinner: who, skinnerName: wn, antimicrobial: true, weight: kwNa ? '' : v('kw'), to: skinTo }, roomSaid === skinTo ? { overOk: true } : {}, lugSend(lugK)), 'Skin ' + d.Band);
        say(confOrBand(d) + ' skinned · now in ' + skinTo, true);
      }
      if (kind === 'cw') {
        const cw = num(v('cwv'));
        if (!(cw > 0)) return err('Enter the carcass weight.');
        if (cw < 15 || cw > 250) return err(v('cwv') + ' lb is outside the range a deer carcass falls in (15–250 lb). Check the scale.');
        if (cw === num(d['Carcass weight (lb)'])) return err('That is the weight already on the record.');
        q('carcassweight', { band: d.Band, weight: v('cwv') }, 'Carcass weight ' + d.Band);
        say(d.Band + ': carcass weight ' + cw + ' lb.', true);
      }
      if (kind === 'weigh') {   // v174
        const L = lugsOfD(d), e = emptyLug(), W = {};
        let net = 0;
        if (!L.length) return err('This deer has no lugs on its record. Tap Lugs on its card first, then weigh them.');
        for (const k of L) {
          const raw = v('wl' + k).trim(), g = Math.round(num(raw) * 10) / 10, kk = ('0' + k).slice(-2);
          if (raw === '' || !(g > 0) || g < e) return err('Lug ' + kk + ': weigh the lug with the meat in it — enter the full weight.' + (g > 0 ? ' An empty lug alone is ' + e + ' lb.' : ''));
          if (g > 120) return err('Lug ' + kk + ': ' + g + ' lb is more than a lug holds. Check the scale.');
          W[k] = g; net += Math.max(0, g - e);
        }
        net = r1(net);
        const cw = num(d['Carcass weight (lb)']), pct = cw > 0 ? r1(net / cw * 100) : null, lim = s.yieldStop || [15, 55], ask = s.yieldAsk || [20, 50];
        const sig = L.map(k => W[k]).join('/'), said1 = L.map(k => ('0' + k).slice(-2) + ': ' + W[k]).join(', ') + ' lb';
        const inAsk = pct !== null && pct >= lim[0] && pct <= lim[1] && (pct < ask[0] || pct > ask[1]);
        /* Between the limits it is asked once: re-weigh, or say the weights are right. Both are
           recorded. v180 (backend 157): outside the limits is no longer a stop. It is asked once
           too: re-weigh, or say what you found. With the note it saves, and a manager reviews it
           afterwards. With no carcass weight (a "Not weighed" deer) there is nothing to compare. */
        const outLim = pct !== null && (pct < lim[0] || pct > lim[1]);
        if (outLim && weighNote.sig !== sig) {
          return noteAsk(pct > lim[1] ? 'More meat than one deer gives' : 'Much less than one deer gives',
            net + ' lb of venison from a ' + cw + ' lb carcass is ' + pct + '%. ' + (pct > lim[1] ? 'Were two lugs combined?' : 'Is a lug missing?') + ' Re-weigh the lugs.', 'Re-weigh', 'Save with this note',
            note => { weighNote = { sig: sig, note: note }; const b = document.getElementById('fok'); if (b) b.click(); }, () => { if (!weighFirst) weighFirst = said1; });
        }
        if (inAsk && weighSure !== sig) {
          return sureAsk('Are you sure?', net + ' lb of venison from a ' + cw + ' lb carcass is ' + pct + '%. Re-weigh the lug.', 'Re-weigh', 'The weights are right',
            () => { weighSure = sig; const b = document.getElementById('fok'); if (b) b.click(); }, () => { if (!weighFirst) weighFirst = said1; });
        }
        bdJust = weighOwedD(d);   // v176: these weights are the end of breakdown
        q('lugweights', Object.assign({ band: d.Band, weights: W, done: true }, inAsk ? { sure: true } : {}, outLim ? { yieldNote: weighNote.note } : {}, weighFirst && weighFirst !== said1 ? { reweighed: weighFirst } : {}), 'Lug weights ' + d.Band);
        say('Band ' + d.Band + ': ' + net + ' lb of venison' + (pct !== null ? ', ' + pct + '% of the carcass' : '') + '. In lugs: ready to grind.' + (outLim ? ' Saved with your note; a manager will review the weights.' : ''), true);
      }
      if (kind === 'crewb' || kind === 'crewp') {   // v174
        const stage = kind === 'crewb' ? 'breakdown' : 'packaging', crew = crewRead('ecrew'), why = v('ecwhy').trim();
        const was = crewNow(kind === 'crewb' ? d['Breakdown crew'] : d['Packaging crew']);
        if (!crew.length) return err('A crew needs at least one person.');
        if (was.slice().sort().join(',') === crew.slice().sort().join(',')) return err('That is the crew already on the record. Tick or untick somebody first.');
        if (!why) return err('Say why the crew is changing. The reason is the record.');
        q('setcrew', { band: d.Band, stage: stage, crew: crew, reason: why }, 'Crew ' + d.Band);
        say('Band ' + d.Band + ': the ' + stage + ' crew is now ' + crew.map(x => first(staffName(x))).join(', ') + '.', true);
      }
      if (kind === 'recharge') {
        q('nocharge', { band: d.Band, charge: true }, 'Charge put back ' + d.Band);
        say('The charge is back on ' + d.Band + '.', true);
      }
      if (kind === 'pay' && (document.getElementById('pnc') || {}).checked) {
        const why = v('pncw').trim();
        if (!why) return err('Say why there is no charge.');
        q('nocharge', { band: d.Band, reason: why }, 'No charge ' + d.Band);
        say(d.Band + ' is marked no charge.', true);
      } else if (kind === 'pay') {
        const m = v('pm2'), amt = Number(v('pa2'));
        if (!m) return err('Choose how they paid.');
        if (!(amt > 0)) return err('Enter the amount taken.');
        if (owe && amt > owe.owing + 0.005) return err('That is more than the $' + owe.owing + ' owing.');
        q('paydeer', { band: d.Band, method: m, amount: amt }, 'Payment ' + d.Band);
        say('$' + amt + ' recorded against ' + d.Band + '.', true);
      }
      if (kind === 'start') {
        /* The one hard block on this screen. Priority, below, is a judgement the person at the
           bench may fairly override; whether the hunter has paid is not a judgement. */
        if (owe && !owe.settled) {
          if (!isMgr()) return err('$' + owe.owing + ' is still owing. Take the payment first, or ask a manager to start it.');
          if (!v('fup').trim()) return err('$' + owe.owing + ' is still owing. Say why it is being started unpaid.');
        }
        if (!document.getElementById('f0').checked) return err('Check the confirmation number on the tag first. If it doesn\'t match, stop and tell Joe.');
        if (!document.getElementById('f8').checked) return err('Skin it and remove the head inside MHU #1, then check the box.');
        if (!document.getElementById('f9').checked) return err('Apply the antimicrobial spray in MHU #1, then check the box.');
        // v180 (Joe, 7 December 2026): a weight, or "Couldn't weigh it" with a reason. Never a guess.
        const nwBox = document.getElementById('nwbox'), naW = !!(nwBox && !nwBox.hidden), wv = num(v('f1'));
        let nwWhy = '';
        if (naW) {
          const pick = document.querySelector('input[name="nwr"]:checked');
          if (!pick) return err('Say why it couldn’t be weighed.');
          nwWhy = pick.value;
          if (pick.value === 'Other') { const more = v('nwother').trim(); if (more.length < 3) return err('Say what happened, in a few words.'); nwWhy = 'Other: ' + more; }
        } else {
          if (!(wv > 0)) return err('Weigh the carcass on the hanging scale and enter it.' + (nwBox ? ' If it couldn’t be weighed, tap Couldn’t weigh it.' : ''));
          // 1 lb and 880 lb both reached the log on 4 November. One slipped finger either way.
          if (wv < 15 || wv > 250) return err(v('f1') + ' lb is outside the range a deer carcass falls in (15–250 lb). Check the scale.');
        }
        const lugS = lugsAsked('slug', err); if (!lugS) return;   // v165
        if (!(document.getElementById('stag') || {}).checked) return err('Write ' + band(d.Band) + ' / ' + confNo + ' on the lug tag, then tick Tag written.');   // v174
        const p = st.staff.number;   // v171: whoever tapped Start
        const pn = ((st.home.staff || []).find(x => x.number === p) || st.staff).name;
        const skWho = d['Skinner'] ? '' : (v('fsk') || p);
        const skName = skWho ? ((st.home.staff || []).find(x => x.number === skWho) || { name: skWho === st.staff.number ? st.staff.name : pn }).name : '';
        /* Priority, asked once and recorded if overridden. Not a block: a processor at six in the
           morning with a good reason and no manager on site should not be stuck. But an override
           nobody can see is the same as no rule at all, so going ahead writes it to the Log. */
        const ahead = aheadOf(d, deerList());
        if (ahead.length && !window.confirm(
          ahead.length + ' deer ' + (ahead.length === 1 ? 'is' : 'are') + ' ahead of ' + d.Band +
          ' in the queue:\n\n' + ahead.slice(0, 4).map(x =>
            '  ' + x.Band + ' \u2014 ' + rankName(rankOf(x)) + ', ' + Math.round(hoursHung(x)) + ' h' +
            (urgentDeer(x) ? ' (near the maximum hold)' : '')).join('\n') +
          (ahead.length > 4 ? '\n  \u2026and ' + (ahead.length - 4) + ' more' : '') +
          '\n\nStart ' + d.Band + ' anyway? This is recorded.')) {
          return err('Start ' + ahead[0].Band + ' instead, or confirm the override.');
        }
        q('start', { band: d.Band, processor: p, processorName: pn, weight: naW ? '' : v('f1'), notWeighed: naW, notWeighedReason: nwWhy, confirmationChecked: true, skinned: true, antimicrobial: true, ack: ahead.length > 0, lug: lugS[0], lugs: lugS,
          crew: crewRead('screw'),   // v171: saved to Breakdown crew
          tagWritten: true, weigh: true,   // v174: the lug tag was written; this deer's lugs are weighed before it is packaged
          // v124: only when the deer was skinned here and now. One already skinned keeps its skinner.
          skinner: skWho, skinnerName: skName,
          unpaidReason: (owe && !owe.settled) ? v('fup').trim() : '' }, 'Start ' + d.Band);
      }
      if (kind === 'finish') {
        if (needsPack) return err('Tap Start packaging first. A donated deer is labeled from the state\u2019s sequence, not from a bag count.');
        const c = calc(), ip = Math.round(num(v('f2')));
        if (byLast && Math.round(num(v('f1'))) > 0 && Math.round(num(v('f1'))) < firstPack) {
          return err('The last package number can\'t be below ' + d['First pack #'] + ', which is where this deer started.');
        }
        if (!(c.pk + ip > 0)) return err(byLast ? 'Enter the number on the last label.' : 'Enter the packages.');
        if (d.Type === 'Donated' && !d['First pack #']) return err('Start packaging first (needs signal), so every label carries its MassWildlife number.');
        if (ip && !(c.il > 0)) return err('Weigh the intact cuts and enter the total.');
        if (!document.getElementById('fw').checked) return err(/archery/i.test(d['Taken with'] || '') ? 'Trim the wound channel out and check for broadhead fragments, then check the box.' : 'Trim 6 inches around the wound channel out of the grind, then check the box. Fragments travel further than the damage you can see.');
        if (!document.getElementById('f5').checked) return err('Put the allergen sticker on every package, then check the box. No package leaves without one.');
        if (d.Type === 'Private' && !document.getElementById('f6').checked) return err('Clear the grinder before the next hunter\'s deer goes through, then check the box.');
        const maxLug = Number(s.lugs) || 24, lug = Math.round(num(v('flug')));
        if (!(lug >= 1 && lug <= maxLug)) {
          return err(v('flug').trim() === ''
            ? 'Which lug did the trim go into? Read the number off the side of it.'
            : 'There is no lug ' + esc(v('flug').trim()) + '. The lugs are numbered 1 to ' + maxLug + '.');
        }
        /* v174 (backend 151): the count and the pork fat against the weighed lugs. Each is asked
           once ("Are you sure?"); a confirmation is sent with the finish and goes on its Log row.
           Intact cuts are left out of the count. v180 (backend 157): a yield outside the limits
           is asked below, once: count again, or say what you found. With the note it saves. */
        const netV = netVenD(d), porkOn = fatOn && !(document.getElementById('f7') || {}).checked && netV > 0 && c.pk > 0;
        let porkLb = '';
        if (porkOn) {
          const raw = v('fpork').trim(); porkLb = Math.round(num(raw) * 10) / 10;
          if (raw === '' || !(porkLb >= 0)) return err('Weigh the pork fat that went into the grind and enter it.');
        }
        if (netV > 0) {
          const through = Math.max(0, netV - c.il) + (porkOn ? porkLb : 0), size = Number(s.pkgSize) || 2, slack = Number(nz(s.pkgSlack, 2));
          const most = through / size, least = through * (1 - Number(nz(s.grindLoss, 5)) / 100) / size, fb = s.fatBand || [7, 13];
          const want = Math.round(least) === Math.round(most) ? String(Math.round(most)) : Math.round(least) + ' to ' + Math.round(most);
          const again = () => { const b = document.getElementById('fok'); if (b) b.click(); };
          if ((c.pk > most + slack || c.pk < least - slack) && !finSure.count) {
            return sureAsk('Are you sure of the count?', 'The weighed lugs give about ' + want + ' ground packages; ' + c.pk + ' were entered.', 'Count again', 'The count is right', () => { finSure.count = true; again(); });
          }
          if (porkOn && through > 0) {
            const fp = r1(porkLb / through * 100);
            if ((fp < fb[0] || fp > fb[1]) && !finSure.pork) {
              return sureAsk('Are you sure of the pork fat?', porkLb + ' lb is ' + fp + '% of the grind; it should be ' + fb[0] + ' to ' + fb[1] + '%.', 'Weigh it again', 'The weight is right', () => { finSure.pork = true; again(); });
            }
          }
        }
        const cwF = num(d['Carcass weight (lb)']), limF = s.yieldStop || [15, 55], ypF = cwF > 0 && c.total > 0 ? r1(c.total / cwF * 100) : null;
        const finOut = ypF !== null && (ypF < limF[0] || ypF > limF[1]), sigF = c.total + '/' + cwF;
        if (finOut && finNote.sig !== sigF) {
          return noteAsk(ypF > limF[1] ? 'More meat than one deer gives' : 'Much less than one deer gives',
            c.total + ' lb packaged from a ' + cwF + ' lb carcass is ' + ypF + '%. ' + (ypF > limF[1] ? 'Were two lugs combined?' : 'Is a lug missing?') + ' Count the packages again.', 'Count again', 'Save with this note',
            note => { finNote = { sig: sigF, note: note }; const b = document.getElementById('fok'); if (b) b.click(); });
        }
        const packHow = (st.packing && st.packing.band === band(d.Band)) ? st.packing.how : '';
        if (packHow) delete st.packing;   // v171: this device is free for the next deer's packaging
        q('finish', { band: d.Band, crew: crewRead('fcrew'), tagOk: !!packHow, porkLb: porkOn ? porkLb : '', sure: finSure, yieldNote: finOut ? finNote.note : '', groundPackages: c.pk, lastPack: byLast ? Math.round(num(v('f1'))) : '', intactPackages: ip, intactLb: c.il, total: c.total, allergen: true, woundTrim: true, lug: lug, grinderCleared: d.Type === 'Private', noPork: !!(document.getElementById('f7') || {}).checked }, 'Finish ' + d.Band);
      }
      if (kind === 'release') {
        const to = v('f1') === 'other' ? v('f3').trim() : v('f1');
        if (!to) return err('Say who it went to.');
        const pay = {};
        // Only when there is still something to collect. A private deer paid at the door reaches
        // this form settled, and asking again is how a payment gets written down twice.
        if (d.Type === 'Private' && owe && !owe.settled) {
          pay.method = v('pm'); pay.paid = v('pa'); pay.payNote = v('pn');
          if (!pay.method) return err('Choose how the hunter paid.');
          if (pay.paid === '' || !(Number(pay.paid) >= 0)) return err('Enter the amount collected.');
          if (Number(pay.paid) !== owe.owing && !pay.payNote) return err('That isn\'t the $' + owe.owing + ' owing. Say why in the note.');
        }
        q('release', Object.assign({ band: d.Band, to, pounds: v('f2') }, (document.getElementById('skullwent') || {}).checked ? { skullWent: true } : {}, pay), 'Release ' + d.Band);
      }
      // v175: a start that lands goes straight to that deer's processing view, Finish showing, whatever screen it was tapped on.
      const go = kind === 'start' ? () => showDeer(d.Band, false, 'started')
        : bdJust ? () => { showDeer(d.Band, false, 'nextup'); setTimeout(() => { if (document.getElementById('nextupcard')) window.scrollTo(0, 0); }, 80); }   // v176: "Nice work. Next up:", at the top, in view
        : (after || showBoard);
      if (!H) return go();
      const msg = said || ({ skindone: 'Skinning finished', start: 'Processing started', finish: 'Processing finished', release: 'Released' }[kind] || 'Saved') + ', band ' + d.Band + '.';
      let moved = false;
      const moveOn = () => { if (moved) return; moved = true; sent.forEach(id => { delete waiters[id]; }); pressOff(H, false); go(); };
      /* No answer: offline, busy, or 20 seconds gone. The action stays queued and is sent again on
         its own, so say so and carry on, as the app always has without signal. */
      const held = () => { if (moved || H.held) return; H.held = true; H.say('No signal? It will retry.');
        setTimeout(() => { if (!moved) { toast(msg + ' It will send when there is signal.', true); moveOn(); } }, 1500); };
      H.onStall = held;
      Promise.all(sent.map(id => whenLanded(id, held))).then(() => {
        if (moved) return;
        H.tick(); toast(msg, true);
        setTimeout(moveOn, TICK_MS);
      }, e => {
        if (moved) return; moved = true;
        // Refused: nothing was saved. Take it out of the queue and put the button back, with the reason beside it.
        st.outbox = st.outbox.filter(x => sent.indexOf(x.clientId) < 0); save(); status();
        sent.forEach(id => { delete waiters[id]; });
        pressOff(H, false);
        // v175 (backend 152): already being processed. Not an error on a form: who has it, and what to do.
        if (e.already) { alreadyLocal(e.already); return showDeer(d.Band, false, 'already'); }
        err(e.message);
      });
    };
  }

  /* ---------- intake ---------- */
  const TURN_AWAY = ['No MassWildlife confirmation number, or the tag doesn\'t match', 'More than 24 hours since the shot',
    'Not field dressed within 4 hours (air above 37°F)', 'Temperature probe above 40°F', 'Failed visual inspection',
    'Spoiled: off smell, green or slimy meat, flies or maggots',
    'Heavy gut contamination that can\'t be trimmed', 'Signs of illness: lesions, abscesses, very thin or sick-looking',
    'Road-killed, or already cut up or quartered', 'Other (say why in the notes)'];
  const CUTS = [['Backstraps', ['Whole', 'Steaks', 'Butterflied', 'Ground']], ['Tenderloins', ['Whole', 'Ground']],
    ['Hindquarters', ['Roasts', 'Steaks', 'Half roasts, half ground', 'Ground']], ['Shoulders', ['Roasts', 'Ground']],
    ['Steaks', ['3/4"', '1"', '1 1/4"']], ['Roasts', ['about 2 lb', 'about 3 lb']]];
  const cutsHtml = () => '<div id="cutbox" hidden><label>Cuts <span class="hint">from the hunter\'s signed cut sheet; neck, shanks and trim are always ground</span></label><div class="grid2">' +
    CUTS.map((c, i) => '<div><label for="cut' + i + '">' + esc(c[0]) + (i > 3 ? ' size' : '') + '</label><select id="cut' + i + '"><option value="">' + (i > 3 ? 'Not needed' : 'Ground') + '</option>' +
      c[1].filter(o => o !== 'Ground').map(o => '<option>' + esc(o) + '</option>').join('') + '</select></div>').join('') + '</div></div>';
  const readCuts = () => CUTS.map((c, i) => { const v = document.getElementById('cut' + i).value; return i > 3 ? (v ? c[0] + ' ' + v : '') : c[0] + ': ' + (v || 'Ground'); }).filter(Boolean).join('; ');
  /* ---------- the cooler duty ----------
     Joe, 10 November, on what was happening in the cooler: deer left hanging on the CENTER rail,
     which is the only rail carrying trolleys, so a deer left on it blocks every deer behind it from
     coming out at all — and never gets categorized onto the donated or private side. Trolleys left
     down the length of the container, when they can only come on and off at the entrance. Tails on
     the floor, bags of hides and shanks, heads.

     It belongs to intake, not to a shift: "this is not part of the processors duties or shift. This
     is solely the duty of the intake manager. It lives on the deer check in page." So it is drawn
     here and on the cooler board's one red line, and a processor never sees either — the backend
     sends coolerDuty as null to anybody not on the counter.

     It records a tick rather than the rail itself, which was Joe's choice. The app still says which
     rail each deer belongs on, because the deer's Type already decides that and printing it costs
     nothing; what it cannot do is tell you what is actually hanging where. */
  function coolerDutyCard(onBoard) {
    const cd = st.home && st.home.coolerDuty;
    if (!cd || !cd.lines || !cd.lines.length) return '';
    /* The lines are read, not answered (Joe, 12 November: "take the checkboxes off of deer check in
       and make it text with all of those items, please make it relatively visible and noticeable").
       Three Done / No / N/A choices a line was a form to fill in with a deer on the trolley. So the
       list is always on the page, in the amber box so it is not read past, and one button records
       who walked the cooler and when. */
    const checklist = '<div class="note warn" id="cdlist" style="font-size:17px"><b>Cooler checklist, after every deer</b>' +
      '<ul style="margin:8px 0 0;padding-left:22px">' +
      cd.lines.map(it => '<li style="margin:6px 0"><b>' + esc(it) + '</b></li>').join('') + '</ul></div>';
    /* v126 / backend 110 (Joe, 20 November: "remove the checkbox ... requiring a check to establish
       the cooler is organized. Just text will suffice"). Unless Settings says the duty is recorded,
       the list is all there is: no button to press, nothing outstanding, nothing on the board. An
       older backend does not send `recorded`, and is treated as it always was. */
    if (cd.recorded === false) return onBoard ? '' : '<div class="card" id="cdtext">' + checklist + '</div>';
    if (!cd.outstanding && !cd.waitingOnGrace) {
      return onBoard ? '' :
        '<div class="card">' + checklist + '<p class="status">Cooler squared away' + (cd.lastDone ? ' at ' + esc(cd.lastDone) : '') +
        (cd.lastBy ? ' by ' + esc(cd.lastBy) : '') + '.</p></div>';
    }
    /* Within the grace period this is a reminder of what to do next, not a reprimand — nobody can
       hang a deer and clear a trolley in the time it takes to press Save (the 31 October rule:
       the red state is for the condition being breached, not the task being outstanding). */
    const soft = !cd.outstanding;
    if (onBoard) {
      return soft ? '' :
        '<div class="card"><div class="note bad"><b>Cooler duty outstanding.</b> ' + esc(cd.takenCount) +
        ' deer in since it was last walked. A deer left on the center rail blocks everything behind it.' +
        '</div><button class="btn" data-go2="intake" data-cd="1" style="width:100%">Open it on the check-in page</button></div>';
    }
    /* The band, not the rail, is what says donated or private — Joe, 10 November: "when we start
       reaching capacity, we're going to put deer where we need to and rails will get mixed up. The
       bands on the deer will decipher what is donated vs. private." So the side rail is shown as
       where it goes if there is room, never as an instruction, and nothing treats the other side as
       a mistake. What is not optional is getting it off the center rail. */
    return '<div class="card">' +
      (soft
        ? '<div class="note ok"><b>Before the next deer: square the cooler away.</b> ' +
          esc(cd.takenCount) + ' in so far.</div>'
        : '<div class="note bad"><b>Cooler duty outstanding — ' + esc(cd.takenCount) +
          ' deer in since it was last walked.</b><br>A deer left on the <b>center</b> rail blocks every deer ' +
          'behind it from coming out, because the center rail is the only one carrying trolleys.</div>') +
      checklist +
      (cd.railDonated && cd.railPrivate ? '<p class="status">Donated go <b>' + esc(cd.railDonated) + '</b> and private or cold storage <b>' +
        esc(cd.railPrivate) + '</b> where there is room, facing in from the entrance — a preference, not a rule. ' +
        'At capacity put them where they fit: the <b>band</b> is what says donated or private.</p>' : '') +
      '<button class="btn" id="cdsave" style="width:100%;margin-top:10px">Cooler is squared away</button></div>';
  }

  /* Today's check-ins, by what is happening to them (Joe, 12 November): donated on the left,
     everything else on the right, each a dropdown with its count. It is built from the deer's own
     check-in time, so it starts again at midnight with nobody clearing it — the list it replaces
     ran "since the cooler was last walked", which emptied whenever the button was pressed.
     Check-ins still waiting to send are in deerList(), so it is right with no signal too. */
  function todayList() {
    const today = isoDate(new Date());
    const mine = deerList().filter(d => { const t = parse(d.Intake); return t && isoDate(t) === today; });
    const of = t => mine.filter(d => d.Type === t);
    const box = (key, title, list) =>
      '<details class="drop" data-drop="' + key + '"' + (boardOpen.has(key) ? ' open' : '') + ' style="margin:0 0 8px">' +
      '<summary style="padding:12px 8px;font-size:16px"><span><b>' + title + '</b> · ' + list.length + '</span></summary>' +
      '<div class="dropin">' + (list.length
        ? list.map(d => '<div class="drow" style="padding:8px 2px"><b>' + esc(band(d.Band)) + '</b>' +
            '<div class="status">' + esc(d['Hunter name'] || 'no name') + (d.Deer ? ' · ' + esc(d.Deer) : '') + '</div></div>').join('')
        : '<p class="status">None today.</p>') + '</div></details>';
    return '<div id="todaylist"><label>Checked in today <span class="hint">starts again each day</span></label>' +
      '<div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;align-items:start">' +
      '<div>' + box('today-d', 'Donated', of('Donated')) + '</div>' +
      '<div>' + box('today-p', 'Private Process', of('Private')) + box('today-c', 'Cold Storage Only', of('Cold storage')) + '</div>' +
      '</div></div>';
  }

  /* Wired by delegation: the card is rebuilt on every repaint of the check-in page, so binding by
     id once would survive exactly one redraw. */
  function wireCoolerDuty() {
    const cd = st.home && st.home.coolerDuty;
    if (!cd || !cd.lines) return;
    const btn = document.getElementById('cdsave');
    if (!btn) return;
    btn.onclick = () => {
      /* One button now stands for the whole list, so every line goes across as Done: that is what
         pressing "Cooler is squared away" under the list says. The backend still wants a status per
         line and is unchanged. Something that could not be done goes in a note or to a manager. */
      const items = {};
      cd.lines.forEach(it => { items[it] = { status: 'Done', note: '' }; });
      btn.disabled = true; btn.textContent = 'Saving…';
      queue('coolerduty', { items: items, bands: (cd.taken || []).map(x => x.band) }, 'Cooler duty');
      toast('Cooler duty recorded.', true);
      if (st.home && st.home.coolerDuty) {
        st.home.coolerDuty.outstanding = false;
        st.home.coolerDuty.waitingOnGrace = false;
        st.home.coolerDuty.takenCount = 0;
        st.home.coolerDuty.taken = [];
      }
      save();
      showIntake();
      refresh(true);
    };
  }

  /* v130 (Joe, 21 November): "Hunter is here: check in" on a drop-off card opens this form with
     the hunter's name and number already in it, and the check-in then says which drop-off it was,
     so that card closes whoever raised or claimed it (backend 116). */
  let intakeDrop = null, intakeFin = null;
  function showIntake(fromDrop, fin) {
    intakeDrop = fromDrop || null;
    intakeFin = fin || null;   // v163: finishing a quick check-in
    const s = S(), now = new Date();
    const todayBand = bandColour(new Date());
    /* Stop here rather than at the end. The backend refuses a check-in from a processor (v76), and
       finding that out after filling the whole form, with a hunter at the counter, is the worst
       possible place to learn it. */
    if (!isViewer() && !atDoor()) {
      frame('intake', 'Check in a deer',
        '<div class="note warn" style="font-size:17px"><b>Checking a deer in is done by a manager or whoever is on intake.</b>' +
        '<br><br>It takes the hunter’s license details and often his money, so it stays with Joe, the facility ' +
        'manager, or the person on the door that day.</div>' +
        '<button class="btn" data-go2="help">Need help — nobody is here</button> ' +
        '<button class="btn ghost" data-go2="board">Back to the board</button>');
      $app.querySelectorAll('[data-go2]').forEach(b => { b.onclick = () => GO[b.dataset.go2](); });
      return;
    }
    frame('intake', intakeFin ? 'Finish check-in' : 'Check in a deer',
      (intakeFin ? '<div class="note warn" id="finnote" style="font-size:17px">Finishing the quick check-in of band <b>' + esc(band(intakeFin.Band)) + '</b>' +
        (intakeFin['Hunter name'] ? ' (' + esc(intakeFin['Hunter name']) + ')' : '') + '. What is known is filled in. Nothing prints: the band is already on the deer.</div>'
        : '<div style="margin:0 0 10px"><button class="plain" id="toquick" style="padding:0">Several deer from one hunter? Quick check-in</button></div>') +
      (intakeFin ? '' : coolerBanner()) +
      (todayBand && !intakeFin ? '<div class="note ok" style="font-size:17px">' + swatch(todayBand) + ' today. Make sure the <b>' + esc(todayBand) + '</b> roll is in the band printer.</div>' : '') +
      (intakeDrop ? '<div class="note ok" id="fromdrop">Checking in the deer <b>' + esc(intakeDrop.hunter || intakeDrop.phone || 'a hunter') +
        '</b> said was coming. Saving this closes that drop-off.</div>' : '') +
      // Hunters who filled in the drop-off form on the Deer Dashboard (v106). Filled in after load.
      '<div id="prebox"></div>' +
      '<div class="card">' +
      '<label>Did this deer come through the Island Access Program?</label>' +
      '<label class="choice"><input type="radio" name="iap" value="Yes"> <span><b>Yes</b>: the hunter is enrolled and took it on an enrolled property</span></label>' +
      '<label class="choice"><input type="radio" name="iap" value="No"> <span><b>No</b>: any other hunter</span></label>' +
      '<div class="note ok">Band number: <b id="genid"></b><br><span class="status">Every deer gets one here, printed on the intake band. It stays with the deer from intake to release.</span></div>' +
      '<label>What is happening to this deer?</label>' +
      '<label class="choice"><input type="radio" name="type" value="Donated"> <span><b>Donated</b> (Share the Harvest). TFMV mails the hunter a check: $' + esc(nz(s.payDoe, 150)) + ' a doe, $' + esc(nz(s.payBuck, 100)) + ' a buck (any male deer).</span></label>' +
      (s.privateOpen === false
        // v108: paused. Intake can't choose it; a manager can, with the override below.
        ? '<label class="choice" style="opacity:' + (isMgr() ? '1' : '.55') + '"><input type="radio" name="type" value="Private"' + (isMgr() ? '' : ' disabled') + '> <span><b>Private: PAUSED</b>' +
          (s.privateNote ? ' (' + esc(s.privateNote) + ')' : '') + '. ' + (isMgr() ? 'You can still take one with the manager override.' : 'Offer donation or cold storage, or ask a manager.') + '</span></label>'
        : '<label class="choice"><input type="radio" name="type" value="Private"> <span><b>Private</b>: processed for the hunter, $' + esc(nz(s.privatePrice, 300)) + '.</span></label>') +
      '<label class="choice"><input type="radio" name="type" value="Cold storage"> <span><b>Cold storage only</b>: the hunter hangs it and collects it. Not processed. ' +
        (s.coldCharging
          ? '<b>$' + esc(nz(s.coldFee, 50)) + '</b>, covering ' + esc(s.coldDays || 7) + ' days \u2014 then $' + esc(nz(s.coldWeekFee, 50)) + ' a week. Free if they donate a deer this season.'
          : '<b>Free at the moment</b> \u2014 still collected within ' + esc(s.coldDays || 7) + ' days.') +
        '</span></label>' +
      '<div id="feebox" hidden></div>' +
      '<div id="privbox" hidden></div>' +
      (s.porkInStock === false ? '<p class="status" id="porkbox" hidden>Pork fat add-on: not available right now. The grind will be all venison.</p>'
        : '<label class="choice" id="porkbox" hidden><input id="pork" type="checkbox"> <span>Add pork fat to the ground (' + esc(nz(s.fatPrivate, 10)) + '%), <b>+$' + esc(nz(s.porkAddOn, 20)) + '</b>. Local-farm pork fat, as available. Without it, the grind is all venison.</span></label>') +
      '<label for="deer">Deer</label><select id="deer"><option value="">Choose…</option><option>Doe</option><option>Button buck</option><option>Sub-legal adult male</option><option>Antlered buck</option></select>' +
      '<div id="ptsbox" hidden><label for="pts">Points <span class="hint">count every point 1 inch and longer</span></label><input id="pts" type="number" inputmode="numeric" min="1" max="40" step="1" style="max-width:140px"></div>' +
      /* Antlered bucks only, and deliberately not a tickbox. The head comes off at the skinning
         station and otherwise goes out with the waste, so an unanswered question reads as "no"
         and a rack ends up in the barrel. A rack in the barrel does not come back. Asking the
         hunter while he is standing there costs two seconds (Joe, 7 November). */
      '<div id="skullbox" hidden><label>Does he want the skull and antlers back?</label>' +
      '<label class="choice"><input type="radio" name="skull" value="Yes"> <span><b>Yes</b> — keep the head. It gets a <b>SAVE FOR HUNTER</b> antler band now and is set aside at the skinning station.</span></label>' +
      '<label class="choice"><input type="radio" name="skull" value="No"> <span><b>No</b> — the head goes out with the waste. It gets an <b>OK TO DISCARD</b> antler band now.</span></label>' +
      '<p class="status" data-skulltext style="margin:6px 0 0">We text you when it’s ready. It must be picked up within 1 week of that text or it’s forfeited.</p></div>' +
      skfHtml() +   // v176
      /* v146 (MassWildlife, 24 November): a deer donated during the island shotgun season. The
         hunter chooses the license year of his free replacement permit. Optional: left alone, it
         is 2027. Shown only for a donated deer taken or brought in during the season. */
      '<div id="pybox" hidden><label for="py">Which license year should your free replacement permit be for? <span class="hint">optional</span></label>' +
      '<select id="py" style="max-width:340px"><option value="">No answer (it will be ' + esc(((s.shotgun || {}).years || ['2026', '2027'])[1]) + ')</option>' +
      ((s.shotgun || {}).years || ['2026', '2027']).map((y, i) => '<option value="' + esc(y) + '">' + esc(y) + (i === 0 ? ' (use it this season)' : '') + '</option>').join('') + '</select>' +
      '<p class="status">Ask the hunter. Shotgun season only: MassWildlife gives a free replacement permit for a donated deer.</p></div>' +
      // Only the hunter knows this, so it is asked at the door. It decides how hard the wound
      // channel is trimmed later, and it is the one thing that makes the lead question answerable.
      '<div class="grid2"><div><label for="tw">Taken with</label><select id="tw"><option value="">Choose\u2026</option><option>Archery</option><option>Shotgun slug</option><option>Muzzleloader</option><option>Not known</option></select></div>' +
      '</div>' +   // v176: the ammunition is no longer asked (MassWildlife, 5 December 2026)
      '<div class="grid2">' +
      '<div><label for="fn">Hunter first name</label><input id="fn" type="text" autocomplete="off" autocapitalize="words" autocorrect="off" spellcheck="false"></div>' +
      '<div><label for="ln">Hunter last name</label><input id="ln" type="text" autocomplete="off" autocapitalize="words" autocorrect="off" spellcheck="false"></div>' +
      /* A deer taken under tribal authority has neither of the two state numbers — no customer ID,
         no seal number — and carries a band the tribe issues and secures (Joe, 10 November). The
         tick swaps both fields for that one number. It is a flag ON TOP of the type, not a fourth
         type: a tribal hunter can still want his deer donated, cut for himself, or just hung.
         Brian Vanderhoop's tag went into the MassWildlife confirmation box this afternoon because
         there was nowhere else for it, and that box is a cell on the state's own sheet. */
      '<div style="grid-column:1/-1"><label class="choice" style="margin:0"><input id="tribal" type="checkbox"> Tribal deer <span class="hint">Issued and secured by the tribe. No MassWildlife customer ID or seal number — the tribal band number is the record.</span></label></div>' +
      '<div id="tribalbox" hidden style="grid-column:1/-1"><label for="ttag">Tribal band number</label><input id="ttag" type="text" autocapitalize="characters" autocorrect="off" autocomplete="off" spellcheck="false">' +
        /* Martin reads this as the surname on his sheet (10 November), so on a donated tribal deer
           it is the row's key field and not a nicety. Asked at the door because the hunter is
           standing there and nobody will know it a week later. */
        '<label for="thtown">Town of harvest</label><select id="thtown">' + townOptions('') + '</select>' +
        '<p class="status">On MassWildlife’s sheet a tribal deer is entered as TRIBAL, with the town of harvest in place of the surname and the band number as the confirmation. The hunter’s own name stays on our record.</p></div>' +
      '<div id="licbox"><label for="lic">MassWildlife customer ID <span class="hint">5 to 8 digits</span></label><input id="lic" type="text" inputmode="numeric" maxlength="8" pattern="[0-9]*"></div>' +
      '<div><label for="ph">Hunter phone</label><input id="ph" type="tel" inputmode="numeric" autocomplete="off" placeholder="(508) 555-1234"></div>' +
      /* v128 (Joe, 21 November): asked on every check-in, right under the number. It used to show
         only for a private deer or a kept skull, so cold-storage and donated hunters were never
         asked and every collection reminder was logged "no consent on file". */
      /* v154: the wording now covers what is needed to finish check-in, and a yes is sent as
         wording 2 (textConsentV), because texts about a missing confirmation number go only to
         a hunter who agreed to THIS wording. */
      '<div id="txtbox" style="grid-column:1/-1"><label class="choice" style="margin:0"><input id="txtok" type="checkbox"> <span><b>“Text me about my deer: pickup, or anything needed to finish check-in, like my confirmation number.”</b> ' +
        'Read it to him and tick it only on a yes. Texts come from the Home Ground number, and he can reply STOP any time.</span></label></div>' +
      /* UP HERE, beside the phone, and asked for EVERY deer (Joe, 10 November: "I just noticed
         we're not collecting an email address from hunters during check-in").

         The field was not missing — it was last in the hidden address block, below the mailing
         address and the "No address to hand" tickbox, so whoever was at the door never reached it.
         22 of this season's 24 donating hunters have no email on file; the three Patrick took in
         properly on 9 November all do. The field worked, the placement did not.

         And it is no longer donated-only. An address is worth having on any deer: the day-5 cold
         storage reminder is emailed, and a private hunter gets told when his meat is ready. Asking
         only on donated deer meant losing it on the two kinds where somebody is coming back. */
      '<div><label for="hem">Hunter email <span class="hint">the W-9 goes here, and collection reminders</span></label><input id="hem" type="email" inputmode="email" autocomplete="email" autocapitalize="off"><div class="note warn" id="noemail" hidden style="margin-top:6px"><b>No email on file: ask for it.</b></div></div>' +
      /* Asked out loud, ticked only on a yes (Joe, 14 Nov). Shown only when there will be something
         to pick up. A hunter who never texts the drop-off line has no other way to agree, and
         without it the pickup texts never reach him (backend 88). */
      /* The state's system for confirming a deer is not always up, so a hunter can be standing here
         with a legal deer and no number (Joe, 12 November). Refusing the deer for that punishes the
         hunter for the state's outage. Ticked, the deer is checked in with the number blank and a
         note saying why; the number is added later through Fix the record. On a donated deer
         Martin's Confirmation/Seal # cell is blank until then — Joe's decision, same day — and
         nothing else about his row changes. */
      '<div id="cfbox"><label for="cf">MassWildlife confirmation number</label><input id="cf" type="text" autocapitalize="characters" autocorrect="off" autocomplete="off" spellcheck="false">' +
        '<label class="choice" style="margin-top:6px"><input id="cfna" type="checkbox"> <span><b>Hunter unable to obtain number</b><br><span class="hint">The state system would not give one. The deer is checked in owing its confirmation number and cannot be skinned or processed until it is in. It needs his mobile number: we text, we do not phone.</span></span></label>' +
        // v166: a hunter with no mobile is not a dead end.
        '<label class="choice" id="nomobrow" hidden style="margin-top:6px"><input id="nomob" type="checkbox"> <span><b>No mobile phone</b><br><span class="hint">Check it in anyway. It goes on the Owes a confirmation number list as can\u2019t text.</span></span></label>' +
        '<div id="cftell" class="note warn" hidden style="margin-top:8px"><b>Tell the hunter:</b> “' + esc(CONF_TELL) + '”' +
          (S().textLine ? ' The number to text is <b>' + esc(S().textLine) + '</b>.' : '') + '</div></div>' +
      '<div><label for="sd">Date of the shot</label><input id="sd" type="date" value="' + isoDate(now) + '" max="' + isoDate(now) + '"></div>' +
      // Every deer from v106 (Joe, 14 November). A tribal deer keeps its own town field above.
      '<div id="htownbox"><label for="htown">Town of harvest</label><select id="htown">' + townOptions('') + '</select></div>' +
      '</div>' +
      // Filled in as the name is typed, from hunters the log has already seen. Nothing is entered
      // until it is tapped.
      '<div id="licfrom"></div><div id="licwarn"></div><div id="hbox"></div>' +   // v169: from our records; an ID on somebody else
      // Shown only when the number entered is already on another deer. A seal number belongs to one
      // animal, so this is a mistake nearly every time, but not always: a hunter's lines on somebody
      // else's sheet can repeat, and a backfill has to be able to go through on purpose.
      '<div id="cfdupbox" hidden><label class="choice"><input id="cfdup" type="checkbox"> Use this confirmation number anyway. I have checked the sheet.</label></div>' +
      // Normal check-in is a deer at the door, so this stays out of the way. A deer carried over
      // from an existing cooler arrived days ago, and hours hung has to run from then.
      '<label class="choice"><input id="earlier" type="checkbox"> This deer was already in the cooler before today</label>' +
      '<div id="arrbox" hidden><label for="arr">Arrived at the cooler <span class="hint">hours hung is counted from here</span></label>' +
      '<input id="arr" type="datetime-local"></div>' +
      '<div id="addrbox" hidden><label for="ad1">Hunter mailing address <span class="hint">TFMV mails the donation check here</span></label><input id="ad1" type="text" autocomplete="street-address" placeholder="Street or PO box">' +
      '<div class="grid2"><div><label for="adt">Town</label><input id="adt" type="text" autocapitalize="words" autocorrect="off" spellcheck="false"></div><div><label for="ads">State</label><input id="ads" type="text" value="MA" maxlength="2" autocapitalize="characters"></div>' +
      '<div><label for="adz">ZIP</label><input id="adz" type="text" inputmode="numeric" maxlength="10"></div></div>' +
      /* A required field nobody can satisfy gets defeated, not obeyed: every donated row checked in
         before 4 November carries "Na, Na, MA 555555". A deer dropped off out of hours arrives
         without its hunter, so this will keep happening. Record the absence as a fact instead. */
      '<label class="choice"><input id="adna" type="checkbox"> No address to hand <span class="hint">Held on Patrick’s sheet or coming later. Leaves it blank and flags it on the payment list, rather than putting something made up on a check.</span></label>' +
      /* TFMV cannot pay a donating hunter until he has filed a W-9. Sending the link while he is
         standing at the counter beats chasing him for it in January. We send the link and nothing
         else — the completed form goes to TFMV, never to us, which matters more under a W-9 than it
         did under the W-4 this used to send: a W-9 exists to collect a taxpayer ID number. */
      /* The hunter's own word, at the counter (Joe, 10 November). Three things can take him off the
         W-9 chase — we emailed it, Blake already handled it, or he says it is done — and they are
         not the same fact. This one is the weakest evidence of the three, so the record says whose
         word it was rather than just that the form exists.
         Ticking it stops the email: sending a link to a man who has just said he filed the form is
         the app contradicting him. */
      '<div id="w9done"></div><div id="w9ask">' +   // v172: hidden for a hunter whose W-9 already went
      '<label class="choice"><input id="taxfiled" type="checkbox"> Hunter confirms their W-9 is filled and submitted to Tick Free MV <span class="hint">Takes them off the chase and records that they said so, at check-in. No form is emailed.</span></label>' +
      '<label class="choice"><input id="taxf" type="checkbox" checked> Email them the W-9 <span class="hint">A link to the form, copied to Tick Free MV. They fill it in and send it back to TFMV, not to us. Needs the email address above.</span></label></div></div>' +
      cutsHtml() +
      // Weighed at the door, hide and head on. Not the carcass weight, which is taken at the
      // hanging scale after skinning: two different numbers that must never be mistaken for each
      // other, so each says on its own label what it is.
      '<div class="grid2"><div><label for="iw">Weight (lb) <span class="hint">as it came in, hide and head on</span></label><input id="iw" type="number" inputmode="decimal" min="0" max="500" step="0.1"></div>' +
      '<div><label for="wa">Weighed as</label><select id="wa"><option value="Field dressed">Field dressed</option><option value="Not dressed">Not dressed</option></select></div></div>' +
      '<label class="choice"><input id="fd" type="checkbox"> Field dressed within 4 hours of the shot (or the air stayed below 37°F)</label>' +
      '<label class="choice"><input id="ddp" type="checkbox"> Taken under a deer damage permit (DDP)</label>' +
      '<p class="status">The deer hangs in the receiving cooler skin-on, head-on. It\'s skinned and the head removed inside MHU #1 when processing starts.</p>' +
      /* The cooler duty sits HERE, at the bottom just above the notes (Joe, 11 November). It was the
         first thing on the page, which pushed the first check-in question more than a screen down
         for the person with a hunter standing in front of them. Down here it is where the hands
         are when the deer has just been hung. It keeps its own button: squaring the cooler away
         and checking a deer in are two records. The board's "Open it" button scrolls to #cdwrap. */
      '<div id="cdwrap">' + todayList() + coolerDutyCard() + '</div>' +
      '<label for="nt">Notes</label><textarea id="nt"></textarea>' +
      /* The last step of a check-in (Joe, 14 November): a photo of the hunter's tag. Lost tag: the
         app draws the replacement record, and the phone photo is what gets taken. */
      '<div class="tagstep"><h3>Last step: the tag</h3>' +
        '<div id="pretag"></div>' +   // v141: the tag photo a hunter sent when he pre-registered
        '<div id="tagnormal"><p class="status">Photograph the hunter\u2019s tag on the deer, close enough to read.</p>' +
          camBtn('tagcam') + '<img id="tagprev" class="tagpic" alt="Tag photo" hidden></div>' +
        '<label class="choice" id="taglostrow"><input id="taglost" type="checkbox"> <span><b>Hunter lost their tag</b><br>' +
          '<span class="hint">The app makes a replacement tag record from this check-in and keeps it in place of the photo.</span></span></label>' +
        '<div id="lostbox" hidden>' +
          '<div id="prescr"></div>' +   // v141: his harvest report screenshot, beside the confirmation number
          '<p class="status">Photograph the hunter\u2019s phone showing his confirmed deer on the MassWildlife site.</p>' +
          camBtn('scrcam') + '<img id="scrprev" class="tagpic" alt="Hunter\u2019s phone" hidden>' +
          '<div class="status" style="margin-top:10px">The replacement tag record, as it will be kept:</div><img id="ltprev" class="tagpic" alt="Replacement tag record">' +
        '</div>' +
        '<label class="choice"><input id="nocam" type="checkbox"> The camera isn\u2019t working</label>' +
        '<div id="nocambox" hidden><label for="nocamwhy">Why is there no photo?</label><input id="nocamwhy" type="text">' +
          '<p class="status">The deer is checked in without one. Add it from the deer\u2019s card when you can.</p></div>' +
      '</div>' +
      '<div class="err" id="err"></div><button class="submit" id="save">Check in and print band</button>' +
      '<button class="btn ghost" id="away" style="width:100%">Turn this deer away instead</button><div id="awaybox"></div></div>');
    const v = id => document.getElementById(id).value.trim();
    /* Every deer: ID = the day it is CHECKED IN (MMDDYYYY) + a two-digit count for that day, e.g.
       0908202601. v148 (Joe, 26 November): it was built from the date of the shot, so a deer shot
       last night and checked in this morning took yesterday's number. A deer carried over from
       the cooler ("already in the cooler before today") takes the day it arrived. */
    const checkInDay = () => {
      const arr = document.getElementById('earlier').checked ? v('arr') : '';
      return /^\d{4}-\d{2}-\d{2}/.test(arr) ? arr.slice(0, 10) : isoDate(new Date());
    };
    const genId = () => {
      if (intakeFin) return band(intakeFin.Band);   // v163: its band is already on the deer
      const [y, m, d] = checkInDay().split('-'), pre = m + d + y;
      const used = deerList().map(x => band(x.Band)).concat(st.outbox.map(x => band((x.fields || {}).band)))
        .filter(x => x.length === 10 && x.indexOf(pre) === 0).map(x => parseInt(x.slice(8), 10) || 0);
      return pre + ('0' + (Math.max(0, ...used) + 1)).slice(-2);
    };
    /* The skull question only arises where the head is going to come off. A hang-only deer is
       never skinned here — it goes back to the hunter whole, antlers and all — so asking would
       invite a "No" that could get a rack binned that was never ours to bin. */
    /* v147: asked of a donated buck again. The v146 rule was wrong (Joe, 25 November). */
    const typeNow = () => (document.querySelector('input[name=type]:checked') || {}).value || '';
    const skullAsked = () => v('deer') === 'Antlered buck' && typeNow() !== 'Cold storage';
    /* v146: the free permit's license year. Donated, and checked in or shot on a day inside the
       shotgun season the backend sends (both days count). No season sent, no question. */
    const inShotgun = iso => { const g = S().shotgun; return !!(g && g.from && g.to && iso && iso >= g.from && iso <= g.to); };
    const pyAsked = () => typeNow() === 'Donated' && (inShotgun(isoDate(new Date())) || inShotgun(v('sd')));
    /* v128: every hunter is asked, whatever the deer is here for (it was private deer and kept skulls only). */
    const syncTxt = () => {
      const box = document.getElementById('txtbox'); if (!box) return;
      box.hidden = false;
    };
    const syncSkull = () => {
      const show = skullAsked();
      document.getElementById('ptsbox').hidden = v('deer') !== 'Antlered buck';
      document.getElementById('skullbox').hidden = !show;
      // Changing away clears the answer, so it cannot be saved against a doe because somebody
      // picked the wrong line and then corrected it.
      if (!show) document.querySelectorAll('input[name=skull]').forEach(r => { r.checked = false; });
      // v146: the permit year comes and goes.
      const pb = document.getElementById('pybox');
      if (pb) { pb.hidden = !pyAsked(); if (pb.hidden) document.getElementById('py').value = ''; }
      const sv = document.getElementById('save');
      if (sv) sv.textContent = intakeFin ? 'Finish check-in' : show ? 'Check in and print 2 bands' : 'Check in and print band';
      syncTxt();
    };
    document.querySelectorAll('input[name=skull]').forEach(r => r.addEventListener('change', syncTxt));
    elOr('deer').onchange = syncSkull;
    /* ---- pre-checked drop-offs (v106) ----
       What a hunter typed on the public form, for intake to check rather than retype. A tap fills
       empty and filled fields alike, because the hunter is standing there to correct it; nothing is
       saved until Check in is pressed. */
    let precheckRef = '';
    const setVal = (id, val) => { const el = document.getElementById(id); if (!el || val == null || val === '') return;
      el.value = val; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); };
    const setCheck = (sel, on) => { const el = document.querySelector(sel); if (!el || el.checked === !!on) return;
      el.checked = !!on; el.dispatchEvent(new Event('change', { bubbles: true })); };
    /* v141 (backend 128; Joe, 23 November). A hunter can now send a photo of his tag, or say he has
       none and send his harvest report, when he pre-registers. Neither is taken on trust: his tag
       photo becomes the deer's only when somebody ticks that the tag on the deer matches it, and
       his screenshot stands in for the phone photo only when the confirmation number is ticked
       as matching. Otherwise the step is exactly what it was. */
    let preTag = null;
    const preImg = async (ref, kind) => {
      try { const o = await call({ action: 'precheckimg', ref: ref, kind: kind }); return o && o.data ? 'data:' + (o.mime || 'image/jpeg') + ';base64,' + o.data : ''; }
      catch (e) { return ''; }
    };
    const showPreTag = async p => {
      const mine = preTag = { ref: p.ref, way: p.tag || 'door', tagData: '', scrData: '' };
      const box = document.getElementById('pretag'), sbox = document.getElementById('prescr');
      if (!box || !sbox) return;
      box.innerHTML = ''; sbox.innerHTML = '';
      const still = () => preTag === mine && !!document.getElementById('pretag');
      if (p.tag === 'none') setCheck('#taglost', true);   // no tag: the lost-tag record, drawn from this form as it always is
      if (p.tag === 'photo') {
        box.innerHTML = '<p class="status">' + (p.hasTagPhoto ? 'Loading the photo the hunter sent\u2026' : '') + '</p>';
        mine.tagData = p.hasTagPhoto ? await preImg(p.ref, 'tag') : '';
        if (!still()) return;
        box.innerHTML = mine.tagData
          ? '<div class="note ok">The hunter sent this photo of his tag when he pre-registered. Hold it against the tag on the deer.</div>' +
            '<img id="pretagimg" class="tagpic" alt="The tag photo the hunter sent" src="' + mine.tagData + '">' +
            '<label class="choice"><input id="pretagok" type="checkbox"> <span><b>Tag on the deer matches the photo</b><br>' +
            '<span class="hint">Ticked, his photo is kept as the tag photo. If it does not match, leave this and take a new photo below.</span></span></label>'
          : '<div class="note warn" id="pretagnone">The hunter ' + (p.hasTagPhoto ? 'sent a tag photo, but it could not be loaded' : 'meant to send a tag photo, but none arrived') + '. Take the tag photo as usual.</div>';
      }
      if (p.hasScreenshot) {
        mine.scrData = await preImg(p.ref, 'screen');
        if (!still()) return;
      }
      if (p.tag === 'none') {
        const cfNow = () => (document.getElementById('cf') || {}).value || 'none entered';
        sbox.innerHTML = mine.scrData
          ? '<div class="note ok">The hunter said he has no tag and sent this screenshot of his harvest report.</div>' +
            '<img id="prescrimg" class="tagpic" alt="The harvest report screenshot the hunter sent" src="' + mine.scrData + '">' +
            '<div class="status" style="margin-top:8px">Confirmation number on this check-in: <b id="prescrcf">' + esc(cfNow()) + '</b></div>' +
            '<label class="choice"><input id="prescrok" type="checkbox"> <span><b>Confirmation matches the screenshot</b><br>' +
            '<span class="hint">Ticked, his screenshot is kept and there is no need to photograph his phone. If it does not match, photograph his phone below.</span></span></label>'
          : '<div class="note warn" id="prescrnone">The hunter said he has no tag' + (p.hasScreenshot ? ', but his screenshot could not be loaded' : ' and sent no screenshot') + '. Photograph his phone showing the confirmed deer.</div>';
        const cf = document.getElementById('cf');
        if (cf && mine.scrData) cf.addEventListener('input', () => { const e = document.getElementById('prescrcf'); if (e) e.textContent = cfNow(); });
      } else if (mine.scrData) {
        box.insertAdjacentHTML('beforeend', '<div class="status" style="margin-top:10px">He also sent a screenshot of his harvest report. It is kept with the deer.</div>' +
          '<img id="prescrimg" class="tagpic" alt="The harvest report screenshot the hunter sent" src="' + mine.scrData + '">');
      }
    };
    const fillFromPrecheck = p => {
      setCheck('input[name="iap"][value="No"]', true);
      setCheck('input[name="type"][value="' + p.type + '"]', true);
      setVal('deer', p.deer);
      if (p.deer === 'Antlered buck') { setVal('pts', p.points); if (p.skull) setCheck('input[name=skull][value="' + p.skull + '"]', true); }
      setVal('fn', p.firstName); setVal('ln', p.lastName); setVal('lic', String(p.customerId || '').replace(/^'/, ''));
      /* v169: an ID the backend filled in from our records, not one he typed. */
      { const lf = document.getElementById('licfrom'); if (lf) lf.innerHTML = /Customer ID/.test(p.fromRoster || '') && p.customerId
          ? '<div class="note warn" data-licfrom>Customer ID <b>' + esc(String(p.customerId).replace(/^'/, '')) + '</b> was filled in from our records, not by the hunter. Check it against the license.</div>' : ''; }
      setVal('ph', p.phone); setVal('hem', p.email);
      if (p.noConfirmation) setCheck('#cfna', true); else { setCheck('#cfna', false); setVal('cf', p.confirmation); }
      setVal('sd', p.shotDate); setVal('htown', p.townOfHarvest); setVal('tw', p.takenWith);
      /* v146: the license year he chose when he pre-registered, for staff to confirm or change.
         Set after the type and the shot date, which decide whether the question is there at all. */
      syncSkull();
      { const pyEl = document.getElementById('py'); if (pyEl && !document.getElementById('pybox').hidden) pyEl.value = p.permitYear || ''; }
      if (p.type === 'Donated' && p.address) {
        const a = splitAddress(p.address);
        if (a) { setVal('ad1', a.street); setVal('adt', a.town); setVal('ads', a.state); setVal('adz', a.zip); } else setVal('ad1', p.address);
      }
      setCheck('#fd', p.dressed4h);
      if (p.type === 'Private') {   // v107: the cut sheet he filled in online
        const cc = p.cutChoices || {};
        CUTS.forEach((c, i) => { const el = document.getElementById('cut' + i), x = cc[c[0]];
          if (el) el.value = x && x !== 'Ground' && c[1].indexOf(x) >= 0 ? x : ''; });
        setCheck('#pork', !!p.porkFat);
      }
      if (p.notes) { const nt = document.getElementById('nt'); if (nt && nt.value.indexOf(p.notes) < 0) nt.value = (nt.value ? nt.value + ' ' : '') + 'Hunter wrote: ' + p.notes; }
      precheckRef = p.ref;
      showId();
      showPreTag(p);
      // v172: what he left blank online (the customer ID above all) is filled from our records.
      try { suggestHunters(); } catch (e) {}
    };
    const drawPrechecks = list => {
      const box = document.getElementById('prebox'); if (!box) return;
      if (!list || !list.length) { box.innerHTML = ''; return; }
      box.innerHTML = '<div class="card"><label>Pre-registered online <span class="hint">hunters who filled in the drop-off form. Tap one to fill the form, then check the tag and the deer.</span></label>' +
        list.map(p => '<div class="prerow" style="display:flex;gap:8px;align-items:center;margin-top:8px">' +
          '<button class="btn alt" style="flex:1;text-align:left" data-pre="' + esc(p.ref) + '"><b>' + esc(p.firstName + ' ' + p.lastName) + '</b> · ' +
            esc(p.deer) + ' · ' + esc(String(p.type).toLowerCase()) + (p.cuts ? ' · cut sheet filled' : '') +
            (p.tag === 'photo' ? (p.hasTagPhoto ? ' · tag photo sent' : ' · tag photo did not arrive') : p.tag === 'none' ? ' · no tag' + (p.hasScreenshot ? ', screenshot sent' : '') : '') +
            ' · code ' + esc(p.ref) + (p.comingAt ? ' · ' + esc(p.comingAt) : '') + '</button>' +
          '<button class="btn ghost" data-predel="' + esc(p.ref) + '">Clear</button></div>').join('') +
        '<div id="prenote"></div></div>';
      box.querySelectorAll('[data-pre]').forEach(b => b.onclick = () => {
        const p = list.find(x => x.ref === b.dataset.pre); if (!p) return;
        fillFromPrecheck(p);
        document.getElementById('prenote').innerHTML = '<div class="note ok">Filled from <b>' + esc(p.firstName + ' ' + p.lastName) +
          '</b>\u2019s form (code ' + esc(p.ref) + ').' + (p.cuts ? ' His cuts are filled in too: go over them with him.' : '') + ' Check the tag and the deer, then take the tag photo and check it in.</div>';
      });
      box.querySelectorAll('[data-predel]').forEach(b => b.onclick = async () => {
        if (b.dataset.armed !== '1') { b.dataset.armed = '1'; b.textContent = 'Tap again to clear'; return; }
        try { const out = await call({ action: 'precheckdismiss', ref: b.dataset.predel }); if (precheckRef === b.dataset.predel) { precheckRef = ''; preTag = null; ['pretag', 'prescr'].forEach(id => { const e = document.getElementById(id); if (e) e.innerHTML = ''; }); }
          drawPrechecks(out.prechecks); }
        catch (e) { toast(e.offline ? 'Clearing it needs signal.' : e.message); }
      });
    };
    if (atDoor() && !isViewer()) call({ action: 'prechecks' }).then(out => drawPrechecks(out.prechecks)).catch(() => {});
    /* ---- the tag step (v105) ---- */
    tagCss();
    let tagShot = '', scrShot = '';
    const lostFields = b => ({
      band: b, name: (v('fn') + ' ' + v('ln')).trim(), customerId: v('lic').replace(/\D/g, ''),
      confirmation: v('cf') || ((document.getElementById('cfna') || {}).checked ? 'Hunter unable to obtain' : ''),
      shotDate: v('sd') ? new Date(v('sd') + 'T12:00:00').toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' }) : '',
      town: v('htown'), deer: v('deer'), points: v('deer') === 'Antlered buck' ? v('pts') : '', takenWith: v('tw'),
      checkedIn: new Date().toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }),
      by: ((st.staff && st.staff.name) || '') + ' (' + (st.number || '') + ')',
    });
    const isLost = () => document.getElementById('taglost').checked && !(document.getElementById('tribal') || {}).checked;
    const drawLost = () => { if (isLost()) document.getElementById('ltprev').src = lostTagImage(lostFields(genId() || 'not yet given')); };
    const syncLost = () => {
      const tr = !!(document.getElementById('tribal') || {}).checked;
      document.getElementById('taglostrow').hidden = tr;
      document.getElementById('htownbox').hidden = tr;   // a tribal deer has its own town field
      document.getElementById('lostbox').hidden = !isLost();
      document.getElementById('tagnormal').hidden = isLost();
      drawLost();
    };
    const wireCam = (id, prev, set) => onCam(id, async file => {
      try { const data = await shrinkPhoto(file); set(data); const im = document.getElementById(prev); im.src = data; im.hidden = false; document.getElementById('err').textContent = ''; }
      catch (x) { document.getElementById('err').textContent = x.message; }
    });
    wireCam('tagcam', 'tagprev', x => { tagShot = x; });
    wireCam('scrcam', 'scrprev', x => { scrShot = x; });
    elOr('taglost').onchange = syncLost;
    { const tr = document.getElementById('tribal'); if (tr) tr.addEventListener('change', syncLost); }
    elOr('nocam').onchange = () => { document.getElementById('nocambox').hidden = !document.getElementById('nocam').checked; };
    ['fn', 'ln', 'lic', 'cf', 'cfna', 'sd', 'deer', 'pts', 'tw', 'htown'].forEach(id => {
      const el = document.getElementById(id); if (!el) return;
      el.addEventListener('input', drawLost); el.addEventListener('change', drawLost);
    });
    if (!document.getElementById('mrow-css')) { const c = document.createElement('style'); c.id = 'mrow-css';
      c.textContent = '.mrow{width:100%;table-layout:fixed;border-collapse:collapse;margin:10px 0;font-size:15px}.mrow th{text-align:left;font-weight:600;font-size:14px;color:var(--muted);padding:7px 8px 7px 0;width:45%;vertical-align:top;white-space:normal}.mrow td{padding:7px 0;border-bottom:1px solid var(--line);text-align:left;white-space:normal;overflow-wrap:anywhere}.mrow th{border-bottom:1px solid var(--line)}';
      document.head.appendChild(c); }
    const iapNow = () => (document.querySelector('input[name=iap]:checked') || {}).value;
    const showId = () => { document.getElementById('genid').textContent = genId(); };

    /* A hunter the log has already seen fills himself in once his name is typed: customer ID,
       phone, email and mailing address, straight into the fields, no tap.

       It used to wait for a tap on a suggestion, on the reasoning that a wrong ID filled quietly is
       worse than one typed. Three weeks of check-ins says otherwise — Joe, 6 November: not one of
       them filled anything, because the suggestion sat below the fold under the shot date and
       nobody tapped what they never saw. A safeguard nobody reaches is not a safeguard. Gabe
       Bellabuono has been through this door seven times and his eight-digit ID has been typed in
       from a phone screen seven times.

       v123 (Joe, 20 November). It filled from the first name alone, surname included, so a new
       hunter called Josh became the Josh already in the log; and because the surname was one of
       the fields it had filled, typing a different one cleared it and it was filled straight
       back. The only way out was to misspell the first name. So now:
         - nothing is filled, or offered, until BOTH names have something in them;
         - it fills by itself only when the first and last name typed are exactly a hunter in the
           log. A part-typed name that matches is offered as a tap, as two matches always were;
         - the two name fields are never filled in and never cleared, except by tapping a name;
         - a filled field the counter then types in is theirs: it is not cleared or refilled;
         - "Not them" stays said, until the name is changed.

       What is kept: it only fills a field that is empty, it never touches the confirmation number,
       the date, the deer or the weights, it says in plain words whose record it came from, one tap
       takes it all back out, and a hunter carrying two different customer IDs in the log still
       fills no ID — that is the one case where the log does not know the answer. */
    let autoFrom = null, autoIds = [], notThem = '';
    const FILLS = ['lic', 'ph', 'hem', 'ad1', 'adt', 'ads', 'adz'];
    const lower = x => String(x || '').trim().toLowerCase();
    const isTyped = h => lower(h.first) === lower(v('fn')) && lower(h.last) === lower(v('ln'));
    loadHunters().then(() => suggestHunters());

    function clearAuto() {
      autoIds.forEach(id => { const el = document.getElementById(id); if (el) el.value = id === 'ads' ? 'MA' : ''; });
      autoIds = []; autoFrom = null;
      { const ne = document.getElementById('noemail'); if (ne) ne.hidden = true; }   // v176
      w9For(null);   // v172
    }
    /* v172 (backend 149): a hunter whose W-9 already went is not asked again. */
    function w9For(h) {
      const ask = document.getElementById('w9ask'), done = document.getElementById('w9done');
      if (!ask || !done) return;
      const w = h && h.w9;
      const tfl = document.getElementById('taxfiled'), tfe = document.getElementById('taxf');
      if (w) {
        ask.hidden = true; if (tfl) tfl.checked = false; if (tfe) { tfe.checked = false; tfe.disabled = false; }
        done.innerHTML = '<div class="note ok" data-w9done>W-9 already ' + (/said|filed/i.test(w.by || '') ? 'confirmed filed' : 'sent') + ' for <b>' + esc(h.name) + '</b>' +
          (w.on ? ' on ' + esc(w.on) : '') + '. Not asked again.</div>';
      } else if (ask.hidden) {
        ask.hidden = false; done.innerHTML = '';
        if (tfl) tfl.checked = false; if (tfe) { tfe.disabled = false; tfe.checked = true; const lab = tfe.closest('.choice'); if (lab) lab.style.opacity = ''; }
      }
    }
    // Fills blanks only. A field the counter typed into is theirs, and one we filled earlier is
    // ours to correct, until they type in it.
    function put(id, val) {
      const el = document.getElementById(id);
      if (!el || !val) return;
      if (el.value.trim() && autoIds.indexOf(id) < 0) return;
      el.value = val;
      if (autoIds.indexOf(id) < 0) autoIds.push(id);
    }
    // Typing in a field we filled makes it the counter's: clearAuto() leaves it alone from then on.
    FILLS.forEach(id => { const el = document.getElementById(id); if (el) el.addEventListener('input', () => { autoIds = autoIds.filter(x => x !== id); }); });
    function fillFrom(h, names) {
      const split = (h.otherIds || []).length;          // two IDs on file: the log is not sure, so nor are we
      // The names only when somebody tapped this hunter, and never as fields of ours to clear.
      if (names) { const f = document.getElementById('fn'), l = document.getElementById('ln'); if (f && h.first) f.value = h.first; if (l && h.last) l.value = h.last; }
      if (!split) put('lic', h.id);
      put('ph', phoneShow(h.phone)); put('hem', h.email);   // v177: in the one format
      { const ne = document.getElementById('noemail'), hm = document.getElementById('hem'); if (ne) ne.hidden = !!String(h.email || '').trim() || !!(hm && hm.value.trim()); }   // v176: none of his records has one
      const a = splitAddress(h.address);
      if (a) { put('ad1', a.street); put('adt', a.town); put('ads', a.state); put('adz', a.zip); }
      autoFrom = h;
      w9For(h);   // v172
      return split;
    }
    const filledNote = (h, split) => (split ? '' : conflictHtml(h)) +
      '<div class="note ok"><b>' + esc(h.name) + '</b> — filled in from ' +
      (h.lastSeen ? 'the check-in on ' + esc(h.lastSeen) : 'the last check-in') + '. ' +
      h.deer + (h.deer === 1 ? ' deer' : ' deer') + ' through here. ' +
      'Check the customer ID against their license before you save. Anything filled in can be changed.' +
      '<button class="plain" id="hundo" style="margin-top:6px">Not them — clear it</button></div>' +
      (split ? conflictHtml(h) : '');

    function suggestHunters() {
      const box = document.getElementById('hbox');
      if (!box) return;
      // What we filled from a hunter whose name is no longer the one typed goes back out first, so
      // a wrong ID cannot survive the name being changed. The name fields themselves are not ours.
      if (autoFrom && !isTyped(autoFrom)) clearAuto();
      if (notThem && notThem !== lower(v('fn')) + '|' + lower(v('ln'))) notThem = '';
      licWarn();
      const typedPh = autoIds.indexOf('ph') < 0 ? v('ph') : '', typedLic = autoIds.indexOf('lic') < 0 ? v('lic') : '';
      if (!v('fn').trim() && !v('ln').trim() && digitsOf(typedPh).length < 4 && digitsOf(typedLic).length < 3) { box.innerHTML = ''; return; }
      // v169: by phone, customer ID and name (with variants), not only by a name typed from its start.
      const hits = hunterSearch({ first: v('fn'), last: v('ln'), phone: typedPh, lic: typedLic });
      if (!hits.length) { box.innerHTML = ''; return; }
      const undo = h => { const u = document.getElementById('hundo'); if (u) u.onclick = () => { clearAuto(); notThem = lower(h.first) + '|' + lower(h.last); suggestHunters(); }; };

      if (autoFrom) { box.innerHTML = filledNote(autoFrom, (autoFrom.otherIds || []).length); undo(autoFrom); return; }
      const exact = hits.filter(isTyped);
      // v172: the phone or ID may have found him first (why 'phone'); what stops it is another hunter's name.
      if (exact.length === 1 && !hits.some(h => h.why === 'name' && !isTyped(h)) && !notThem) {
        const h = exact[0], split = fillFrom(h);
        box.innerHTML = filledNote(h, split); undo(h);
        return;
      }

      // Part of a name, more than one hunter, a phone or an ID, or "not them": it stays a tap.
      box.innerHTML = '<p class="status">' + (notThem ? 'Not filled in. Tap if it is them after all:' : hits.length > 1 ? 'More than one hunter matches — tap the right one:' : 'Been here before? Tap to fill in:') + '</p>' +
        hits.map(hunterRowHtml).join('');
      box.querySelectorAll('[data-h]').forEach(b => b.onclick = () => {
        const h = hits[+b.dataset.h];
        notThem = '';
        const split = fillFrom(h, true);
        box.innerHTML = filledNote(h, split); undo(h);
        licWarn();
      });
    }
    /* v169: a customer ID typed by hand that is on file for somebody else. */
    function licWarn() {
      const id = digitsOf(v('lic')), w = document.getElementById('licwarn');
      if (!w) return;
      if (id.length < 5) { w.innerHTML = ''; return; }
      const own = (st.hunters.list || []).filter(h => [h.id].concat(h.otherIds || []).indexOf(id) >= 0);
      const typed = nkF(v('fn')) + '|' + nkL(v('ln'));
      const others = own.filter(h => !(h.names || [h.name]).some(nm => { const [a, b] = split2(nm); return nkF(a) + '|' + nkL(b) === typed; }));
      w.innerHTML = others.length && (v('fn').trim() || v('ln').trim()) ? '<div class="note bad" id="licother">Customer ID <b>' + esc(id) + '</b> is on file for <b>' +
        esc(others.map(h => h.name).join(', ')) + '</b>. Check the hunter’s license before you save.</div>' : '';
    }
    ['fn', 'ln', 'ph', 'lic'].forEach(id => { const el = document.getElementById(id); if (el) el.addEventListener('input', suggestHunters); });
    document.querySelectorAll('input[name=iap]').forEach(r => r.onchange = showId);
    elOr('sd').onchange = () => { showId(); syncSkull(); };   // v146: the shot date can put a donated deer inside the shotgun season
    skfWire();   // v176
    // Revealed only when asked for, and pre-filled with the shot date so a backfill is one tap and
    // a time rather than a whole date typed in again.
    /* The cooler duty sits at the top of this screen and is rebuilt with it, so it is wired here
       rather than once at start-up. */
    wireCoolerDuty();

    /* The tribal tick hides the two state fields rather than leaving them on screen to be filled
       in with something that does not exist. Their values are cleared, so a tick made after the
       boxes were typed into cannot leave a stale number on the row. */
    const trb = document.getElementById('tribal');
    if (trb) trb.onchange = () => {
      const on = trb.checked;
      const show = (id, vis) => { const el = document.getElementById(id); if (el) el.hidden = !vis; };
      show('tribalbox', on); show('licbox', !on); show('cfbox', !on);
      if (on) { const l = document.getElementById('lic'), c = document.getElementById('cf'), n = document.getElementById('cfna');
                if (l) l.value = ''; if (c) { c.value = ''; c.disabled = false; } if (n) n.checked = false; }
      else { const t = document.getElementById('ttag'); if (t) t.value = ''; }
    };
    // No number to be had: the box is cleared and greyed, so nothing half-typed goes on the record.
    const cfna = document.getElementById('cfna');
    // v154: the line to say to the hunter shows while the box is ticked.
    { const tellNow = () => { const t = document.getElementById('cftell'); if (t && cfna) t.hidden = !cfna.checked;
        const nm = document.getElementById('nomobrow'); if (nm && cfna) { nm.hidden = !cfna.checked; if (!cfna.checked) { const x = document.getElementById('nomob'); if (x) x.checked = false; } } };   // v166
      if (cfna) { cfna.addEventListener('change', tellNow); cfna.addEventListener('click', tellNow); } tellNow(); }
    if (cfna) cfna.onchange = () => {
      const c = document.getElementById('cf');
      if (c) { if (cfna.checked) c.value = ''; c.disabled = cfna.checked; }
    };
    $app.querySelectorAll('#todaylist details.drop').forEach(x => x.addEventListener('toggle', () => {
      if (x.open) boardOpen.add(x.dataset.drop); else boardOpen.delete(x.dataset.drop);
    }));
    elOr('earlier').onchange = e => {
      const box = document.getElementById('arrbox'), arr = document.getElementById('arr');
      box.hidden = !e.target.checked;
      if (e.target.checked && !arr.value) arr.value = (v('sd') || isoDate(now)) + 'T12:00';
      showId();   // v148: the band number follows the day the deer arrived
    };
    elOr('arr').onchange = showId;
    showId();   // v148: nothing to wait for now that the number does not come from the date of the shot
    /* The two W-9 tickboxes are alternatives, so the screen says so rather than leaving somebody to
       work out that a man who has filed the form does not also need a link to it. */
    const tfl = document.getElementById('taxfiled'), tfe = document.getElementById('taxf');
    if (tfl && tfe) tfl.onchange = () => {
      tfe.disabled = tfl.checked;
      if (tfl.checked) tfe.checked = false; else tfe.checked = true;
      const lab = tfe.closest('.choice');
      if (lab) lab.style.opacity = tfl.checked ? '0.5' : '';
    };
    /* Custom processing is settled at the door from 6 November. The deer is still taken either
       way — a hunter is never turned round over money — but it hangs rather than going on the
       bench, and that is said here, in front of them, rather than discovered later. */
    function showPrivBox() {
      const pb = document.getElementById('privbox');
      if (!pb) return;
      const overWas = !!(document.getElementById('privover') || {}).checked;
      const pork = document.getElementById('pork');
      const price = Number(nz(s.privatePrice, 300)) + ((pork && pork.checked) ? Number(nz(s.porkAddOn, 20)) : 0);
      const keep = (document.getElementById('ppay') || {}).value || '';
      pb.innerHTML =
        (S().privateOpen === false
          ? '<div class="note bad"><b>Private processing is paused.</b> Only take this deer if you mean to.</div>' +
            '<label class="choice"><input id="privover" type="checkbox"' + (overWas ? ' checked' : '') + '> <span><b>Manager override:</b> take this private deer while paused. It goes on the record with your number.</span></label>'
          : '') +
        '<div class="note warn" style="font-size:17px"><b>$' + price + ' for custom processing</b>' +
        ((pork && pork.checked) ? ', including the pork fat add-on' : '') +
        '. <b>Due before it is cut.</b> We will still take the deer and hang it, but it does not go ' +
        'on the bench until it is paid — and the deer that have paid go first.</div>' +
        '<label for="ppay">Paying now?</label><select id="ppay">' +
        '<option value="">Not yet — due before processing starts</option>' +
        (s.payMethods || ['Cash', 'Card (Square)', 'Check']).map(x =>
          '<option' + ('Paying now — ' + x === keep ? ' selected' : '') + '>Paying now — ' + esc(x) + '</option>').join('') +
        '</select>' +
        '<p class="status">On the card reader: choose Card (Square) here to write it down, or open the ' +
        'deer straight after and tap <b>Take $' + price + '</b> to hand the amount to Square itself.</p>';
      if (keep) pb.querySelector('#ppay').value = keep;
    }
    document.querySelectorAll('input[name=type]').forEach(r => r.onchange = () => {
      const t = (document.querySelector('input[name=type]:checked') || {}).value;
      document.getElementById('porkbox').hidden = t !== 'Private';
      document.getElementById('addrbox').hidden = t !== 'Donated';
      document.getElementById('cutbox').hidden = t !== 'Private';
      const fb = document.getElementById('feebox');
      fb.hidden = t !== 'Cold storage';
      const pb = document.getElementById('privbox');
      pb.hidden = t !== 'Private';
      if (t === 'Private') showPrivBox();
      if (t === 'Cold storage') checkFee();
      syncSkull();
    });
    // The add-on moves the price, so the figure the hunter is being quoted has to move with it.
    { const pk = document.getElementById('pork'); if (pk) pk.onchange = showPrivBox; }
    /* Two things to settle at the counter before a hang-only deer is taken, and they are separate
       questions. Is there room for it at all — donated and private deer come first, and above the
       squeeze this one does not come in at all. And what does the hunter owe, which is nothing if
       they have donated this season. Both are checked live, so whoever is on the door says a
       number rather than a guess. */
    let feeState = null;
    async function checkFee() {
      const fb = document.getElementById('feebox');
      const s = S();
      fb.innerHTML = '<p class="status">Checking the cooler…</p>';
      try {
        const out = await call({ action: 'coldgate' });
        feeState = out;
        const gate = gateWarn(out);   // v170: a warning, never a refusal
        const forfeitAt = (s.coldDays || 7) + (s.coldForfeitDays || 7);
        const late = out.open === false;
        /* Charging is held until the TFMV agreement is reached (Joe, 9 Nov). While it is, nothing
           about money appears on this screen at all: no price, no call-out, no "paying now". A
           number quoted and then not taken is worse than no number, and the person at the door
           should not have to explain a charge nobody is collecting. The collection deadline and
           the forfeiture term stay, because those are not about the money. */
        fb.innerHTML = gate +
          (s.coldCharging
            ? '<div class="note"><b>$' + (nz(s.coldFee, 50)) + '</b> covers ' + (s.coldDays || 7) + ' days, then $' +
              (nz(s.coldWeekFee, 50)) + ' a week. They get a text on day ' + (s.coldRemindDays || 5) +
              ' to collect within 48 hours. <b>Free if they donate a deer this season.</b></div>'
            : '<div class="note ok"><b>No charge for cold storage at the moment.</b> Tell them it is free for now. ' +
              'They still get a text on day ' + (s.coldRemindDays || 5) + ' to collect within 48 hours, and the ' +
              'deer still has to come out of the cooler.</div>') +
          (s.coldCharging && late && s.coldPassCallout
            ? '<div class="note warn"><b>Outside posted hours, so the $' + (nz(s.coldCalloutCharge, nz(s.calloutFee, 50))) +   // v182: the hunter's own figure
              ' call-out is added</b> — somebody came in specially for this deer. Check the box below if it was not a special trip.' +
              '<label class="choice"><input type="checkbox" id="nocallout"> <span>Not a call-out — we were here anyway</span></label></div>'
            : '') +
          /* Payment is DUE at collection, not now. "Bill it and chase them" was the wrong frame:
             it made an unpaid deer sound like a debt going bad on the day it arrived, when in
             fact nothing is late until they come back for it. They may pay early if they want to. */
          (s.coldCharging
            ? '<label for="feemethod">Paying now? <span class="hint">Optional — it is due when they collect the deer</span></label>' +
              '<select id="feemethod">' +
              '<option value="">Due at collection</option>' +
              (s.payMethods || ['Cash', 'Card (Square)', 'Check']).map(x => '<option>Paying now — ' + esc(x) + '</option>').join('') +
              '</select>'
            : '') +
          '<p class="status">Say it out loud at the counter: uncollected after ' + forfeitAt +
          ' days and the deer is donated. It is on the drop-off slip and they have to agree to it, ' +
          'or it does not bind.</p>';
      } catch (e) {
        /* v164: "not taking cold storage" comes back as a refusal, which used to land here as
           "couldn't check the cooler". It is an answer: say it. */
        fb.innerHTML = '<p class="status">Couldn\'t check the cooler' + (e.offline ? ' (no signal)' : '') +
          '. Take the deer — the charge is raised automatically and the Deer Board shows it under Cold storage only.</p>';
        feeState = null;
      }
    }
    ['fn', 'ln', 'lic'].forEach(id => { const el = document.getElementById(id); if (el) el.onblur = () => {
      if (((document.querySelector('input[name=type]:checked') || {}).value) === 'Cold storage') checkFee(); }; });
    const err = m => { document.getElementById('err').textContent = m; };
    elOr('save').onclick = () => {
      const type = (document.querySelector('input[name=type]:checked') || {}).value;
      const iap = iapNow();
      /* v173 (Joe, 3 December): everything that is simply MISSING is found in one pass, marked, named
         at the top, and the screen goes to the first. The checks below are unchanged and still run:
         they catch what this does not (a number already used, a paused type, a weight that is wrong). */
      {
        const M = [], el = id => document.getElementById(id), val = id => { const e = el(id); return e ? String(e.value || '').trim() : ''; };
        const on = id => !!(el(id) || {}).checked, shown = e => !!e && e.offsetParent !== null;
        const radios = nm => Array.from(document.querySelectorAll('input[name=' + nm + ']')).map(r => r.closest('label')).filter(shown);
        const need = (cond, e, label, note, one) => { if (!cond) return; if (Array.isArray(e)) { e = e.filter(shown); if (e.length) M.push({ els: e, label: label, note: note, one: one }); } else if (shown(e)) M.push({ el: e, label: label, note: note }); };   // one: the sentence at the button when it is the only thing missing
        const tribalM = on('tribal'), noCfM = !tribalM && on('cfna'), noMobM = noCfM && on('nomob'), licM = tribalM ? '' : val('lic').replace(/\D/g, '');
        const ph10 = val('ph').replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '').length === 10, ptsM = parseInt(val('pts'), 10);
        const tagLostM = !tribalM && on('taglost'), noCamM = on('nocam'), preM = preTag && precheckRef && preTag.ref === precheckRef ? preTag : null;
        const preTagM = !!(preM && preM.tagData && on('pretagok')) && !tagLostM && !tagShot, preScrM = !!(preM && preM.scrData && on('prescrok'));
        need(!iap, radios('iap'), 'Island Access Program', 'Say whether it is an Island Access Program (IAP) deer.');
        need(!type, radios('type'), 'Donated, private or cold storage', 'Choose donated, private or cold storage only.');
        need(!val('deer'), el('deer'), 'Deer', 'Choose doe, button buck, sub-legal adult male or antlered buck.');
        need(val('deer') === 'Antlered buck' && !(ptsM >= 1 && ptsM <= 40), el('pts'), 'Points', 'Count the points 1 inch and longer and enter the number.');
        need(skullAsked() && !document.querySelector('input[name=skull]:checked'), radios('skull'), 'Skull and antlers', 'Ask him whether he wants the skull and antlers back.');
        need(!val('tw'), el('tw'), 'How it was taken', 'Say how the deer was taken.');
        need(!val('fn'), el('fn'), 'First name', 'Enter the hunter\u2019s first name.');
        need(!val('ln'), el('ln'), 'Last name', 'Enter the hunter\u2019s last name.');
        need(tribalM && !val('ttag'), el('ttag'), 'Tribal band number', 'Enter the tribal band number. It is the only number this deer has.');
        need(tribalM && type === 'Donated' && !val('thtown'), el('thtown'), 'Town of harvest', 'Which town was it taken in?');
        need(type === 'Donated' && !tribalM && !licM, el('lic'), 'Customer ID', 'Enter the hunter\u2019s MassWildlife customer ID. Martin needs it for donated deer.');
        need(!ph10 && (on('txtok') || (noCfM && type !== 'Cold storage' && !noMobM)), el('ph'), 'Hunter phone',
          on('txtok') ? 'He said yes to texts: enter his mobile number, or untick the box.' : 'No confirmation number: enter his mobile number. We text him for it; we do not phone hunters. If he has no mobile, tick "No mobile phone".');
        need(!!val('ph') && !ph10 && !(on('txtok') || (noCfM && type !== 'Cold storage' && !noMobM)), el('ph'), 'Hunter phone', PHONE_BAD + '.');   // v177: 10 digits, or blank
        need(!tribalM && !noCfM && !val('cf'), el('cf'), 'Confirmation number', 'Enter the MassWildlife confirmation number, or check "Hunter unable to obtain number".');
        need(!val('sd'), el('sd'), 'Date of the shot', 'Enter the date of the shot.');
        need(!tribalM && !val('htown'), el('htown'), 'Town', 'Which town was the deer taken in?');
        if (type === 'Donated' && !on('adna')) {
          const adNone = !val('ad1') && !val('adt') && !val('adz');   // no address at all is one thing missing, not three
          need(adNone, [el('ad1'), el('adt'), el('adz')], 'Mailing address', 'Enter the mailing address, or check "No address to hand".');
          need(!adNone && !val('ad1'), el('ad1'), 'Street', 'Enter the street of the mailing address, or check "No address to hand".');
          need(!adNone && !val('adt'), el('adt'), 'Town (address)', 'Enter the town.');
          need(!adNone && !val('adz'), el('adz'), 'ZIP', 'Enter the ZIP.');
        }
        need(type === 'Donated' && !!el('fd') && !on('fd'), [el('fd') && (el('fd').closest('label') || el('fd'))], 'Field dressed within 4 hours', 'Donated deer must be field dressed within 4 hours of the shot.');
        need(noCamM && !val('nocamwhy'), el('nocamwhy'), 'Why there is no photo', 'Say why there is no photo.');
        need(!noCamM && !tagLostM && !tagShot && !preTagM, [el('tagnormal')], 'Tag photo', preM && preM.tagData ? 'Tick that the tag matches the hunter\u2019s photo, or take a new photo of the tag.' : 'Take a photo of the hunter\u2019s tag. If the camera isn\u2019t working, tick that box and say why.',
          preM && preM.tagData ? 'Last step: tick that the tag on the deer matches the hunter\u2019s photo, or take a new photo of the tag.' : 'Last step: take a photo of the hunter\u2019s tag. If the camera isn\u2019t working, tick that box and say why.');
        need(!noCamM && tagLostM && !scrShot && !preScrM, [el('lostbox')], 'Photo of his phone', preM && preM.scrData ? 'Tick that the confirmation number matches the hunter\u2019s screenshot, or photograph his phone.' : 'Photograph the hunter\u2019s phone showing his confirmed deer.',
          preM && preM.scrData ? 'Tick that the confirmation number matches the hunter\u2019s screenshot, or photograph his phone.' : 'Take a photo of the hunter\u2019s phone showing his confirmed deer. If the camera isn\u2019t working, tick that box and say why.');
        if (M.length) { missShow(M, true); return err(M.length === 1 ? (M[0].one || M[0].note) : M.length + ' things are missing. They are marked, and named at the top.'); }
        missClear();
      }
      if (!iap) return err('Say whether it\'s an Island Access Program (IAP) deer.');
      if (!v('sd')) return err('Enter the date of the shot.');
      const b = genId();
      if (!intakeFin && deerList().some(d => band(d.Band) === b && d.Status !== 'Released')) { stopLocal('number', b, '', 'Band ' + b + ' is already in the cooler. A band number is one deer’s.'); return err('Band ' + b + ' is already in the cooler.'); }   // v174
      if (!type) return err('Choose donated, private or cold storage only.');
      const privPaused = type === 'Private' && S().privateOpen === false;
      if (privPaused && !isMgr() && !intakeFin) return err('Private processing is paused' + (S().privateNote ? ' (' + S().privateNote + ')' : '') + '. Offer donation or cold storage, or ask a manager to check it in.');
      if (privPaused && !intakeFin && !(document.getElementById('privover') || {}).checked) return err('Private processing is paused. Tick the manager override to take this one anyway.');
      if (!v('deer')) return err('Choose doe, button buck, sub-legal adult male or antlered buck.');
      const pts = parseInt(v('pts'), 10);
      if (v('deer') === 'Antlered buck' && !(pts >= 1 && pts <= 40)) return err('Count the points 1 inch and longer and enter the number.');
      const skullPick = (document.querySelector('input[name=skull]:checked') || {}).value;
      if (skullAsked() && !skullPick) {
        return err('Ask him whether he wants the skull and antlers back. Once the head goes out with the waste it is gone, so this one is not left blank.');
      }
      if (!v('fn') || !v('ln')) return err('Enter the hunter\'s first and last name.');
      /* v114 (Joe, 16 November): the backend refuses a weight over 500 lb, and it refuses the whole
         check-in with it. Caught here, a slipped digit is fixed while the form is still open. */
      if (!weightOk(v('iw'))) return err('Check the weight: ' + v('iw') + ' lb is not a deer. Type it again, or leave it blank.');
      const txtYes = !!(document.getElementById('txtok') || {}).checked;
      if (txtYes && String(v('ph')).replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '').length !== 10) return err('He said yes to texts: enter his mobile number, or untick the box.');
      if (String(v('ph')).trim() && !phoneOk(v('ph'))) return err(PHONE_BAD + '.');   // v177: 10 digits, or blank
      /* A tribal deer has no MassWildlife customer ID and no confirmation number: ticking the box
         hides and clears both. The two checks below used to demand them anyway, so a tribal deer
         could not be checked in with the box ticked at all (Joe, 11 November). What it must have
         instead is what the backend asks for: the tribal band number always, and the town of
         harvest on a donated one, because those are Martin's confirmation and last-name cells. */
      const tribal = !!(document.getElementById('tribal') || {}).checked;
      const lic = tribal ? '' : v('lic').replace(/\D/g, '');
      if (lic && (lic.length < 5 || lic.length > 8)) return err('The MassWildlife customer ID is 5 to 8 digits.');
      if (type === 'Donated' && !tribal && !lic) return err('Enter the hunter\'s MassWildlife customer ID. Martin needs it for donated deer.');
      if (tribal && !v('ttag').trim()) return err('Enter the tribal band number. It is the only number this deer has.');
      if (tribal && type === 'Donated' && !v('thtown').trim()) return err('Which town was it taken in? Martin reads the town as the last name on a tribal row.');
      const noAddr = (document.getElementById('adna') || {}).checked;
      if (type === 'Donated' && !noAddr && (!v('ad1') || !v('adt') || !v('adz'))) return err('Enter the hunter\'s mailing address (street, town and ZIP), or check "No address to hand". TFMV mails the donation check there.');
      if (!v('tw')) return err('Say how the deer was taken. It decides how hard the wound channel is trimmed.');
      const noCf = !tribal && !!(document.getElementById('cfna') || {}).checked;
      if (!tribal && !noCf && !v('cf')) return err('Enter the MassWildlife confirmation number, or check "Hunter unable to obtain number" if the state system would not give one.');
      /* v154: a deer with no confirmation number is asked for it by text, so it needs a mobile number. */
      const noMob = noCf && !!(document.getElementById('nomob') || {}).checked;   // v166
      if (noCf && type !== 'Cold storage' && !noMob && String(v('ph')).replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '').length !== 10) {
        return err('No confirmation number: enter his mobile number. We text him for it; we do not phone hunters. If he has no mobile, tick "No mobile phone".');
      }
      /* The confirmation number is the state's seal for one animal. Backfilling a season off another
         processor's sheet is where this goes wrong: a hunter's name appears several times, the first
         number under it gets used twice, and nobody finds out until packages have shipped under a
         duplicated seal. Caught here it costs five seconds. Caught later it costs a phone call to
         MassWildlife. The list includes check-ins still queued offline, so it holds without signal. */
      const cfv = v('cf').trim().toUpperCase();
      const cfdup = document.getElementById('cfdup'), cfbox = document.getElementById('cfdupbox');
      // Only when there is a number to compare: a blank one (a tribal deer) would "match" every
      // other deer on the board that has no confirmation number.
      const clash = cfv ? deerList().find(d => band(d.Band) !== b && String(d['MassWildlife confirmation'] || '').trim().toUpperCase() === cfv) : null;
      if (clash && !(cfdup && cfdup.checked)) {
        if (cfbox) cfbox.hidden = false;
        return err('Confirmation ' + v('cf') + ' is already on band ' + band(clash.Band) + ' (' +
          (clash['Hunter name'] || 'no name recorded') + '). A seal number belongs to one deer. Check the sheet \u2014 ' +
          'if this hunter brought in more than one, each has its own number.');
      }
      if (type === 'Donated' && !document.getElementById('fd').checked) return err('Donated deer must be field dressed within 4 hours of the shot.');
      /* The tag step. Required, with an escape: no photo means a reason, so a dead camera never
         stops the door (Joe, 14 November). A lost tag needs no camera for its record, only for the
         phone photo. */
      const tagLost = !tribal && document.getElementById('taglost').checked;
      const noCam = document.getElementById('nocam').checked, noCamWhy = v('nocamwhy');
      if (!tribal && !v('htown')) return err('Which town was the deer taken in? Choose it beside the date of the shot.');
      if (noCam && !noCamWhy) return err('Say why there is no photo, so whoever reads the record knows.');
      // v141: what the hunter sent counts only when it is this pre-registration's and its box is ticked.
      const preMine = preTag && precheckRef && preTag.ref === precheckRef ? preTag : null;
      const preTagOk = !!(preMine && preMine.tagData && (document.getElementById('pretagok') || {}).checked) && !tagLost && !tagShot;
      const preScrOk = !!(preMine && preMine.scrData && (document.getElementById('prescrok') || {}).checked);
      if (!noCam && !tagLost && !tagShot && !preTagOk) return err(preMine && preMine.tagData
        ? 'Last step: tick that the tag on the deer matches the hunter\u2019s photo, or take a new photo of the tag.'
        : 'Last step: take a photo of the hunter\u2019s tag. If the camera isn\u2019t working, tick that box and say why.');
      if (!noCam && tagLost && !scrShot && !preScrOk) return err(preMine && preMine.scrData
        ? 'Tick that the confirmation number matches the hunter\u2019s screenshot, or photograph his phone.'
        : 'Take a photo of the hunter\u2019s phone showing his confirmed deer. If the camera isn\u2019t working, tick that box and say why.');
      const noCall = document.getElementById('nocallout');
      const f = { band: b, completes: intakeFin ? b : undefined, iap: iap === 'Yes', type, deer: v('deer'), points: v('deer') === 'Antlered buck' ? pts : '', firstName: v('fn'), lastName: v('ln'), customerId: lic, hunterPhone: v('ph'), confirmation: tribal ? '' : v('cf'), takenWith: v('tw'), skinFirst: skfRead().on, skinFirstReason: skfRead().why,
        skull: skullAsked() ? skullPick === 'Yes' : undefined,
        permitYear: pyAsked() ? v('py') : undefined,                                  // v146: '' is "no answer", which is 2027
        textConsent: txtYes || undefined,
        textConsentV: txtYes ? 2 : undefined,                                          // v154: which wording he said yes to
        notCallout: !!(noCall && noCall.checked),
        cuts: type === 'Private' ? readCuts() : '',
        address: (type === 'Donated' && !noAddr) ? v('ad1') + ', ' + v('adt') + ', ' + (v('ads') || 'MA').toUpperCase() + ' ' + v('adz') : '',
        hunterEmail: v('hem').trim(),
        // No state numbers on a tribal deer; the tribe's own band number is the record.
        tribal: !!(document.getElementById('tribal') || {}).checked,
        tribalTag: (document.getElementById('tribal') || {}).checked ? v('ttag').trim() : '',
        // Martin's Last Name field on a tribal row (10 November).
        townOfHarvest: (document.getElementById('tribal') || {}).checked ? v('thtown').trim() : v('htown').trim(),
        precheckRef: precheckRef || undefined,
        precheckTagOk: preTagOk || undefined,   // v141: staff ticked that the tag on the deer matches the hunter's photo
        dropId: (intakeDrop && intakeDrop.id) || undefined,
        tagLost, noPhotoReason: noCam ? noCamWhy : '',
        // He told us at the counter that it is already filed. Donated only — nothing else is paid
        // by TFMV, so there is no form to have filed.
        taxFiled: type === 'Donated' && !!(document.getElementById('taxfiled') || {}).checked,
        // Only meaningful on a donated deer, if we have somewhere to send it, and if he has not
        // just said it is already done.
        sendTaxForm: type === 'Donated' && !!(document.getElementById('taxf') || {}).checked &&
          !(document.getElementById('taxfiled') || {}).checked &&
          /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v('hem').trim()),
        shotDate: v('sd'),
        arrived: document.getElementById('earlier').checked ? v('arr') : '',
        dressed4h: document.getElementById('fd').checked, ddp: document.getElementById('ddp').checked, skinned: false,
        notes: (v('nt') + (clash ? ' [confirmation also on band ' + band(clash.Band) + ', entered on purpose]' : '') +
          (noCf ? ' [no MassWildlife confirmation number at check-in: hunter unable to obtain one]' : '') +
          (noMob ? ' [no mobile phone]' : '')).trim(),   // v166
        intakeWeight: v('iw'), weighedAs: document.getElementById('wa').value,
        porkFat: type === 'Private' && !!document.getElementById('pork') && document.getElementById('pork').checked,
        privateOverride: privPaused || undefined };
      const inRow = { Band: b, Intake: stamp(), Type: type, Deer: f.deer, 'MassWildlife confirmation': f.confirmation,
        'Antler points': f.points, 'Hunter name': (f.firstName + ' ' + f.lastName).trim(),
        'Skull kept': f.skull === true ? 'Yes' : f.skull === false ? 'No' : '', 'Skin first': f.skinFirst ? 'Yes' : '', 'Skin first reason': f.skinFirstReason || '' };
      /* v169: the drop-off this deer closes. Named by the card it came from; otherwise worked out
         here (the pre-check code, his phone, his name), and asked when more than one could be his. */
      if (!intakeFin && !f.dropId) {
        const c = dropMatches(f);
        if (intakePick) { if (intakePick.ids.length) f.dropId = intakePick.ids[0]; else f.dropNone = true; intakePick = null; }
        else if (c.length === 1) f.dropId = c[0].id;
        else if (c.length > 1) { askDrop(c, 1, ids => { intakePick = { ids: ids }; document.getElementById('save').click(); }); return; }
      }
      queue('intake', f, (intakeFin ? 'Finish check-in ' : 'Check-in ') + b, intakeFin ? {} : { print: inRow });   // v116: kept so the band can be printed again if the server renumbers it
      if (f.dropId) dropGone([f.dropId]);
      if (tagLost) enqueuePhoto(b, 'tag', lostTagImage(lostFields(b)));
      else if (tagShot) enqueuePhoto(b, 'tag', tagShot);
      if (tagLost && scrShot) enqueuePhoto(b, 'screen', scrShot);
      /* The hunter roster is cached for six hours, which is fine for a hunter who was here last
         week and useless for the one standing in front of you with a second deer. A check-in is
         exactly the event that makes the cache wrong. Until v150 it was downloaded again right
         here, at the door, beside the check-in itself, Home and the tag photo. Now it is marked
         out of date, and the check-in form (the only thing that reads it) fetches it when it
         next opens, so the second deer's form still gets him. */
      st.hunters.at = 0;
      /* Paying is a separate transaction from the deer and is never a condition of taking it in.
         The charge is raised by the check-in itself, so an unpaid deer is a row on the Cold
         storage screen rather than an argument at the counter. This only fires when they paid
         there and then, and it is queued like everything else so a dead signal doesn't lose it. */
      const meth = document.getElementById('feemethod');
      if (type === 'Cold storage' && meth && meth.value) {
        // The option text carries the method after an em dash; send the method itself.
        queue('payfee', { band: b, method: meth.value.replace(/^.*—\s*/, '') }, 'Storage charge ' + b);
      }
      /* Queued behind the check-in, not with it, for the same reason the storage charge is: the
         deer and the money are two facts, and one of them failing must not take the other down. */
      const pmeth = document.getElementById('ppay');
      if (type === 'Private' && pmeth && pmeth.value) {
        queue('paydeer', { band: b, method: pmeth.value.replace(/^.*—\s*/, '') }, 'Processing payment ' + b);
      }
      if (intakeFin) { intakeFin = null; showDeer(b); toast('Band ' + b + ': check-in finished.', true); return; }   // v163
      printBand(inRow, true);
      showBoard();
      toast('Band ' + b + ' checked in.' + (noCf && type !== 'Cold storage' ? ' It owes its confirmation number: tell him to text it to the Home Ground line.' : ''), true);
    };
    if (intakeDrop) {
      /* Only what the drop-off knows, and only into fields still empty. A name that came in as one
         string is split at the last space; it is there to be corrected, not trusted. */
      const put = (id, val) => { const e = document.getElementById(id); if (e && !e.value && val) { e.value = val; e.dispatchEvent(new Event('input', { bubbles: true })); } };
      const nm = String(intakeDrop.hunter || '').trim(), cut = nm.lastIndexOf(' ');
      put('fn', cut > 0 ? nm.slice(0, cut) : nm); put('ln', cut > 0 ? nm.slice(cut + 1) : '');
      put('ph', intakeDrop.phone || '');
    }
    /* v163: the way to the quick check-in, and the form filled in for a quick deer being finished. */
    const tq = document.getElementById('toquick'); if (tq) tq.onclick = () => showQuick();
    if (intakeFin) {
      const d = intakeFin, sp = splitName(d['Hunter name'] || '');
      setCheck('input[name=type][value="' + d.Type + '"]', true);
      if (d['IAP deer'] === 'Yes' || d['IAP deer'] === 'No') setCheck('input[name=iap][value="' + d['IAP deer'] + '"]', true);
      setVal('deer', d.Deer); setVal('pts', d['Antler points']);
      if (d['Skull kept'] === 'Yes' || d['Skull kept'] === 'No') setCheck('input[name=skull][value="' + d['Skull kept'] + '"]', true);
      skfSet(d['Skin first'] === 'Yes', d['Skin first reason']);   // v176
      setVal('fn', d['Hunter first name'] || sp.first); setVal('ln', d['Hunter last name'] || sp.last);
      setVal('ph', d['Hunter phone']); setVal('hem', d['Hunter email']); setVal('cf', d['MassWildlife confirmation']);
      setVal('lic', String(d['Customer ID'] || '').replace(/\D/g, '')); setVal('htown', d['Town of harvest']); setVal('tw', d['Taken with']);
      const sdEl = document.getElementById('sd'); if (sdEl) sdEl.value = /^\d{4}-\d\d-\d\d$/.test(String(d['Shot at'] || '')) ? d['Shot at'] : '';
      const ea = document.getElementById('earlier'); if (ea && ea.closest('label')) ea.closest('label').hidden = true;
      const aw = document.getElementById('away'); if (aw) aw.hidden = true;
      const gi = document.getElementById('genid'); if (gi) gi.textContent = band(d.Band);
      const sv = document.getElementById('save'); if (sv) sv.textContent = 'Finish check-in';
    }
    elOr('away').onclick = () => {
      const box = document.getElementById('awaybox');
      box.innerHTML = '<label>Why is it being turned away?</label>' + TURN_AWAY.map(r => '<label class="choice"><input type="radio" name="why" value="' + esc(r) + '"> ' + esc(r) + '</label>').join('') +
        '<p class="status">Tell the hunter why and how to dispose of the deer. Never argue it at the door.</p><button class="btn alt" id="awayok">Log it as turned away</button>';
      elOr('awayok').onclick = () => {
        const why = (document.querySelector('input[name=why]:checked') || {}).value;
        if (!why) return err('Choose the reason.');
        queue('reject', { firstName: v('fn'), lastName: v('ln'), hunterPhone: v('ph'), confirmation: v('cf'), deer: v('deer'),
          type: (document.querySelector('input[name=type]:checked') || {}).value || '', reason: why + (v('nt') ? ': ' + v('nt') : '') }, 'Turned away');
        showHome('Logged as turned away.');
      };
    };
  }

  // Intake band: band number, intake date large, donated/private, day-dot colour.
  // QR maker and reader (qr.js) load only when needed, then stay cached for offline use.
  let qrLib = null;
  function loadQR() {
    if (window.qrcode && window.jsQR) return Promise.resolve();
    return qrLib || (qrLib = new Promise((ok, no) => { const sc = document.createElement('script'); sc.src = 'qr.js'; sc.onload = ok; sc.onerror = () => { qrLib = null; no(new Error('Needs signal once to load the QR tools.')); }; document.head.appendChild(sc); }));
  }
  const deerLink = b => location.origin + location.pathname.replace(/[^/]*$/, '') + '#d=' + encodeURIComponent(band(b));
  // Intake band: ScanBand S on the PDC printer (203 dpi), printed from Chrome on the intake laptop.
  /* v146 (Joe, 25 November): the stock is 1.14 in. x 11.34 in., and the page was 11.5 in. Every
     band ran 0.16 in. past the black mark, which the printer reports as a paper jam (its own
     self-test band prints cleanly). The page is the length of the stock now, in this one place. */
  const BAND_H = 11.34;
  /* v153 (Joe, 27 November): the intake band's print is moved toward the FRONT of the band, the
     end that feeds out of the printer first (the top of the page, where "Band print offset (in)"
     is measured from), so more of the tail is left to wrap round the hind shank. How far is the
     Settings row "Intake band offset (in)" (backend 137): 1 in. unless it says otherwise, and 0
     is an answer. Never nearer the front than BAND_FRONT_MIN, which is where the antler band
     starts. */
  const BAND_FRONT_MIN = 0.5;
  function intakeBandTop() {
    const s = S(), off = Number(s.bandOffset == null ? 2.5 : s.bandOffset);
    const v = s.intakeOffset == null || s.intakeOffset === '' ? NaN : Number(s.intakeOffset), sh = isFinite(v) && v >= 0 ? v : 1;
    return Math.round(Math.max(BAND_FRONT_MIN, (isFinite(off) ? off : 2.5) - sh) * 100) / 100;
  }
  function bandCss() {
    const s = S(), off = intakeBandTop(), rot = s.bandRotate !== false;
    /* v145: the antler band has its own offset (Settings "Antler band offset (in)", backend 130),
       so its short print sits near one end and the rest of the band is blank for wrapping. 0 is
       an answer; a backend that does not send it yet gives 0.5. */
    const an = s.antlerOffset == null || s.antlerOffset === '' ? NaN : Number(s.antlerOffset), aoff = isFinite(an) && an >= 0 ? an : 0.5;
    let c = document.getElementById('band-css'); if (!c) { c = document.createElement('style'); c.id = 'band-css'; document.head.appendChild(c); }
    c.textContent = '@media print{@page{size:1.125in ' + BAND_H + 'in;margin:0}html,body{margin:0;padding:0;background:#fff;height:auto;min-height:0}' +
      /* The screen behind the band is taken out of the print altogether (v113). Hidden but still
         laid out, on a page 1-1/8 in. wide, it ran to extra blank pages after the band. */
      'body>*:not(#label){display:none!important}' +
      '#label{position:absolute;left:0;top:0;width:1.125in;font-family:Arial,Helvetica,sans-serif;color:#000}' +
      /* v145: print every color exactly as asked, and every word pure black. The black blocks
         themselves are drawn as SVG (bandBlock), so they do not depend on this. */
      '#label,#label *{-webkit-print-color-adjust:exact;print-color-adjust:exact}' +
      '#label div{color:#000;opacity:1}#label .bk{display:block;flex:0 0 auto}' +
      /* One .bp per band, each exactly one page down from the last (v113): two bands are two
         pages of one print job. */
      '#label .bp{position:absolute;left:0;width:1.125in;height:' + BAND_H + 'in;overflow:hidden}' +
      '#label .bw{position:absolute;width:7.4in;height:1.05in;display:flex;align-items:center;gap:.12in;' +
      (rot ? 'left:1.09in;top:' + off + 'in;transform-origin:0 0;transform:rotate(90deg)}' : 'left:.04in;top:' + off + 'in}') +
      '#label .bt{font-size:11pt;font-weight:800;letter-spacing:1px;padding:.04in .08in;border:2px solid #000;white-space:nowrap}' +
      /* v145, the antler band: block, number and name stacked beside a 0.75 in. QR, 2.93 in. long
         in all, at its own offset. */
      '#label .bw.bwa{width:auto;gap:.08in;top:' + aoff + 'in}' +
      '#label .bc{display:flex;flex-direction:column;align-items:flex-start;gap:.03in;width:2.1in;overflow:hidden}' +
      '#label .bi{font-size:24pt;font-weight:800;line-height:1;white-space:nowrap}' +
      '#label .bx{font-size:10pt;font-weight:700;line-height:1.25;white-space:nowrap}#label .bq{width:.95in;height:.95in;flex:0 0 auto}' +
      /* v153: the logo, 1-bit, 199 x 193 dots at the printer's 203 to the inch (the QR code's height), drawn dot for dot rather than smoothed into grays. */
      '#label .bl{display:block;flex:0 0 auto;width:.9803in;height:.9507in;image-rendering:pixelated}' +
      '#label .bwa .bi{font-size:22pt}#label .bq.bqa{width:.75in;height:.75in}#label .bq svg{width:100%;height:100%}' +
      // v161: the new QR sets its own size in whole printer dots; the box is only where it sits.
      '#label .bq.bq2{width:auto;height:auto;display:flex;align-items:center}#label .bq.bq2 svg{width:auto;height:auto}}';
  }
  /* v145 (Joe, 24 November): DONATED and SAVE FOR HUNTER printed gray, because a black background
     is something Chrome leaves out unless "Background graphics" is ticked. So a block is drawn:
     an SVG rectangle with the words in it, which is content and always prints. Sizes are in
     hundredths of an inch; textLength holds the words to the block whatever font the device has.
     solid = white on black; otherwise black on white inside a black line. */
  function bandBlock(text, w, h, solid, size, len) {
    return '<svg class="bk" xmlns="http://www.w3.org/2000/svg" width="' + (w / 100) + 'in" height="' + (h / 100) + 'in" viewBox="0 0 ' + w + ' ' + h + '" role="img" aria-label="' + esc(text) + '">' +
      (solid ? '<rect x="0" y="0" width="' + w + '" height="' + h + '" fill="#000"/>'
        : '<rect x="1.5" y="1.5" width="' + (w - 3) + '" height="' + (h - 3) + '" fill="#fff" stroke="#000" stroke-width="3"/>') +
      '<text x="' + (w / 2) + '" y="' + (h / 2) + '" text-anchor="middle" dominant-baseline="central" font-family="Arial,Helvetica,sans-serif" font-weight="900" font-size="' + size +
      '" fill="' + (solid ? '#fff' : '#000') + '" textLength="' + len + '" lengthAdjust="spacingAndGlyphs">' + esc(text) + '</text></svg>';
  }
  /* v153 (Joe, 27 November): the intake band's type word, turned to read ACROSS the band: a block
     the full height of the print and narrow along the band's length. Drawn the same way as
     bandBlock (SVG, so it always prints solid). The words are turned a quarter turn clockwise, so
     their tops face the QR end of the band. */
  function bandBlockV(text, w, h, solid, size, len) {
    return '<svg class="bk bkv" xmlns="http://www.w3.org/2000/svg" width="' + (w / 100) + 'in" height="' + (h / 100) + 'in" viewBox="0 0 ' + w + ' ' + h + '" role="img" aria-label="' + esc(text) + '">' +
      (solid ? '<rect x="0" y="0" width="' + w + '" height="' + h + '" fill="#000"/>'
        : '<rect x="1.5" y="1.5" width="' + (w - 3) + '" height="' + (h - 3) + '" fill="#fff" stroke="#000" stroke-width="3"/>') +
      '<text x="' + (w / 2) + '" y="' + (h / 2) + '" transform="rotate(90 ' + (w / 2) + ' ' + (h / 2) + ')" text-anchor="middle" dominant-baseline="central" font-family="Arial,Helvetica,sans-serif" font-weight="900" font-size="' + size +
      '" fill="' + (solid ? '#fff' : '#000') + '" textLength="' + len + '" lengthAdjust="spacingAndGlyphs">' + esc(text) + '</text></svg>';
  }
  /* The Home Ground mark, with no name and no tagline: a 1-bit PNG, 199 x 193 dots (see the v153
     patch for how it was made from logo.png). Kept here so a band prints with no signal. */
  const BAND_LOGO = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAMcAAADBAQAAAABTJ5l2AAAGPElEQVR42pWYvY5dtxGA54SC6GKxFJDGxYVoQEVaA25cLMQ8SvIGW6pYiFxsodYPYGAfJbyAAZd6BPHCRVoGahiE4GRn+Hvu1S2sarXfnuH8c4aAZ/9E/wHOQIZrJIG5SrS8RmD7JjnFa8TfA8C3CfxpkglAMpckMon6kgQmQV0hW5BXiFhJNMs5wotJvF50Ew7EICBXe6qDmBQQO7Unyc2LUaYz4qGK83BGCh1LxMGbPcmTwCXZ9LcIC98RsFeJnNLAyGFnPRYQyx39/GG7JFlzuOCSJFXl2wJnJMr6t7Y5AF51DYJwe6IdKCZdQtV+c6DZBmiZ1Il+9PD+plqahkcyCGeOHu5ua0wnKaCi8gG+15XELu2f6GwWPnz3xohoVsJBBH9/AEMqnBMHDx/BfosEckWpJK3kM1XwlirJK3kqoHGLAKTB9KNB3NBp3AIFFXCK0xi2f0WFItD3gFOcRg8ySSIcBZdqAZA0DyILFLH6uqWEBw6qKIAisUebAtIBp4hAsPTd0yAANxQTIOVEUgUWkjXr8hHkY9IJ7AWheCSTwMCwJplBovGgIDRwSnZYFt+/qFTJAcQp2uGo+7uXOgbOtTuQx4BYNg8qAtw/vORQJQeQx0cOjyCjfvxAhKXd9KrLhj08SSsZ7gCU3g870tuIplwYGrS4MVEYKHkkuJr8XJosTWIE437mooLXC+HMMJSJJFESUY04XUA34qSruqWNW4wFnTSCeyO96gQ4F4VTRNIHFW5hIeR8lQ4W0oMJN+2c1PuTTG8s5DsTDgDihI1Q7VOOQD6Y8D2IT8dBMkV1Qyiv6Bv16WkQ9LAlQflmwh0oJSdJAFFRjmpv3O2NmgQB7qlKvHY23VDBwOyNTKJyNn0HpoxuiAF+pPpJCvAORoXVrv0DV5aEcgDRy8hWvamyyl+2cgDVK9lUN3DNwZbvwLZbiYJebKs5J+Id1c4/oLmvWFeJF+5ha1cpgPwffjG+kdeQX+qyViWI/+DnQV6JLBG3qrb4ip+fQyUBZJZYRDVVfv3vv59jJzpLzBIbyX+bxGaJSdXmL78W8Zw6ocSMujZy9Q6fdCcbp6yptqp3X06DCCLeVv+od1+iyY1IIs5Wn6qfntMZaa1J/fU5D6KIbDXTQD4+J1uaD4gUUQRWoiOWGgWvMassGxFeH3ckqRdCpoqon3Yk6iLY1C0puRIZTBHV1I+v3ppJkvS2iGqqcT8PYjBJR6Sa6qjNz28Ai2imMjFcyUQ2ImyqBurunKNEXgsibNB7vqPq/UPfrBOUHETtSAI1yK2Kcp2GJgF5nYQdmef0SaqPPN1vcUxSvSUthHxv5kS4I+D0SvJCRntjaZWkCyL2ZGoH10g5J6PDxguix8xFwbVtGgxNhQLnhOIs+4TFZM6jibtH3JO4decPUuu0T3wkLjQDKinNmij6yLUjJGqbJCwELJ760KeoqCdZhstOcLmzXJ8gdmS7JMtHv3Qi5nRbT0rtT5wYs3L7TSfQybA9NQPanOh1l9cIlk5oBKpHD6Ia2dpJIvWxULXOB7pZckl6PkaaiAQXaCc619EEFB6fuEA5pmwl9xwK7PETXemDgA11uNJEQiPsN5V5uPrBEPF9Wo+sEBH4uyXiOmEPmABwuzmspO8YnKIJ4FZUAp3YmlgAt/IR8fh7GftCvSush1v1hHj6PY/9x1VjUydpEkP+kgXe6iORyNkPXMysHfpG/CABODlNfKtPRHjAb8SQsaocDJNaf9UHZAwI/NUExNNvkyTY+CCbTUQ8+ZqvbZexjoNkosU/fK3zRjQHIdtk8Q83SaGuSP7ONtfbbmyH9EseJBvZBqHvoelA/5kbpef9hXQonIxzCw0AqmapPYyO1omYa0NrQdA3zLyQuTuTbLMQi7hUlp5rHsxNnIe5MbK2ZbVy1ytkaZww1t+pglpI2KmgFxJ3KtiF8KQZdqo1wkkad6rhmP+mCvu3DTrD7lTrxC8qmB2Jiwp2R9LoE12BTjjfymyby5sDq+DWKwqWdwhOuou3msiZOD0wSWmlOhSYbxt0BsmUF4QDkccSspCagX5cd8tLSV2FN7wkftF4T+Ji/55k2H+0vMjs7+iVhN29vpJ0VVpZnHb28uPWY3YkXrEHMW/ry9H/AUQzGOZ1DfidAAAAAElFTkSuQmCC';
  /* v113: one print job, one window.print(). v109 to v112 opened a second print window for the
     antler band once the first had closed, which only works where window.print() holds the page
     until the dialog shuts. On an iPhone or iPad it returns at once, the second request landed on
     top of the first and no print window appeared at all (Joe, 16 November). Now the antler band
     is page two of the same job: same roll, straight after the intake band, one dialog. */
  function printPages(pages) {
    document.getElementById('label').innerHTML = pages.map((h, i) =>
      '<div class="bp" style="top:' + (i * BAND_H).toFixed(2) + 'in">' + h + '</div>').join('');
    setTimeout(() => window.print(), 80);
  }
  /* ---------- v144: the band print queue (backend 129) ----------
     Joe, 24 November: a phone or an iPad cannot print a band; the laptop at the door can. So a
     band asked for anywhere is sent to a queue and the laptop, in print-station mode, prints it.

     Which way a band goes: on a device that IS a print station, or while the queue is switched
     off (Settings "Band print queue", which the backend turns on when a station is first set up),
     it prints here exactly as it always did. Otherwise it is sent. */
  const PRINT_KEYS = ['Band', 'Intake', 'Type', 'Deer', 'MassWildlife confirmation', 'Antler points', 'Hunter name', 'Hunter first name', 'Hunter last name', 'Skull kept', 'Band colour', 'Skin first', 'Skin first reason'];   // v176
  const stationOn = () => !!(st.station && st.station.on);
  const queueOn = () => S().printQueue === true;
  function printBand(d, withAntler) {
    if (stationOn() || !queueOn()) return printBandHere(d, withAntler);
    return sendPrint(d, withAntler && antlerBandFor(d) ? 'both' : 'intake');
  }
  function printAntlerBand(d) {
    if (stationOn() || !queueOn()) return printAntlerHere(d);
    if (!antlerBandFor(d)) { toast('No antler band: the skull question was not answered for this deer.'); return; }
    return sendPrint(d, 'antler');
  }
  /* Sent with what goes on the band, so it prints even while the check-in itself is still on its
     way. One id per band asked for: sent again after a lost answer, it is still one job. */
  async function sendPrint(d, pages, id) {
    const row = {};
    PRINT_KEYS.forEach(k => { if (d[k] != null && d[k] !== '') row[k] = d[k]; });
    const job = { id: id || uid(), d: d, pages: pages, band: band(d.Band) };
    try {
      const out = await call({ action: 'queueprint', band: job.band, pages: pages, row: row, clientId: job.id });
      if (out.station && out.station.online === false) {
        return printBar(job, 'offline', 'The print station looks offline — is the print station computer on?' +
          (out.station.seen ? ' It last checked in ' + when(out.station.seen) + '.' : '') + ' Band ' + job.band + ' is waiting in its queue.');
      }
      toast('Sent to the band printer.' + (pages === 'both' ? ' The ' + (d['Skull kept'] === 'Yes' ? 'SAVE FOR HUNTER' : 'OK TO DISCARD') + ' antler band prints second: put it round the antlers.' : ''), true);
    } catch (e) {
      printBar(job, e.offline ? 'nosignal' : 'refused', e.offline ? 'No signal: band ' + job.band + ' has NOT gone to the band printer.'
        : 'Band ' + job.band + ' was not sent to the band printer: ' + e.message);
    }
  }
  /* A bar that stays until it is answered, on whatever screen is showing: a band that may not
     print is not something to say in a toast that is gone in three seconds. */
  function printBar(job, kind, text) {
    let el = document.getElementById('printbar');
    if (!el) { el = document.createElement('div'); el.id = 'printbar'; el.setAttribute('role', 'alert'); document.body.appendChild(el); }
    el.style.cssText = 'position:fixed;left:0;right:0;bottom:0;z-index:60;background:#FFF4D6;border-top:3px solid #B8600F;padding:12px 14px calc(12px + env(safe-area-inset-bottom));box-shadow:0 -4px 14px rgba(0,0,0,.18)';
    el.dataset.kind = kind;
    el.innerHTML = '<div id="pbtext" style="font-weight:700;font-size:16px;margin-bottom:8px">' + esc(text) + '</div>' +
      '<button class="btn" id="pbhere">Print on this device instead</button> ' +
      (kind === 'offline' ? '<button class="btn ghost" id="pbleave">Leave it in the queue</button>'
        : '<button class="btn ghost" id="pbagain">Try again</button> <button class="btn ghost" id="pbleave">Close</button>');
    const close = () => { if (el.parentNode) el.parentNode.removeChild(el); };
    elOr('pbleave').onclick = close;
    const again = document.getElementById('pbagain');
    if (again) again.onclick = () => { close(); sendPrint(job.d, job.pages, job.id); };
    elOr('pbhere').onclick = () => {
      close();
      // Taken off the queue first, so the laptop does not print a second band when it comes back.
      call({ action: 'printclear', id: job.id, why: 'printed on the device that asked' }).catch(() => {});
      if (job.pages === 'antler') printAntlerHere(job.d); else printBandHere(job.d, job.pages === 'both');
    };
  }

  /* ---- print-station mode: this device prints what the others send ----
     Kept on the device (st.station), not on the sign-in, so the laptop stays a station whoever
     signs in to it; claiming jobs needs a manager's or an intake sign-in (the backend's rule). */
  let stationBusy = false, stationWake = null;
  function stationPill() {
    if (!stationOn()) return '';
    const s2 = st.station;
    return '<span class="pill" id="stpill">Print station: on' + (s2.lastAt ? ' · last band ' + esc(when(s2.lastAt)) : '') +
      ' · ' + (s2.queued || 0) + ' waiting</span> ' + (s2.note || s2.failed ? '<span class="status" id="stnote">' + esc(s2.note || s2.failed) + '</span> ' : '');
  }
  /* v177: painting the station can never stop the queue being worked, or become the station's
     own red note: a fault in it is reported and the next paint tries again. */
  function stationPaint() { try { save(); } catch (e) {} try { status(); if (current === 'printstation') drawStation(); } catch (e) { reportError(e, 'stationPaint'); } }
  async function stationBeat() {
    const out = await call({ action: 'stationbeat', device: st.device });
    st.station.key = out.key; st.station.queued = out.queued || 0; st.station.note = '';
    return out;
  }
  /* One job on the roll: the same pages and the same print styles as a band printed here. With
     Chrome started with --kiosk-printing this prints with no dialog; without it, the dialog
     opens and the job waits for it. */
  function stationPrint(pages) {
    return new Promise((ok, no) => {
      document.getElementById('label').innerHTML = pages.map((h, i) => '<div class="bp" style="top:' + (i * BAND_H).toFixed(2) + 'in">' + h + '</div>').join('');
      let fin = false;
      const done = () => { if (fin) return; fin = true; window.removeEventListener('afterprint', done); ok(); };
      window.addEventListener('afterprint', done);
      setTimeout(() => {
        try { window.print(); } catch (e) { fin = true; window.removeEventListener('afterprint', done); return no(e); }
        setTimeout(done, 1200);
      }, 80);
    });
  }
  /* Take jobs until there are none. One at a time, and only one of these running. */
  async function stationDrain() {
    if (stationBusy || !stationOn() || !st.pin || !navigator.onLine) return;
    stationBusy = true;
    try {
      for (let i = 0; i < 60; i++) {
        const out = await call({ action: 'nextprint', device: st.device });
        st.station.queued = out.queued || 0; st.station.note = '';
        const j = out.job;
        if (!j) break;
        let printed = false;
        try {
          await loadQR(); bandCss();
          const d = j.row || {};
          const pages = j.pages === 'antler' ? [antlerBandHtml(d)]
            : [intakeBandHtml(d)].concat(j.pages === 'both' && antlerBandFor(d) ? [antlerBandHtml(d)] : []);
          await stationPrint(pages);
          printed = true;
        } catch (e) {
          st.station.failed = 'Band ' + j.band + ' did not print: ' + (isCrash(e) ? reportError(e, 'station print') : e && e.message ? e.message : 'the printer did not take it');   // v177: never the raw error
          try { await call({ action: 'printfail', id: j.id, note: String((e && e.message) || e).slice(0, 140), device: st.device }); } catch (x) { /* it stays as Printing, for a manager to see */ }
        }
        if (printed) {
          st.station.lastAt = stamp(); st.station.lastBand = j.band; st.station.failed = '';
          try { const done = await call({ action: 'printdone', id: j.id, device: st.device }); st.station.queued = done.queued || 0; }
          catch (x) { st.station.note = 'Band ' + j.band + ' printed, but the queue could not be told.'; }
        }
        stationPaint();
      }
    } catch (e) {
      st.station.note = e.offline ? 'No signal: the queue cannot be reached.' : errSay(e, 'station queue');   // v177
    } finally { stationBusy = false; stationPaint(); }
  }
  /* The check. It asks only whether anything is waiting, which the backend answers from its cache
     without opening the book; a job is claimed only when there is one. v175 (Joe, 5 December
     2026): every 15 seconds from 6 AM to 10 PM and every 60 overnight, and it keeps running when
     the window is covered or behind another: a band asked for at the door must not wait for
     somebody to click on the station. Only the wake lock waits for the window to be seen. */
  async function stationPoll() {
    if (!stationOn() || !st.pin || !navigator.onLine || stationBusy) return;
    try {
      let pending;
      try { pending = !!(await call({ action: 'printpending', device: st.device, key: st.station.key || '' })).pending; }
      catch (e) {
        if (e.offline || e.busy) throw e;
        const b = await stationBeat();   // its key has run out: check in again, signed in
        pending = !!b.pending || b.queued > 0;
      }
      st.station.polledAt = Date.now();
      if (pending) await stationDrain(); else stationPaint();
    } catch (e) { st.station.note = e.offline ? 'No signal: the queue cannot be reached.' : errSay(e, 'station check'); stationPaint(); }   // v177
  }
  async function stationAwake() {
    try {
      if (!stationOn() || document.hidden || !navigator.wakeLock || stationWake) return;
      stationWake = await navigator.wakeLock.request('screen');
      if (stationWake && stationWake.addEventListener) stationWake.addEventListener('release', () => { stationWake = null; });
    } catch (e) { stationWake = null; }
  }
  function stationSleep() { try { if (stationWake) stationWake.release(); } catch (e) {} stationWake = null; }
  async function stationSwitch(on) {
    let token = '';
    try { token = localStorage.getItem('hg-push-facility-token') || ''; } catch (e) { token = ''; }
    const out = await call({ action: 'stationset', on: on, token: token, device: st.device });
    st.station = on ? { on: true, key: out.key, queued: out.queued || 0, pushed: !!out.pushed, since: stamp() } : { on: false };
    if (st.home && st.home.settings && out.queueOn !== undefined) st.home.settings.printQueue = out.queueOn;
    save();
    if (on) { stationAwake(); stationDrain(); } else stationSleep();
  }
  /* Whenever the app opens on a station, comes back to the front, or is told a band is waiting. */
  async function stationWakeUp() {
    if (!stationOn() || !st.pin) return;
    stationAwake();
    try { await stationBeat(); } catch (e) { /* the minute's check will try again */ }
    stationDrain();
  }
  const stationGap = () => { const hr = new Date().getHours(); return hr >= 6 && hr < 22 ? 15000 : 60000; };
  (function stationLoop() { setTimeout(() => { stationPoll(); stationLoop(); }, stationGap()); })();
  document.addEventListener('visibilitychange', () => { if (document.hidden) stationSleep(); else stationWakeUp(); });
  if (navigator.serviceWorker && navigator.serviceWorker.addEventListener)
    navigator.serviceWorker.addEventListener('message', e => { if (e && e.data && e.data.hgPush && e.data.tag === 'print') stationDrain(); });
  setTimeout(stationWakeUp, 1500);
  window.__hgStation = { poll: stationPoll, drain: stationDrain };   // so a test can fire them without waiting a minute

  /* v155: one screen, Band printing: the station's card, and for a manager the queue under it.
     Station mode does not depend on this screen being open (stationWakeUp, above). */
  function showPrintStation(toQueue) {
    frame('printstation', 'Band printing', '<div id="psbox"></div>' +
      (isMgr() ? '<h3 id="pqhead" style="margin:18px 0 6px">Print queue</h3><div id="pqbox"><p class="status">Loading the queue…</p></div>' : ''));
    drawStation();
    if (isMgr()) drawPrintQueue().then(() => { const q = toQueue && document.getElementById('pqhead'); if (q && q.scrollIntoView) q.scrollIntoView({ block: 'start' }); });
  }
  function drawStation() {
    const box = document.getElementById('psbox'); if (!box) return;
    const on = stationOn(), s2 = st.station || {};
    const pushOk = window.HGPush && HGPush.state() === 'granted';
    box.innerHTML =
      '<div class="card"><div id="psstate" style="font-size:20px;font-weight:800">Print station: ' + (on ? 'on' : 'off') + '</div>' +
      (on
        ? '<div class="status" id="pslast">' + (s2.lastAt ? 'Last band printed ' + esc(when(s2.lastAt)) + (s2.lastBand ? ' (' + esc(s2.lastBand) + ')' : '') : 'No band printed here yet') + '</div>' +
          '<div class="status" id="psqueue">' + (s2.queued || 0) + (s2.queued === 1 ? ' band' : ' bands') + ' waiting in the queue</div>' +
          (s2.note || s2.failed ? '<div class="note bad" id="pserr">' + esc(s2.note || s2.failed) + '</div>' : '') +
          '<div class="status" id="pspush">' + (pushOk ? 'A new band reaches this device at once, by notification.'
            : 'Notifications are not on for this device, so a new band is picked up within a minute. Turn notifications on from Home to make it at once.') + '</div>' +
          '<div class="status" id="pswake">' + (navigator.wakeLock ? 'The screen is kept awake while this is showing.' : 'This browser cannot keep the screen awake: set the laptop not to sleep.') + '</div>' +
          '<p class="status">Leave this laptop signed in as a manager or as intake, with this tab showing. Bands asked for on any phone or iPad print here.</p>' +
          '<button class="btn" id="psnow">Check the queue now</button> '
        : '<p class="status">Turn this on, on the laptop the band printer is plugged into. Bands asked for on any phone or iPad are then printed here' +
          (queueOn() ? '.' : ', and from then on every other device sends its bands here instead of printing them itself.') + '</p>') +
      (isMgr() ? '<button class="btn' + (on ? ' ghost' : '') + '" id="pstoggle">' + (on ? 'Turn print-station mode off for this device' : 'Turn print-station mode on for this device') + '</button>'
        : '<div class="note warn" id="psmgr">A manager turns print-station mode on or off.</div>') +
      '<div class="err" id="pserr2"></div></div>' +
      /* The setup the printing itself needs, said where the station is switched on. */
      '<div class="card" id="pssetup"><b>For silent printing</b>' +
      '<p class="status" style="margin-top:6px">Open Chrome from a dedicated shortcut: a separate Chrome profile used only for the station, with <b>--kiosk-printing</b> added to the end of the shortcut’s Target. ' +
      'Set the PDC as the Windows default printer. Then a band prints with no print window. Without it, each band opens the print window and waits for a click.</p></div>' +
      '';
    const tg = document.getElementById('pstoggle');
    if (tg) tg.onclick = async () => {
      tg.disabled = true;
      try { await stationSwitch(!on); stationPaint(); if (current === 'printstation') drawStation(); }
      catch (e) { tg.disabled = false; const p2 = document.getElementById('pserr2'); if (p2) p2.textContent = e.offline ? 'Needs signal.' : errSay(e, 'station switch'); }   // v177
    };
    const now = document.getElementById('psnow'); if (now) now.onclick = async () => { now.disabled = true; try { await stationBeat(); } catch (e) {} await stationDrain(); };
  }
  /* The manager’s list: every band sent to the printer lately, what became of it, and two ways to put it right. */
  function showPrintQueue() { showPrintStation(true); }
  async function drawPrintQueue() {
    const box = document.getElementById('pqbox'); if (!box) return;
    const draw = out => {
      if (!document.getElementById('pqbox')) return;
      const stn = out.station || {};
      box.innerHTML = '<div class="card"><div id="pqstation"><b>Print station: ' + (stn.online ? 'online' : 'not seen in the last two minutes') + '</b>' +
        (stn.seen ? ' <span class="status">last checked in ' + esc(when(stn.seen)) + (stn.name ? ', ' + esc(first(stn.name)) : '') + '</span>' : '') + '</div>' +
        '<div class="status">' + (out.queued || 0) + ' waiting to print</div></div>' +
        (out.jobs && out.jobs.length ? out.jobs.map(j =>
          '<div class="card" data-job="' + esc(j.id) + '"><div><span class="band">' + esc(j.band) + '</span> <span class="pill' + (/Printed/.test(j.status) ? '' : ' wait') + '" data-status>' + esc(j.status) + '</span></div>' +
          '<div class="status">' + esc(j.pages) + ' · asked for by ' + esc(j.by) + ' ' + esc(when(j.at)) +
          (j.printedAt ? ' · ' + (j.status === 'Failed' ? 'failed ' : 'printed ') + esc(when(j.printedAt)) + (j.printedBy ? ' by ' + esc(j.printedBy) : '') : '') + '</div>' +
          (j.note ? '<div class="status">' + esc(j.note) + '</div>' : '') +
          '<div class="actions">' + (/^(Queued|Printing|Failed)$/.test(j.status) ? '<button class="btn ghost" data-pclear="' + esc(j.id) + '">Clear</button>' : '') +
          '<button class="btn ghost" data-preprint="' + esc(j.id) + '">Reprint</button></div></div>').join('')
          : '<div class="card"><span class="status">No band has been sent to the printer yet.</span></div>') +
        '<div class="err" id="pqerr"></div>';
      const act2 = (sel, key, action) => box.querySelectorAll(sel).forEach(b => b.onclick = async () => {
        b.disabled = true;
        try { draw(await call({ action: action, id: b.dataset[key] })); }
        catch (e) { b.disabled = false; const p3 = document.getElementById('pqerr'); if (p3) p3.textContent = e.offline ? 'Needs signal.' : errSay(e, 'print queue'); }   // v177
      });
      act2('[data-pclear]', 'pclear', 'printclear');
      act2('[data-preprint]', 'preprint', 'printreprint');
    };
    try { draw(await call({ action: 'printqueue' })); }
    catch (e) { box.innerHTML = '<div class="note bad">' + esc(e.offline ? 'The print queue needs signal.' : errSay(e, 'print queue')) + '</div>'; }   // v177
  }

  async function printBandHere(d, withAntler) {
    try { await loadQR(); } catch (e) { toast(e.message); return; }
    bandCss();
    const pages = [intakeBandHtml(d)];
    if (withAntler && antlerBandFor(d)) {
      pages.push(antlerBandHtml(d));
      toast((d['Skull kept'] === 'Yes' ? 'SAVE FOR HUNTER' : 'OK TO DISCARD') + ' antler band for ' + band(d.Band) + ' prints second. Put it round the antlers.', true);
    }
    printPages(pages);
  }
  /* v142 (Joe, 24 November): the hunter's name on both bands, as a first initial and the last name
     in capitals: "G. BELLEBUONO". From the two name columns, or from the whole name where a deer
     has only that. One name prints alone; none prints nothing. */
  function bandName(d) {
    const sp = splitName((d && d['Hunter name']) || '');
    const f = String((d && d['Hunter first name']) || sp.first || '').trim(), l = String((d && d['Hunter last name']) || sp.last || '').trim();
    return (f && l ? f.charAt(0) + '. ' + l : f || l).toUpperCase();
  }
  /* v161: a band's QR code with each square a whole number of the printer's dots (203 to the
     inch) and a white border round it. Until v160 it was stretched to fill its box with no
     border: squares 5.85 dots wide printed uneven, and with a leg or a hand right up against the
     code the weaker readers lost it. What it says is unchanged. */
  function bandQrSvg(text, dots, quiet) {
    const qr = window.qrcode(0, 'M'); qr.addData(text); qr.make();
    const n = qr.getModuleCount(), all = n + quiet * 2, inch = (all * dots / 203).toFixed(4);
    let p = '';
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) p += 'M' + (c + quiet) + ' ' + (r + quiet) + 'h1v1h-1z';
    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + all + ' ' + all + '" shape-rendering="crispEdges" data-qr-dots="' + dots + '" data-qr-n="' + n +
      '" style="width:' + inch + 'in;height:' + inch + 'in;display:block"><rect width="' + all + '" height="' + all + '" fill="#fff"/><path d="' + p + '" fill="#000"/></svg>';
  }
  function intakeBandHtml(d) {
    const w = parse(d.Intake), bc = colourOf(d), who = bandName(d);
    return '<div class="bw">' +
      /* v153: the type word reads across the band, at the end away from the QR code; then the logo. */
      (d.Type === 'Donated' ? bandBlockV('DONATED', 36, 105, true, 24, 96) : bandBlockV('PRIVATE', 36, 105, false, 24, 90)) +
      (d['Skin first'] === 'Yes' ? skinFirstBlock() : '<img class="bl" alt="Home Ground" src="' + BAND_LOGO + '">') +   // v176: a solid star over SKIN FIRST where the logo was
      '<div><div class="bi">' + esc(band(d.Band)) + '</div>' +
      (who ? '<div class="bx bn">' + esc(who) + '</div>' : '') +
      '<div class="bx">IN ' + (w ? w.toLocaleDateString('en-US', { weekday: 'short' }).toUpperCase() + ' ' + (w.getMonth() + 1) + '/' + w.getDate() : '') +
      (bc ? ' · ' + esc(bc.toUpperCase()) : '') + '</div>' +
      '<div class="bx">' + esc((d.Deer || '').toUpperCase()) + (d['MassWildlife confirmation'] ? ' · ' + (/^mw/i.test(d['MassWildlife confirmation']) ? '' : 'MW ') + esc(d['MassWildlife confirmation']) : '') + '</div></div>' +
      '<div class="bq bq2">' + bandQrSvg(deerLink(d.Band), 5, 3) + '</div></div>';
  }

  /* The antler band (Joe, 14 November). Same roll, same printer, straight after the intake band,
     and it goes round the antlers at the door. Every antlered buck that will be skinned here gets
     one either way, so a head with no band is a question rather than a default: SAVE FOR HUNTER,
     or OK TO DISCARD. Cold storage leaves whole and is never asked, and a blank answer (deer in
     before 7 November) prints nothing rather than guess. */
  /* v147: donated and private alike. v146 printed no antler band for a donated deer; that rule
     was wrong and is undone (Joe, 25 November). */
  const antlerBandFor = d => !!d && /antlered/i.test(d.Deer || d['Deer'] || '') && d.Type !== 'Cold storage' &&
    (d['Skull kept'] === 'Yes' || d['Skull kept'] === 'No');
  /* What a rack scan shows first (v110). Big enough to read at arm's length in a cooler. */
  function rackBanner(d) {
    const keep = d['Skull kept'] === 'Yes';
    const where = !keep ? 'The hunter gave up the head. It goes out with the waste.'
      : d.Status === 'Released' && d['Skinner'] ? 'The deer has been collected. Check the rack went with it.'
      : d['Skinner'] ? 'Skinned: the head belongs in the original deer cooler, waiting for the hunter.'
      : 'Not skinned yet: the head is still on the deer.';
    return '<div class="card" style="background:' + (keep ? '#000;color:#fff' : '#fff;color:#000') + ';border:4px solid #000;text-align:center;padding:18px 12px">' +
      '<div style="font-size:34px;font-weight:900;letter-spacing:2px;line-height:1.1">' + (keep ? 'SAVE FOR HUNTER' : 'OK TO DISCARD') + '</div>' +
      '<div style="font-size:18px;font-weight:700;margin-top:6px">' + esc(d['Hunter name'] || '') + (d['Antler points'] ? ' · ' + esc(d['Antler points']) + ' points' : '') + '</div>' +
      '<div style="font-size:15px;margin-top:6px">' + esc(where) + '</div></div>';
  }

  async function printAntlerHere(d) {
    if (!antlerBandFor(d)) { toast('No antler band: the skull question was not answered for this deer.'); return; }
    try { await loadQR(); } catch (e) { toast(e.message); return; }
    bandCss();
    toast((d['Skull kept'] === 'Yes' ? 'SAVE FOR HUNTER' : 'OK TO DISCARD') + ' antler band for ' + band(d.Band) + '. Put it round the antlers.', true);
    printPages([antlerBandHtml(d)]);
  }
  function antlerBandHtml(d) {
    /* v145 (Joe, 24 November): compact. Only the block, the band number and, on a SAVE band, the
       hunter's initial and last name (v142), beside a 0.75 in. QR: 2.93 in. of the band, printed
       near one end (bandCss, .bwa), so the rest is blank to wrap round the antlers. The points,
       the intake date, the band color and "HUNTER GAVE UP THE HEAD" are gone. */
    const keep = d['Skull kept'] === 'Yes', who = keep ? bandName(d) : '';
    return '<div class="bw bwa"><div class="bc">' +
      bandBlock(keep ? 'SAVE FOR HUNTER' : 'OK TO DISCARD', 210, 42, keep, 21, keep ? 194 : 168) +
      '<div class="bi">' + esc(band(d.Band)) + '</div>' +
      (who ? '<div class="bx bn">' + esc(who) + '</div>' : '') + '</div>' +
      '<div class="bq bqa bq2">' + bandQrSvg(deerLink(d.Band) + '&r=1', 4, 2) + '</div></div>';
  }

  /* ---------- scan a band: QR from the band opens that deer with its processing urgency ---------- */
  let pendingBand = (location.hash.match(/[#&]d=([^&]+)/) || [])[1] || null;
  /* The antler band's QR adds r=1: open the card as "whose rack is this", not as a carcass coming
     out of the cooler (v110). Held by band, so it lasts through redraws and ends on another deer. */
  let rackView = null;
  if (pendingBand) { pendingBand = band(decodeURIComponent(pendingBand)); if (/[#&]r=1/.test(location.hash)) rackView = pendingBand; history.replaceState(null, '', location.pathname + location.search); }
  /* v155: opened by a tap on a notification while the app was closed. sw.js adds #n=<tag>. */
  let pendingTap = (location.hash.match(/[#&]n=([^&]+)/) || [])[1] || null;
  if (pendingTap) { try { pendingTap = decodeURIComponent(pendingTap); } catch (e) { pendingTap = null; } history.replaceState(null, '', location.pathname + location.search); }
  let shownBand = null;
  /* What a scan is FOR, from 8 November: taking a deer out of the cooler (Joe). Urgency is read
     off the band colour and the board, so the scan no longer needs to be a lookup.

     It opens the deer's own card with the right form already open rather than writing anything by
     itself. That matters: bands hang inches apart in a dim cooler and a camera grabs whichever it
     sees first, so the hunter's name, the type and where it is now are on screen above the form,
     and a person still presses Save. It also keeps one door for the money — a cold-storage deer
     goes out through the release form, which asks who collected it, rather than a second quiet
     path around the front desk. */
  const outAction = d => {
    if (!d || d.Status === 'Released' || d.Status === 'Voided') return '';
    if (d.Type === 'Cold storage') return d.Status === 'Hanging' ? 'release' : '';
    if (d.Status === 'Ready') return 'release';
    if (d.Status === 'Hanging' || d.Status === 'Processing') return 'move';
    return '';
  };

  /* ---------- v158: what a deer needs, said when its band is scanned ----------
     Joe, 28 November: "Every scan shows a Needs attention checklist at the top, most urgent
     first, each with a button to fix it right there." Read off the deer's own row and the few
     facts backend 139 adds (`d.flags`). A button opens the fix on the card underneath; where the
     person signed in may not do that, the line is there without a button. */
  const hrsSince = t => { const x = parse(t); return x ? Math.max(0, (Date.now() - x) / 36e5) : 0; };
  const ago = h => h >= 48 ? Math.floor(h / 24) + ' days' : Math.floor(h) + ' hour' + (Math.floor(h) === 1 ? '' : 's');
  function attention(d) {
    const s = S(), f = d.flags || {}, out = [], isCold = d.Type === 'Cold storage';
    const add = (sev, text, a, label) => out.push({ sev: sev, text: text, a: a || '', label: label || '' });
    if (d.Status === 'Voided') return [{ sev: 0, voided: true, text: 'VOIDED. This check-in was voided' + (d['Void reason'] ? ': ' + d['Void reason'] : '') +
      (d['Voided by'] ? ' (' + d['Voided by'] + ')' : '') + '. Do not skin, process or release it on this band.' }];
    if (d.Status === 'Discarded' || d.Status === 'Released') return [];
    const live = d.Status === 'Hanging' || d.Status === 'Processing', h = hoursHung(d);
    // v173: leads the list. A place is said by a person; the app does not fill one in.
    if (placeGuess(d)) add(0, 'Place not recorded. It was skinned' + (d['Skinned at'] ? ' ' + when(d['Skinned at']) : '') + ' and nobody said where it was hung, so it is in no unit\u2019s list or count.', 'move', 'Set where it is');
    if (owesConf(d)) add(1, 'No MassWildlife confirmation number, ' + ago(h) + ' after check-in. It cannot be skinned or processed.', 'edit', 'Enter the number');
    if (live && !isCold && h >= s.maxHold) add(1, 'Over the maximum hold: ' + ago(h) + ' in the cooler (the limit is ' + s.maxHold + ' hours). Tell a manager.', 'start', 'Start it');
    else if (d.Status === 'Hanging' && !isCold && h >= s.startBy) add(2, 'Hanging ' + ago(h) + ': past its start-by of ' + s.startBy + ' hours.', d['Skinner'] ? 'start' : 'skin', d['Skinner'] ? 'Start it' : 'Skin it');
    if (d.Status === 'Processing' && s.procStuck > 0 && hrsSince(d['Processing started']) >= s.procStuck)
      add(2, 'Marked Processing for ' + ago(hrsSince(d['Processing started'])) + ' (the limit is ' + s.procStuck + ' hours)' + (d.Butcher ? ', started by ' + d.Butcher : '') + '. Finish it, or undo the start.', 'finish', 'Finish it');
    if (isCold && f.coldOverdue) add(2, 'Cold storage: ' + f.coldOverdue + ' day' + (f.coldOverdue === 1 ? '' : 's') + ' past collection' + (f.coldCollectBy ? ' (due ' + f.coldCollectBy + ')' : '') + '.', 'release', 'Hunter collected it');
    if (isCold && f.coldOwing) add(3, 'Cold storage: $' + f.coldOwing + ' owing.', 'release', 'Collect and take payment');
    if (isCold && f.coldOverdue && f.coldText !== 'sent') add(3, 'The collection reminder text ' + (f.coldText === 'failed' ? 'failed to send' : 'has not gone') + '.', 'msg', 'Message hunter');
    const owe = owedOn(d);
    if (owe && !owe.settled && !owe.free) add(3, '$' + owe.owing + ' owing on this deer.', 'pay', 'Take payment');
    if (d.Status === 'Ready' && d.Type === 'Donated' && !d['First pack #']) add(2, 'Finished, but it has no package numbers.', '', '');
    if (d.Status === 'Ready' && d.Type === 'Donated' && !d['Sent to Martin']) add(3, 'Donated and not yet marked as on Martin\'s sheet. That is done outside the app.', '', '');
    if (d.Status === 'Ready' && d.Type === 'Private' && f.readyText !== 'sent') add(3, 'The ready-for-pickup text ' + (f.readyText === 'failed' ? 'failed to send' : 'has not gone') + ' to the hunter.', 'msg', 'Message hunter');
    if (d['Skull kept'] === 'Yes' && d['Skinner'] && !isCold) {
      if (!d['Skull in cooler']) add(2, 'Keep the skull: the head is not marked as placed in the original deer cooler.', 'skullplaced', 'It is in the cooler');
      if (f.skullText !== 'sent') add(3, 'The skull-ready text ' + (f.skullText === 'failed' ? 'failed to send' : 'has not gone') + ' to the hunter.', 'msg', 'Message hunter');
    }
    if (live && !num(d['Intake weight (lb)'])) add(3, 'No intake weight.', 'edit', 'Add the weight');
    if (d['Skinner'] && !isCold && !num(d['Carcass weight (lb)']) && !notWeighedD(d)) add(3, 'Skinned, with no carcass weight.', 'cw', 'Add carcass weight');
    const noTag = d['Has tag photo'] === 'No' || (d['Has tag photo'] === undefined && !d['Tag photo']);
    if (noTag && !pendingPhoto(d.Band, 'tag')) add(3, d['Tag lost'] === 'Yes' ? 'The hunter did not have his tag, and nothing has been added since.' : 'No tag photo' + (d['Tag photo note'] ? ': ' + d['Tag photo note'] : '.'), 'tagadd', 'Add the tag photo');
    if (d['Has hunter phone'] === 'No') add(4, 'No mobile number: we cannot text the hunter.', 'edit', 'Add a number');
    else if (d['Text consent'] !== undefined && !String(d['Text consent'] || '').trim()) add(4, 'The hunter has not agreed to texts, so none will go.', 'edit', 'Correct the record');
    return out.sort((a, b) => a.sev - b.sev);
  }
  function attentionHtml(d) {
    if (isViewer()) return '';
    const list = attention(d), where = (d.Status === 'Hanging' || d.Status === 'Processing') ? placeOf(d) : whereOf(d), canMove = d.Type !== 'Cold storage' && (d.Status === 'Hanging' || d.Status === 'Processing');
    const lugL = lugsOfD(d);   // v165
    const lugRow = lugL.length ? '<div class="attrow" data-attlugs><div>In lug' + (lugL.length > 1 ? 's ' : ' ') + '<b>' + esc(lugTxt(lugL)) + '</b></div>' +
      (lugOpenD(d) ? '<button class="btn ghost" data-att="lugs">Change</button>' : '') + '</div>' : '';
    const loc = lugRow + (where ? '<div class="attrow" data-attloc><div>Recorded in <b>' + esc(where) + '</b>' + (d['Moved at'] ? ' <span class="status">since ' + esc(when(d['Moved at'])) + '</span>' : '') + '</div>' +
      (canMove ? '<button class="btn ghost" data-att="move">Moved here</button>' : '') + '</div>' : '');
    if (list.length && list[0].voided) return '<div class="card" id="att" data-voided style="background:var(--bad);color:#fff;font-size:20px;font-weight:800;text-align:center;padding:20px 14px">' + esc(list[0].text) + '</div>';
    return '<div class="card" id="att"><b>' + (list.length ? 'Needs attention (' + list.length + ')' : 'Needs attention') + '</b>' +
      (list.length ? list.map(x => '<div class="attrow' + (x.sev <= 1 ? ' bad' : x.sev === 2 ? ' warn' : '') + '" data-attitem="' + esc(x.a || 'info') + '"><div>' + esc(x.text) + '</div>' +
          (x.a ? '<button class="btn' + (x.sev <= 2 ? '' : ' ghost') + '" data-att="' + esc(x.a) + '">' + esc(x.label) + '</button>' : '') + '</div>').join('')
        : '<div class="note ok" id="attok" style="margin:8px 0 0"><b>All set.</b> Nothing is missing on this deer.</div>') + loc + '</div>';
  }
  function lugCss() {   // v165
    if (document.getElementById('lugchipcss')) return;
    const c = document.createElement('style'); c.id = 'lugchipcss';
    c.textContent = '.lugchips{display:grid;grid-template-columns:repeat(auto-fill,minmax(46px,1fr));gap:6px;margin:6px 0 8px}' +
      '.lugchip{border:1.5px solid var(--green);border-radius:9px;background:#fff;color:var(--green);font-weight:800;font-size:16px;padding:9px 0;cursor:pointer}' +
      '.lugchip.on{background:var(--green);color:#fff}.lugchip.used{border-color:#0003;color:#0005;text-decoration:line-through;background:#f3f3f3;cursor:not-allowed}';
    document.head.appendChild(c);
  }
  function attCss() {
    if (document.getElementById('att-css')) return;
    const c = document.createElement('style'); c.id = 'att-css';
    c.textContent = '.attrow{display:flex;gap:10px;align-items:center;justify-content:space-between;padding:10px 0;border-top:1px solid var(--line)}' +
      '.attrow>div{flex:1}.attrow.bad>div{color:var(--bad);font-weight:700}.attrow.warn>div{color:var(--warn);font-weight:600}' +
      '.attrow .btn{flex:none;padding:10px 12px;font-size:15px}';
    document.head.appendChild(c);
  }
  /* The deer scanned this session, newest first, so any of them is one tap back. */
  let scanSeen = [];
  const seenAdd = d => { const b = band(d.Band); scanSeen = [{ band: b, who: d['Hunter name'] || '', type: d.Type || '', at: Date.now() }].concat(scanSeen.filter(x => x.band !== b)).slice(0, 40); };
  let seenOpen = false;   // v169: one line until it is asked for
  const seenHtml = skip => { const l = scanSeen.filter(x => x.band !== skip);
    if (l.length && !seenOpen) return '<button type="button" class="plain" id="seensum" style="display:block;width:100%;text-align:left;padding:8px 2px;text-decoration:none"><b>' + l.length + ' scanned</b> · <u>show</u></button>';
    return l.length ? '<div class="card" id="seen"><b>Scanned this session</b> <button type="button" class="plain" id="seenhide" style="padding:0 4px">hide</button>' + l.map(x => '<button class="plain row-btn" data-seen="' + esc(x.band) + '" style="text-decoration:none;border-top:1px solid var(--line)"><b>' +
      esc(x.band) + '</b> ' + esc(x.who) + ' <span class="status">' + esc(x.type) + ' · ' + esc(sinceWords(x.at)) + '</span></button>').join('') + '</div>' : ''; };
  const wireSeen = () => {
    $app.querySelectorAll('[data-seen]').forEach(x => x.onclick = () => { pauseScan(); showDeer(x.dataset.seen); });
    const so = document.getElementById('seensum'), sh = document.getElementById('seenhide');
    const swap = open => { seenOpen = open; const box = document.getElementById(open ? 'seensum' : 'seen'); if (box) { const skip = current === 'deer' ? shownBand : ''; box.outerHTML = seenHtml(skip); wireSeen(); } };
    if (so) so.onclick = () => swap(true);
    if (sh) sh.onclick = () => swap(false);
  };

  function showDeer(b, fromScan, why) {
    b = band(b); shownBand = b;
    if (why === 'nextup') { nextUpFor = b; startedFor = ''; }   // v176
    else { if (fromScan || why) startedFor = b; else if (startedFor !== b) startedFor = '';   // v175: who started it stays up through a background redraw of this deer
      if (nextUpFor !== b) nextUpFor = ''; }
    if (rackView && rackView !== b) rackView = null;
    const d = deerList().filter(x => band(x.Band) === b).pop();
    if (d && scanMissed === b) scanMissed = '';
    /* v174: a scanned band the app does not have. The list is fetched once, in case this phone is
       behind; if it is still not there, it is a stop. */
    if (!d && fromScan && scanMissed !== b && navigator.onLine !== false) {
      scanMissed = b;
      frame('deer', 'Band ' + esc(b), '<div class="card"><span class="status" id="dlook">Looking for band ' + esc(b) + '…</span></div>', false, b);
      const back = () => { if (current === 'deer' && shownBand === b) showDeer(b, true); };
      refresh(true).then(back, back);
      return;
    }
    if (!d && fromScan) stopLocal('scan', b, '', 'Band ' + b + ' is not a deer the app has. It may be one digit off, released over a week ago, or never checked in.');
    if (!d) {
      frame('deer', 'Band ' + esc(b), '<div class="card"><div class="note warn">This band isn\'t in the app\'s list. It may have been released over a week ago, or the list needs refreshing.</div>' +
        '<button class="btn" id="dr">Refresh and try again</button> <button class="btn ghost" id="ds">Scan next</button></div>' + seenHtml(b), false, b);
      elOr('dr').onclick = async () => { await refresh(); showDeer(b); };
      elOr('ds').onclick = () => showScan();
      wireSeen();
      return;
    }
    if (fromScan) seenAdd(d);
    attCss();
    const u = d.Status === 'Hanging' ? urgency(d) : null;
    const head = u ? '<div class="card" style="background:' + u.colour + ';color:#fff;text-align:center;padding:18px 12px">' +
        '<div style="font-size:34px;font-weight:800;letter-spacing:2px">' + u.level.toUpperCase() + '</div>' +
        '<div style="font-size:17px;margin-top:4px">' + Math.floor(u.hours) + ' hours hung' + (d.Type === 'Donated' ? ' · donated: goes first' : '') + '</div>' +
        '<div style="font-size:14px;opacity:.9;margin-top:4px">' + (u.i >= 4 ? 'Over the maximum hold: tell a manager now.' : u.i === 3 ? 'Past the start-by time: process next.' : u.i === 2 ? 'Process today.' : u.i === 1 ? 'Process when there\'s room.' : 'Let it hang at least overnight.') + '</div></div>'
      : '<div class="card"><b>' + esc(d.Status === 'Processing' ? 'Being processed' : d.Status === 'Ready' ? 'Processed: ready for pickup or delivery' : d.Status) + '</b></div>';
    /* The band is the screen's identity, so moving from one deer to another is a navigation and
       lands at the top, while redrawing the same deer keeps the scroll. */
    const rack = rackView === b && antlerBandFor(d);
    /* v169: after a scan, Scan next is a bar along the bottom of the screen, so it and the most
       urgent line of Needs attention (right under the title) are both in view without scrolling. */
    frame('deer', 'Band ' + esc(band(d.Band)), nextUpHtml(d, nextUpFor === b) + startedHtml(d, startedFor === b) + attentionHtml(d) + (rack ? rackBanner(d) : head) + deerCard(d) + seenHtml(band(d.Band)) +
      '<div id="scanbar" style="position:sticky;bottom:0;z-index:5;margin:8px -16px 0;padding:8px 16px calc(8px + env(safe-area-inset-bottom));background:var(--paper,#F9F6EE);box-shadow:0 -1px 0 var(--line)">' +
      '<button class="btn" id="ds" style="width:100%;margin:0">Scan next</button></div>', false, band(d.Band));
    const c = $app.querySelector('[data-band]');
    c.querySelectorAll('[data-a]').forEach(x => x.onclick = () => act(x.dataset.a, d, c.querySelector('.form'), () => showDeer(b)));
    c.querySelectorAll('[data-nolugopen]').forEach(x => x.onclick = () => showNoLug());   // v181
    elOr('ds').onclick = () => showScan();
    startedWire(d, b);   // v175
    nextUpWire();        // v176
    wireSeen();
    /* A checklist button opens the fix on the card below and brings it into view. One the person
       signed in has no button for on the card is taken off the line. */
    $app.querySelectorAll('[data-att]').forEach(x => {
      const a = x.dataset.att;
      if (a === 'skullplaced') {
        x.onclick = async () => {
          try { const out = await call({ action: 'skullplaced', band: d.Band }); d['Skull in cooler'] = out.placed; ((st.home || {}).deer || []).forEach(x => { if (band(x.Band) === b) x['Skull in cooler'] = out.placed; }); save(); toast('Recorded: the head is in the original deer cooler.', true); showDeer(b); }
          catch (e) { toast(e.offline ? 'This needs signal. Try again in a moment.' : e.message); }
        };
        return;
      }
      const target = c.querySelector('[data-a="' + a + '"]') || (a === 'skin' ? c.querySelector('[data-a="skindone"]') : null);
      if (!target || target.disabled) { x.remove(); return; }
      x.onclick = () => { target.click(); const f = c.querySelector('.form'); if (f && f.scrollIntoView) f.scrollIntoView({ block: 'center' }); };
    });
    // The band's QR code opens this view. The tag is what gets compared with the deer at checkout,
    // so it is put on screen without a tap (v105).
    if (!rack) { const tb = c.querySelector('[data-a="tagshow"]'); if (tb) tb.click(); }
    // Arrived from a scan: open the form for what you are plainly about to do. Clicking the real
    // button rather than calling act() keeps the clock-in nudge and everything else that hangs
    // off it.
    if (fromScan && !rack && !(d.Status === 'Processing' && !onDeer(d))) {   // v175: somebody else's deer opens no form by itself
      const auto = outAction(d);
      const btn = auto && c.querySelector('[data-a="' + auto + '"]');
      if (btn) btn.click();
      // v169: opening that form must not carry the screen down past Needs attention.
      window.scrollTo(0, 0);
    }
  }
  /* ---------- v161: the scanner ----------
     One camera stream for the session (scanStream). Scanning a band, "Scan next" and the list of
     deer scanned all use it without asking again; it is only closed when the person leaves the
     scanner and the deer it opened, or the app goes to the background. Decoding runs only while
     the scanner is showing. */
  let scanStream = null, scanLoop = null, scanAudio = null, scanTorch = false, scanLast = '', scanGen = 0;
  const streamLive = () => !!(scanStream && scanStream.getVideoTracks().some(t => t.readyState === 'live'));
  function pauseScan() { if (scanLoop) { clearTimeout(scanLoop); scanLoop = null; } }
  function stopScan() { pauseScan(); if (scanStream) { scanStream.getTracks().forEach(t => t.stop()); scanStream = null; } scanTorch = false; }
  window.__hgScanStream = () => ({ live: streamLive(), tracks: scanStream ? scanStream.getTracks().length : 0 });   // for the tests
  document.addEventListener('visibilitychange', () => { if (document.hidden) stopScan(); });
  setInterval(() => { if (scanStream && current !== 'scan' && current !== 'deer' && current !== 'tally' && current !== 'startmany' && current !== 'skulls') stopScan(); }, 1000);   // v173: the tally keeps it on; v174: and Start several
  /* What a decoded code does. A band's link opens that deer here, in the app; nothing is ever
     handed to the browser. Anything else is said to be not a band, and the camera keeps looking. */
  function scanned(text) {
    const m = String(text || '').match(/[#&]d=([^&]+)/);
    if (!m) { const el = document.getElementById('sm'); if (el) el.innerHTML = '<div class="note warn">That QR code isn\'t a Home Ground band.</div>'; return false; }
    let rb = m[1]; try { rb = decodeURIComponent(rb); } catch (e) { /* as it is */ }
    pauseScan(); scanLast = String(text);
    const isRack = /[#&]r=1/.test(String(text));
    rackView = isRack ? band(rb) : null;
    showDeer(rb, true);
    return true;
  }
  window.__hgScan = scanned;   // so a test can scan a band without a camera
  /* It worked: a buzz where the phone can, a short beep, and the frame held still for a moment. */
  function scanCheer(v) {
    try { if (navigator.vibrate) navigator.vibrate(60); } catch (e) {}
    try { if (scanAudio) { const o = scanAudio.createOscillator(), g = scanAudio.createGain(); o.frequency.value = 1320; g.gain.value = 0.08;
      o.connect(g); g.connect(scanAudio.destination); o.start(); o.stop(scanAudio.currentTime + 0.09); } } catch (e) {}
    try { const fz = document.getElementById('sfreeze'); if (fz && v && v.videoWidth) { fz.width = v.videoWidth; fz.height = v.videoHeight;
      fz.getContext('2d').drawImage(v, 0, 0); fz.hidden = false; document.getElementById('sbox').classList.add('ok'); } } catch (e) {}
  }
  const SCAN_HELP = '<div class="card" id="scamhelp"><b>Let the app use the camera</b>' +
    '<p class="status" style="margin-top:6px"><b>Safari:</b> tap <b>aA</b> at the left of the address bar, then <b>Website Settings</b>, then <b>Camera</b>, and choose <b>Allow</b>. ' +
    'For every site at once: iPhone <b>Settings</b> &rsaquo; <b>Apps</b> &rsaquo; <b>Safari</b> &rsaquo; <b>Camera</b> &rsaquo; <b>Allow</b>.</p>' +
    '<p class="status"><b>The app on your Home Screen:</b> it follows the Safari setting above. If it still asks, it asks once each time the app is opened, not for every band.</p>' +
    '<p class="status"><b>Chrome:</b> iPhone <b>Settings</b> &rsaquo; <b>Apps</b> &rsaquo; <b>Chrome</b> &rsaquo; turn <b>Camera</b> on. Then in Chrome tap the icon at the left of the address bar, <b>Permissions</b>, and turn <b>Camera</b> on.</p>' +
    '<p class="status">Then come back and tap Scan a band again. Or use <b>Take a photo</b> or type the band number, below.</p></div>';
  async function cameraState() {
    try { if (navigator.permissions && navigator.permissions.query) return (await navigator.permissions.query({ name: 'camera' })).state; } catch (e) {}
    return '';
  }
  async function openCamera() {
    if (streamLive()) return scanStream;
    const want = { video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 30 } }, audio: false };
    try { scanStream = await navigator.mediaDevices.getUserMedia(want); }
    catch (e) { if (/Overconstrained/i.test(e.name || '')) scanStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false }); else throw e; }
    // Keep refocusing on whatever is in front of it, where the phone lets the page ask.
    try { const t = scanStream.getVideoTracks()[0], c = t.getCapabilities ? t.getCapabilities() : {};
      if (c.focusMode && c.focusMode.indexOf('continuous') >= 0) await t.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }); } catch (e) {}
    return scanStream;
  }
  async function showScan() {
    pauseScan();
    const gen = ++scanGen;   // a later opening of the scanner wins; an earlier one still waiting stops
    const gone = () => gen !== scanGen || current !== 'scan';
    if (!scanAudio) { try { const AC = window.AudioContext || window.webkitAudioContext; if (AC) scanAudio = new AC(); } catch (e) { scanAudio = null; } }
    try { if (scanAudio && scanAudio.state === 'suspended') scanAudio.resume(); } catch (e) {}
    /* v169 (Joe: "The Scan a band screen is too tall and makes us scroll"): the camera is 40% of the
       screen's height, the three ways in are one row, the number box opens only when asked for,
       and the deer scanned are one line. Fits 390 x 844 and an iPad without scrolling. */
    frame('scan', 'Scan a band', '<div class="card" style="padding:10px"><div id="swrap" style="position:relative;border-radius:12px;overflow:hidden;background:#000;height:40vh;height:40svh;min-height:220px">' +
      '<video id="sv" playsinline muted autoplay style="width:100%;height:100%;object-fit:cover;display:block"></video>' +
      '<canvas id="sfreeze" hidden style="position:absolute;inset:0;width:100%;height:100%;object-fit:cover"></canvas>' +
      '<div id="sbox" style="position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);border:3px solid rgba(255,255,255,.9);border-radius:10px;box-shadow:0 0 0 2000px rgba(0,0,0,.28);pointer-events:none"></div></div>' +
      '<p class="status center" id="stip" style="margin:6px 0 0">Hold the band flat, about 4 to 6 inches away.</p><div id="sm"></div>' +
      '<div id="snoread" hidden></div>' +
      '<div class="srow" style="display:flex;gap:6px;margin-top:6px">' +
        '<label class="btn alt" for="sphoto" id="sphotobtn" style="flex:1;margin:0;text-align:center;padding:10px 6px;font-size:15px">Take a photo</label>' +
        '<button type="button" class="btn ghost" id="stype" style="flex:1;margin:0;padding:10px 6px;font-size:15px">Type the number</button>' +
        '<button type="button" id="storch" hidden class="btn ghost" style="flex:1;margin:0;padding:10px 6px;font-size:15px">Flashlight</button></div>' +
      '<input id="sphoto" type="file" accept="image/*" capture="environment" hidden>' +
      '<div id="sbrow" hidden style="display:flex;gap:6px;margin-top:6px"><label for="sb" class="sr-only" style="position:absolute;left:-9999px">Band number</label>' +
        '<input id="sb" type="text" placeholder="Band number" autocapitalize="characters" autocorrect="off" autocomplete="off" spellcheck="false" inputmode="numeric" enterkeyhint="go" style="flex:1;margin:0">' +
        '<button class="btn" id="sg" style="margin:0">Open</button></div></div>' +
      seenHtml(''));
    if (!document.getElementById('scan-css')) { const c = document.createElement('style'); c.id = 'scan-css'; c.textContent = '#sbox.ok{border-color:#2fbf4f;box-shadow:0 0 0 2000px rgba(0,0,0,.45)}'; document.head.appendChild(c); }
    wireSeen();
    const msg = h => { const el = document.getElementById('sm'); if (el) el.innerHTML = h; };
    // Each of these may run after a wait, when the person has already gone to another screen.
    // v169: "Not reading?" is the tip itself, and Take a photo is lit, rather than a new line pushing the screen down.
    const offer = () => { const el = document.getElementById('snoread'); if (el && el.hidden) { el.hidden = true; el.dataset.on = '1';
      const tip = document.getElementById('stip'); if (tip) tip.innerHTML = '<b>Not reading?</b> Take a photo of the band instead.';
      const pb = document.getElementById('sphotobtn'); if (pb) { pb.classList.remove('alt'); pb.style.outline = '3px solid var(--warn,#B8600F)'; } } };
    const typeBox = (open, focus) => { const row = document.getElementById('sbrow'); if (!row) return; row.hidden = !open; row.style.display = open ? 'flex' : 'none';
      if (open && focus) document.getElementById('sb').focus(); };
    { const ty = document.getElementById('stype'), row = document.getElementById('sbrow');
      if (ty && row) ty.onclick = () => typeBox(row.hidden, true); }
    { const sbi = document.getElementById('sb'); if (sbi) sbi.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); document.getElementById('sg').click(); } }); }
    elOr('sg').onclick = () => { const v = document.getElementById('sb').value.trim(); if (!v) return;
      // v181 (backend 158): "lug 1" or "L1" finds the deer in that lug, or the one the Lug Log puts there.
      { const lm = v.match(LUG_Q); if (lm) { const k = parseInt(lm[1], 10); msg('<p class="status">Looking up lug ' + k + '…</p>');
        lugFind(k).then(f => { if (f.band) { pauseScan(); showDeer(f.band, true); } else msg('<div class="note warn" data-lugnone>' + esc(f.say) + '</div>'); }); return; } }
      pauseScan(); showDeer(v, true); };
    // Take a photo: the phone's own camera, read at full size with the same passes.
    elOr('sphoto').onchange = async e => {
      const f = e.target.files && e.target.files[0]; if (!f) return;
      msg('<p class="status">Reading the photo…</p>');
      try {
        const r = await window.HGScanDecode.still(f);
        e.target.value = '';
        if (r.text && scanned(r.text)) return;
        if (!r.text) msg('<div class="note warn" id="sphotono">No band code found in that photo. Try again closer, with the band flat and in good light, or type the band number.</div>');
      } catch (x) { msg('<div class="note warn">That photo could not be read: ' + esc(x.message) + '</div>'); }
    };
    if (!window.HGScanDecode) { msg('<div class="note warn">The band reader is not on this phone yet. Type the band number below.</div>'); typeBox(true); return; }
    window.HGScanDecode.ready().catch(() => {});
    // Asking again when the answer is already no only shows a dead prompt: say how to change it.
    const state = await cameraState();
    if (gone()) return;
    if (state === 'denied' && !streamLive()) { msg(SCAN_HELP); offer(); typeBox(true); return; }   // v169: no camera, so the number box is open
    try { await openCamera(); }
    catch (e) {
      const no = /Permission|NotAllowed|Security/i.test((e.name || '') + (e.message || ''));
      msg(no ? SCAN_HELP : '<div class="note warn" id="scamno">The camera did not start on this device. Take a photo or type the band number below.</div>');
      offer(); typeBox(true); return;   // v169: no camera, so the number box is open
    }
    if (gone()) return;
    const v = document.getElementById('sv');
    v.srcObject = scanStream; await v.play().catch(() => {});
    if (gone()) return;
    // The guide box is the square that is read: 70% of the picture's shorter side.
    /* v169: the picture fills a box of its own height (object-fit: cover), so the read square is
       worked out in screen pixels from how much the picture was scaled. */
    const sizeBox = () => { const b = document.getElementById('sbox'), w = document.getElementById('swrap'); if (!b || !w || !v.videoWidth) return;
      const W = w.clientWidth, H = w.clientHeight, k = Math.max(W / v.videoWidth, H / v.videoHeight), side = Math.min(v.videoWidth, v.videoHeight) * 0.7 * k;
      b.style.width = Math.round(Math.min(side, W - 8)) + 'px'; b.style.height = Math.round(Math.min(side, H - 8)) + 'px'; };
    if (v.readyState >= 1) sizeBox(); v.onloadedmetadata = sizeBox; window.addEventListener('resize', sizeBox);
    // A flashlight button, only where the phone lets a page turn the torch on.
    try { const t = scanStream.getVideoTracks()[0], c = t.getCapabilities ? t.getCapabilities() : {};
      if (c.torch) { const tb = document.getElementById('storch'); tb.hidden = false; tb.textContent = scanTorch ? 'Flashlight off' : 'Flashlight';
        tb.onclick = async () => { try { scanTorch = !scanTorch; await t.applyConstraints({ advanced: [{ torch: scanTorch }] }); tb.textContent = scanTorch ? 'Flashlight off' : 'Flashlight'; } catch (x) { scanTorch = false; tb.hidden = true; } }; } } catch (e) {}
    const started = Date.now();
    let busy = false;
    const tick = async () => {
      scanLoop = null;
      if (gone() || !streamLive()) return;
      const t0 = Date.now();
      if (!busy && v.readyState >= 2 && v.videoWidth) {
        busy = true;
        try {
          const r = await window.HGScanDecode.frame(v, 0.7);
          /* "Scan next" with the last band still in front of the camera would open it again at
             once: for two seconds the band just opened is not taken again. */
          if (r.text && current === 'scan' && !(r.text === scanLast && Date.now() - started < 2000)) {
            if (/[#&]d=/.test(r.text)) { scanCheer(v); setTimeout(() => { if (current === 'scan') scanned(r.text); }, 350); return; }
            scanned(r.text);
          }
        } catch (e) { /* the next frame tries again */ }
        busy = false;
      }
      if (Date.now() - started > 4000) offer();
      // About twelve frames a second, whatever a frame cost.
      scanLoop = setTimeout(tick, Math.max(10, 83 - (Date.now() - t0)));
    };
    tick();
  }

  /* ---------- booking your time (start and end, first come first served) ---------- */
  const toMin = hm => { const [h, m] = String(hm).split(':').map(Number); return h * 60 + (m || 0); };
  const fromMin = n => Math.floor(n / 60) + ':' + pad(n % 60);
  let bookDay = null, bookPick = null, bookKind = 'Processing';
  function bookCss() {
    if (document.getElementById('book-css')) return;
    const st_ = document.createElement('style'); st_.id = 'book-css';
    st_.textContent = '.chips{display:flex;gap:6px;overflow-x:auto;padding:4px 0 8px;margin:0 -2px}' +
      '.chips button{flex:0 0 auto;border:1px solid var(--line);background:#fff;border-radius:10px;padding:8px 10px;font-size:14px;cursor:pointer;color:var(--ink);text-align:center;line-height:1.2}' +
      '.chips button.on{background:var(--green);color:var(--on-green);border-color:var(--green)}.chips button small{display:block;font-size:11px;opacity:.8}' +
      '.tl{position:relative;height:34px;border-radius:8px;overflow:hidden;display:flex;border:1px solid var(--line);margin-top:6px}.tl i{flex:1;display:block}' +
      '.tl .win{position:absolute;top:0;bottom:0;border:3px solid var(--ink);border-radius:6px;pointer-events:none}' +
      '.tlx{position:relative;height:16px;font-size:11px;color:var(--muted)}.tlx span{position:absolute;transform:translateX(-50%)}' +
      '.key{display:flex;gap:10px;flex-wrap:wrap;font-size:12px;color:var(--muted);margin-top:6px}.key b{display:inline-block;width:12px;height:12px;border-radius:3px;vertical-align:-2px;margin-right:4px}' +
      '.who{display:flex;justify-content:space-between;align-items:center;gap:8px;padding:8px 0;border-top:1px solid var(--line)}' +
      '.who .btn{padding:8px 12px;font-size:14px}.pickrow{display:flex;gap:10px}.pickrow label{flex:1}' +
      '.sugg .btn{display:block;width:100%;margin:8px 0;text-align:left}#bk-go:disabled{opacity:.35;cursor:default}';
    document.head.appendChild(st_);
  }
  const shade = (n, max, past) => past ? '#E4DED2' : n >= max ? '#C0392B' : n === 0 ? '#EEF0E0' : n >= max - 1 ? '#E0A526' : ['#D3D8B0', '#B3BB80', '#8C9652', '#69722F'][Math.min(3, Math.floor((n - 1) * 4 / Math.max(1, max - 2)))];

  async function showShifts(data, msg, kind) {
    bookCss();
    if (kind) bookKind = kind === 'Skinning' ? 'Skinning' : 'Processing';
    const skinning = bookKind === 'Skinning';
    frame('shifts', 'Book your time', '<div id="sched"><p class="status">Loading…</p></div>');
    const box = document.getElementById('sched');
    try { if (!data) data = await call({ action: 'shifts', kind: bookKind }); }
    catch (e) { box.innerHTML = '<div class="note bad">' + esc(e.offline ? 'Booking needs signal.' : e.message) + '</div>'; return; }
    if (data.kind) bookKind = data.kind;
    if (st.home && data.myShifts) { st.home.myShifts = data.myShifts; save(); }   // keep Home's "Next booking" current
    if (st.home && data.skinRoom) { st.home.skinRoom = data.skinRoom; save(); }
    const o0 = toMin(data.open.start), o1 = toMin(data.open.end), step = data.step, max = data.max, n = Math.round((o1 - o0) / step);
    const now = new Date(), nowMin = now.getHours() * 60 + now.getMinutes(), todayIso = data.days[0].date;
    if (!data.days.some(d => d.date === bookDay)) bookDay = todayIso;
    const day = data.days.find(d => d.date === bookDay), isToday = bookDay === todayIso;
    const pastIdx = i => isToday && o0 + (i + 1) * step <= nowMin;
    const myDay = day.people.filter(p => p.mine);
    const firstStart = isToday ? Math.max(o0, Math.ceil((nowMin + 1) / step) * step) : o0;
    // default pick: keep the last one if it still makes sense, otherwise the first 4 hours that fit
    if (!bookPick || bookPick.date !== bookDay || toMin(bookPick.start) < firstStart) {
      const len = Math.min(4 * 60, o1 - firstStart);
      bookPick = { date: bookDay, start: fromMin(firstStart), end: fromMin(Math.max(firstStart + step, firstStart + len)) };
    }
    const mine = data.myShifts || [];
    const startOpts = [], endOpts = [];
    for (let t = firstStart; t < o1; t += step) startOpts.push(t);
    for (let t = firstStart + step; t <= o1; t += step) endOpts.push(t);
    const opt = (list, sel) => list.map(t => '<option value="' + fromMin(t) + '"' + (fromMin(t) === sel ? ' selected' : '') + '>' + t12(fromMin(t)) + '</option>').join('');
    const hours = []; for (let t = Math.ceil(o0 / 60) * 60; t <= o1; t += 120) hours.push(t);

    const room = data.skinRoom || { room: 0, cap: 0, hanging: 0 };
    box.innerHTML =
      '<div class="tabs"><button data-kind="Processing"' + (skinning ? '' : ' class="on"') + '>Processing</button>' +
      '<button data-kind="Skinning"' + (skinning ? ' class="on"' : '') + '>Skinning</button></div>' +
      (msg ? '<div class="note ' + (msg.bad ? 'bad' : 'ok') + '">' + esc(msg.text) + '</div>' : '') +
      /* The limit on skinning ahead is hanging space for the skinned carcass, which is MHU-2's
         cooler portion first and MHU-1's after it — not MHU #1 alone, which is what this used to
         say. The split is shown because the person reading it is deciding where to put the next
         one. */
      (skinning ? '<div class="note ' + (room.room <= 0 ? 'bad' : room.room <= 2 ? 'warn' : 'ok') + '">' +
        (room.room <= 0 ? '<b>Nowhere to hang another carcass.</b> MHU-2 and MHU-1 are holding ' + room.hanging +
            ' between them. Nothing more can be skinned ahead until some are processed.'
          : 'Hanging space: <b>' + room.hanging + ' of ' + room.cap + '</b> used' +
            (room.mhu2 === undefined ? '' : ' (MHU-2 ' + room.mhu2 + ', MHU-1 ' + room.mhu1 + ')') +
            ' · room for ' + room.room + ' more.') + '</div>' : '') +
      '<div class="card"><b>Your bookings</b>' + (mine.length ? mine.map(x => '<div class="who"><div>' + esc(dayName(x.date)) + ' · ' + t12(x.starts) + '–' + t12(x.ends) +
        (x.kind === 'Skinning' ? ' <span class="tag">SKINNING</span>' : '') + '</div>' +
        '<button class="btn ghost" data-cancel="' + esc(x.id) + '">Cancel</button></div>').join('') : '<div class="status">None booked.</div>') +
      '<div class="status" style="margin-top:6px">Pick your own start and end time. First come, first served: no more than ' + max + ' ' +
      (skinning ? 'skinners' : 'processors') + ' booked at the same moment' +
      (skinning ? ', and skinning places are separate from processing places' : '') +
      '. Cancel any time before you start. Clock in when you arrive.' +
      (skinning ? ' Skinning is paid at $' + esc(nz(S().skinRate, 25)) + ' a deer skinned.' : '') +
      '</div></div>' +
      '<div class="chips">' + data.days.map(d => {
        const peak = Math.max(0, ...d.counts);
        return '<button data-day="' + d.date + '" class="' + (d.date === bookDay ? 'on' : '') + '">' + esc(dayName(d.date).split(',')[0]) + '<small>' + esc(dayName(d.date).split(', ')[1] || '') + '</small>' +
          '<small>' + (peak >= max ? 'full at times' : d.people.length ? d.people.length + ' booked' : 'open') + '</small></button>';
      }).join('') + '</div>' +
      '<div class="card"><b>' + esc(dayName(bookDay)) + '</b> <span class="status">' + t12(data.open.start) + ' to ' + t12(data.open.end) + '</span>' +
      '<div class="tl" id="tl">' + day.counts.map((c, i) => '<i style="background:' + shade(c, max, pastIdx(i)) + '" title="' + t12(fromMin(o0 + i * step)) + ': ' + c + ' of ' + max + '"></i>').join('') + '<div class="win" id="win"></div></div>' +
      '<div class="tlx">' + hours.map(t => '<span style="left:' + ((t - o0) / (o1 - o0) * 100) + '%">' + t12(fromMin(t)).replace(':00', '').replace(' ', '') + '</span>').join('') + '</div>' +
      '<div class="key"><span><b style="background:#EEF0E0"></b>open</span><span><b style="background:#8C9652"></b>some booked</span><span><b style="background:#E0A526"></b>1 place left</span><span><b style="background:#C0392B"></b>full</span></div>' +
      (day.people.length ? day.people.map(p => '<div class="who"><div>' + (p.mine ? '<b>You</b>' : esc(p.name)) + ' · ' + t12(p.starts) + '–' + t12(p.ends) + '</div>' +
        ((p.mine || isMgr()) && !(isToday && toMin(p.starts) <= nowMin) ? '<button class="btn ghost" data-cancel="' + esc(p.id) + '">Cancel</button>' : '') + '</div>').join('')
        : '<div class="status" style="margin-top:8px">Nobody booked yet.</div>') + '</div>' +
      (startOpts.length && !(skinning && room.room <= 0) ? '<div class="card"><b>Book ' + (skinning ? 'skinning time' : 'a time') + ' on ' + esc(dayName(bookDay)) + '</b>' +
        '<div class="pickrow"><label>Start<select id="bk-s">' + opt(startOpts, bookPick.start) + '</select></label><label>End<select id="bk-e">' + opt(endOpts, bookPick.end) + '</select></label></div>' +
        '<div id="bk-msg"></div><button class="btn wide" id="bk-go" style="width:100%;margin-top:10px">Book</button>' +
        (isMgr() ? '<button class="plain" id="bk-cover">Ask for ' + (skinning ? 'skinners' : 'cover') + ' for this time</button>' : '') + '<div id="bk-sugg" class="sugg"></div></div>'
        : skinning && room.room <= 0 ? '<div class="card"><div class="status">Book processing time instead: that is what frees MHU #1 up.</div></div>'
        : '<div class="card"><div class="status">Booking for today has closed. Pick another day above.</div></div>');
    box.querySelectorAll('[data-kind]').forEach(b => b.onclick = () => { if (b.dataset.kind !== bookKind) { bookKind = b.dataset.kind; bookPick = null; showShifts(); } });

    const go = async (b, body, done) => {
      if (b) b.disabled = true;
      try { const out = await call(body); if (done) done(out); }
      catch (e) { if (b) b.disabled = false; toast(e.offline ? 'Needs signal.' : e.message); }
    };
    const book = (b, pick) => go(b, { action: 'book', date: pick.date, start: pick.start, end: pick.end, kind: bookKind }, out => {
      if (out.conflict) {   // someone got there first: show the server's view and its alternatives
        bookDay = pick.date; bookPick = pick;
        showShifts(out, { bad: true, text: out.conflict.message + ' Pick one of the open times below.' }, bookKind);
        setTimeout(() => sugg(out.conflict.suggestions), 0);
        return;
      }
      bookPick = null;
      showShifts(out, { text: (bookKind === 'Skinning' ? 'Skinning booked: ' : 'Booked: ') + dayName(out.booked.date) + ', ' + t12(out.booked.start) + '–' + t12(out.booked.end) + '.' }, bookKind);
    });
    box.querySelectorAll('[data-day]').forEach(b => b.onclick = () => { bookDay = b.dataset.day; showShifts(data, null, bookKind); });
    box.querySelectorAll('[data-cancel]').forEach(b => b.onclick = () => { go(b, { action: 'cancel', id: b.dataset.cancel }, out => showShifts(out, { text: 'Canceled.' }, out.kind)); });
    const sugg = list => {
      const el = document.getElementById('bk-sugg'); if (!el) return;
      el.innerHTML = list && list.length ? '<div class="status" style="margin-top:8px">Open times the same length:</div>' + list.map((x, i) =>
        '<button class="btn ghost" data-sg="' + i + '">Book ' + esc(x.date === bookDay ? 'this day' : dayName(x.date)) + ', ' + t12(x.start) + '–' + t12(x.end) + '</button>').join('')
        : list ? '<div class="status" style="margin-top:8px">No open time that long nearby. Try a shorter booking or another day.</div>' : '';
      el.querySelectorAll('[data-sg]').forEach(b => b.onclick = () => book(b, list[+b.dataset.sg]));
    };
    if (!startOpts.length) return;
    const sEl = document.getElementById('bk-s'), eEl = document.getElementById('bk-e'), mEl = document.getElementById('bk-msg'), gEl = document.getElementById('bk-go'), win = document.getElementById('win');
    // client-side check, same rules as the server (the server has the final say)
    const countsFor = d => { const dd = data.days.find(x => x.date === d); return dd ? dd.counts : null; };
    const fitsAt = (d, a, b) => {
      const c = countsFor(d); if (!c || a < o0 || b > o1) return false;
      if (d === todayIso && a <= nowMin) return false;
      const dd = data.days.find(x => x.date === d);
      if (dd.people.some(p => p.mine && a < toMin(p.ends) && b > toMin(p.starts))) return false;
      for (let t = a; t < b; t += step) if (c[Math.floor((t - o0) / step)] >= max) return false;
      return true;
    };
    const suggest = (a, b) => {
      const out = []; let before = null, after = null;
      for (let k = step; k <= o1 - o0 && !(before && after); k += step) {
        if (!before && fitsAt(bookDay, a - k, b - k)) before = { date: bookDay, start: fromMin(a - k), end: fromMin(b - k) };
        if (!after && fitsAt(bookDay, a + k, b + k)) after = { date: bookDay, start: fromMin(a + k), end: fromMin(b + k) };
      }
      if (before) out.push(before); if (after) out.push(after);
      const i0 = data.days.findIndex(x => x.date === bookDay);
      for (let i = i0 + 1; i < data.days.length && out.length < 3; i++) if (fitsAt(data.days[i].date, a, b)) out.push({ date: data.days[i].date, start: fromMin(a), end: fromMin(b) });
      return out;
    };
    const check = () => {
      let a = toMin(sEl.value), b = toMin(eEl.value);
      if (b <= a) { b = Math.min(o1, a + Math.max(60, toMin(bookPick.end) - toMin(bookPick.start))); eEl.value = fromMin(b); }
      bookPick = { date: bookDay, start: fromMin(a), end: fromMin(b) };
      win.style.left = ((a - o0) / (o1 - o0) * 100) + '%'; win.style.width = ((b - a) / (o1 - o0) * 100) + '%';
      const len = (b - a) / 60, own = myDay.find(p => a < toMin(p.ends) && b > toMin(p.starts));
      let full = []; for (let t = a; t < b; t += step) if (day.counts[Math.floor((t - o0) / step)] >= max) full.push(t);
      let peak = 0; for (let t = a; t < b; t += step) peak = Math.max(peak, day.counts[Math.floor((t - o0) / step)]);
      const lenTxt = (len === Math.floor(len) ? len : len.toFixed(2).replace(/0$/, '')) + ' hour' + (len === 1 ? '' : 's');
      let bad = '';
      if (len < data.minHrs) bad = 'The shortest booking is ' + data.minHrs + ' hour' + (data.minHrs === 1 ? '' : 's') + '.';
      else if (len > data.maxHrs) bad = 'The longest booking is ' + data.maxHrs + ' hours.';
      else if (own) bad = 'You already have ' + t12(own.starts) + '–' + t12(own.ends) + ' this day.';
      if (bad) { mEl.innerHTML = '<div class="note bad">' + esc(bad) + '</div>'; gEl.disabled = true; sugg(null); return; }
      if (full.length) {
        mEl.innerHTML = '<div class="note bad">Full from ' + t12(fromMin(full[0])) + ' to ' + t12(fromMin(full[full.length - 1] + step)) + ': already ' + max + ' processors booked. That time is blocked.</div>';
        gEl.disabled = true; sugg(suggest(a, b)); return;
      }
      mEl.innerHTML = '<div class="note ok">' + lenTxt + ' · open. Busiest point: ' + peak + ' of ' + max + ' booked' + (peak === max - 1 ? ' (you\'d take the last place)' : '') + '.</div>';
      gEl.disabled = false; sugg(null);
    };
    sEl.onchange = eEl.onchange = check; check();
    gEl.onclick = () => book(gEl, bookPick);
    const cov = document.getElementById('bk-cover');
    if (cov) cov.onclick = () => go(cov, { action: 'cover', date: bookPick.date, start: bookPick.start, end: bookPick.end, kind: bookKind }, out => { cov.textContent = 'Sent to ' + out.sent + ' phone' + (out.sent === 1 ? '' : 's'); });
  }
  /** Donated deer: reserve the next MassWildlife package number before grinding.

      This used to replace the whole form with a red box when it failed, which left Graham on
      6 November standing at the bench with a deer he could not finish and a panel with no buttons
      on it: the only escape was to leave the deer and come back, which dropped him straight into
      the same branch again. A failure has to leave a way forward, always. So: the error, a Try
      again, a way back to the finish form, and — when another donated deer really is holding the
      numbers — its band and a button straight to it, because "finish that one first" is no use to
      somebody who cannot see which one it is. */
  /* v171: Start packaging (it was "Get package numbers") asks who is grinding and packaging, then draws the number. */
  function grindAsk(d, box, after) {
    if (!box) return grind(d, box, after);
    box.innerHTML = '<div class="card" style="margin:0"><b>Start packaging (get package numbers)</b>' +
      crewPick('gcrew', 'Packaging crew <span class="hint">everyone grinding and packaging this deer; they share the $' + esc(nz(S().packRate, 50)) + ' grind and package rate evenly</span>', d['Packaging crew'], { stage: 'packaging' }) +
      '<button class="btn" id="gpok" data-crewfor="gcrew" data-crewbase="Start packaging" style="margin-top:10px">Start packaging</button> <button class="btn ghost" id="gpx">Cancel</button></div>';   // v174: the button names the crew
    wireCrew(box);
    elOr('gpx').onclick = () => { box.innerHTML = ''; };
    elOr('gpok').onclick = () => grind(d, box, after, crewRead('gcrew'));
  }
  async function grind(d, box, after, crew) {
    const back = () => act('finish', d, box, after);
    box.innerHTML = '<p class="status">Getting package numbers…</p>' +
      '<button class="btn ghost" id="gx" style="margin-top:10px">Cancel</button>';
    { const x = document.getElementById('gx'); if (x) x.onclick = back; }
    try {
      const out = await call(Object.assign({ action: 'grind', band: d.Band, tagOk: !!(st.packing && st.packing.band === band(d.Band)) }, crew ? { crew: crew } : {}));
      st.floorDay = isoDate(new Date());
      (st.home.deer || []).forEach(x => { if (band(x.Band) === band(out.band) && x.Status !== 'Released') { x['First pack #'] = out.first; if (crew) x['Packaging crew'] = crew.join(', '); } });
      if (crew) d['Packaging crew'] = crew.join(', ');
      st.home.packs = { next: st.home.packs && st.home.packs.next, grinder: { band: band(out.band), first: out.first } };
      save(); (after || showBoard)();
      toast('Label packages from ' + out.first + ', in order.', true);
    } catch (e) {
      // The backend names the blocking deer in its message; pull the band back out of it so the
      // way to that deer can be one tap rather than a hunt through the board.
      const m = /Band (\d{10}) is on the grinder/.exec(e.message || '');
      box.innerHTML = '<div class="note bad">' +
        esc(e.offline ? 'Package numbers need signal — they are drawn from the state’s sequence, so they cannot be given out offline. The deer stays on the bench; try again when you are connected.' : e.message) +
        '</div>' +
        (m ? '<button class="btn" id="gother">Open ' + esc(m[1]) + '</button> ' : '') +
        '<button class="btn" id="gretry">Try again</button> ' +
        '<button class="btn ghost" id="gback">Back to finishing ' + esc(band(d.Band)) + '</button>';
      const on = (id, fn) => { const el = document.getElementById(id); if (el) el.onclick = fn; };
      on('gother', () => showDeer(m[1]));
      on('gretry', () => grind(d, box, after, crew));
      on('gback', back);
    }
  }   // no browser dialogs: cancelling is one tap and can be re-booked

  /* ---------- messages ---------- */
  /* v130 (backend 117): every hunter who has texted the line in the last three days, newest
     first, and which of them is waiting on us. Managers and intake. */
  /* v151 (backend 135): what kind of text it is. Drop-off, Hunter inquiry or Not a hunter. */
  const CAT_WORD = { 'Drop-off': 'Drop-off', 'Hunter inquiry': 'Inquiry', 'Not a hunter': 'Not a hunter' };
  const catPill = c => !CAT_WORD[c] ? '' : ' <span class="pill' + (c === 'Hunter inquiry' ? ' wait' : '') + '" data-cat="' + esc(c) + '"' +
    (c === 'Not a hunter' ? ' style="background:#e9e9e6;color:#555"' : '') + '>' + CAT_WORD[c] + '</span>';
  async function showHunterInbox(which) {
    /* v152: three lists, no tabs. Hunters (the icon) is every conversation the line sorted as
       a drop-off. Inquiry (its own icon) is the hunters' questions. Other messages is what the
       line sorted as not from a hunter: nobody was notified, and it is opened from the bottom
       of Inquiry by managers and intake. */
    const other = which === 'other', inq = which === 'inquiry';
    /* v155: Numbers to approve is reached from here by a manager. On top when one is waiting. */
    const nAp = inq && isMgr() ? Math.max(0, Math.round(Number(((st.home || {}).conf || {}).approve) || 0)) : 0;
    frame('hunterinbox', other ? 'Other messages' : inq ? 'Inquiries' : 'Messages from hunters',
      (nAp ? '<button class="btn alt" id="hbox-n" style="width:100%;margin-bottom:10px">Numbers to approve (' + nAp + ')</button>' : '') +
      '<p class="status">' + (other ? 'Texts the line sorted as not from a hunter: vendors, landowners, press, wrong numbers, spam. Nobody was notified. ' +
        'Open one to move it if it was sorted wrong.'
        : (inq ? 'Questions hunters texted to the Home Ground line: hours, pickups, anything that is not a deer on its way. '
          : 'Hunters who texted the Home Ground line about a deer coming in. ') + 'A reply goes out from that number, never from your own. ' +
      'A conversation stays with whoever started it, and the hunter’s texts go to that one person.') + '</p>' +
      '<div id="hbox" class="card"><span class="status">Loading…</span></div>' +
      (inq && isMgr() && !nAp ? '<button class="plain" id="hbox-n" style="display:block;margin:14px auto 0;padding:10px">Numbers to approve</button>' : '') +
      (inq && atDoor() ? '<button class="plain" id="hbox-o" style="display:block;margin:14px auto 0;padding:10px">Other messages</button>' : '') +
      (other ? '<button class="btn ghost" id="hbox-back" style="width:100%;margin-top:10px">Back to Inquiry</button>' : ''));
    const ho = document.getElementById('hbox-o'), hb = document.getElementById('hbox-back');
    if (ho) ho.onclick = () => showHunterInbox('other');
    { const hn = document.getElementById('hbox-n'); if (hn) hn.onclick = () => showConfOwed(); }
    if (hb) hb.onclick = () => showHunterInbox('inquiry');
    const box = document.getElementById('hbox');
    try {
      const out = await call(other ? { action: 'hunterinbox', box: 'other' } : { action: 'hunterinbox' });
      if (ho && document.getElementById('hbox-o') === ho && out.others) ho.textContent = 'Other messages (' + out.others + ')';
      if (!document.getElementById('hbox')) return;
      // The backend sends drop-offs and inquiries together; each list keeps its own.
      const list = other ? out.threads : out.threads.filter(t => (t.cat === 'Hunter inquiry') === inq);
      box.innerHTML = list.length ? list.map((t, i) =>
        /* v135 (backend 123): by number for the people who see numbers; an owner who does not is
           sent his conversation's drop-off or deer instead. And whose it is. */
        '<button class="plain row-btn" ' + (t.phone ? 'data-hp="' + esc(t.phone) + '"' : t.drop ? 'data-hd="' + esc(t.drop) + '"' : 'data-hb="' + esc(t.band || '') + '"') +
        ' style="text-decoration:none;text-align:left;width:100%' + (i ? ';border-top:1px solid var(--line)' : '') + '">' +
        '<b>' + esc(t.hunter || t.phone || (other ? 'Unknown number' : 'A hunter')) + '</b>' + (t.hunter && t.phone ? ' <span class="status">' + esc(t.phone) + '</span>' : '') +
        catPill(t.cat) +
        (t.fresh ? ' <span class="pill" data-fresh="' + t.fresh + '" style="background:#B3261E;color:#fff">' + t.fresh + ' new</span>' : '') +   // v169: not opened by you
        (t.unanswered ? ' <span class="pill wait">' + (t.escalated ? 'still waiting' : 'needs a reply') + '</span>' : '') +
        (t.owner ? ' <span class="status" data-owner>· ' + (t.mine ? 'yours' : 'with ' + esc(t.owner)) + '</span>' : '') +
        '<br><span class="status">' + esc(t.last || '') + ' · ' + esc(t.minsAgo < 2 ? 'just now' : t.minsAgo < 90 ? t.minsAgo + ' min ago' : when(t.at)) + '</span></button>').join('')
        : '<span class="status">' + (other ? 'Nothing sorted as “not a hunter” in the last ' : inq ? 'No hunter has texted a question in the last ' : 'No hunter has texted about a deer in the last ') + esc(Math.round((out.hours || 72) / 24)) + ' days.</span>';
      box.querySelectorAll('[data-hp]').forEach(b => b.onclick = () => showDropTexts(b.dataset.hp, '', null, which || true));
      box.querySelectorAll('[data-hd]').forEach(b => b.onclick = () => showDropTexts(b.dataset.hd));
      box.querySelectorAll('[data-hb]').forEach(b => b.onclick = () => showDropTexts(b.dataset.hb, '', () => showHunterInbox(which)));
    } catch (e) { box.innerHTML = '<span class="status">' + esc(e.offline ? 'Hunters’ messages need signal.' : e.message) + '</span>'; }
  }
  /* v160 (backend 141): the list is who to write to. The whole team, then groups with how many
     each reaches, then people. "Messages from hunters" is no longer here: the Hunters icon opens
     that list, and nothing was reachable only from this button. */
  async function showMessages() {
    frame('messages', 'Messages',
      '<p class="status">Messages stay on the facility record. Keep them about the work.</p><div id="threads"><div class="card"><span class="status">Loading…</span></div></div>' +
      (isMgr() ? '<button class="btn ghost" id="grpman" style="width:100%">Make or change groups</button>' : ''));
    const gm = document.getElementById('grpman'); if (gm) gm.onclick = () => showGroups();
    const box = document.getElementById('threads');
    try {
      const out = await call({ action: 'threads' });
      const row = (t, i) => '<button class="plain row-btn" data-ch="' + esc(t.channel) + '"' + (i ? ' style="border-top:1px solid var(--line)"' : '') + '>' +
        '<b>' + esc(t.kind === 'team' ? 'Whole team' : t.label) + '</b>' +
        (t.kind === 'group' || t.kind === 'team' ? ' <span class="status" data-count>' + (t.count || 0) + ' people</span>' : '') +
        (t.unread ? ' <span class="pill wait">' + t.unread + ' new</span>' : '') +
        '<br><span class="status">' + (t.last ? esc(t.last) : 'No messages yet') + '</span></button>';
      const part = (title, list, id) => list.length ? '<div class="card" id="' + id + '"><b>' + title + '</b>' + list.map(row).join('') + '</div>' : '';
      const all = out.threads || [];
      box.innerHTML = part('Whole team', all.filter(t => t.kind === 'team' || (!t.kind && t.channel === 'team')), 'th-team') +
        part('Groups', all.filter(t => t.kind === 'group'), 'th-groups') +
        part('People', all.filter(t => t.kind === 'person' || (!t.kind && t.channel !== 'team')), 'th-people');
      box.querySelectorAll('[data-ch]').forEach(b => b.onclick = () => showThread(b.dataset.ch));
    } catch (e) { box.innerHTML = '<div class="card"><span class="status">' + esc(e.offline ? 'Messages need signal.' : e.message) + '</span></div>'; }
  }
  /* v160: the groups. Built-in ones follow the Staff roles and are not edited here; custom ones
     are a manager's to make, rename, change and delete. */
  async function showGroups(said) {
    frame('groups', 'Groups', (said ? '<div class="note ok">' + esc(said) + '</div>' : '') + '<div id="grbox"><div class="card"><span class="status">Loading…</span></div></div>');
    let g;
    try { g = await call({ action: 'groups' }); }
    catch (e) { const b = document.getElementById('grbox'); if (b) b.innerHTML = '<div class="note bad">' + esc(e.offline ? 'Groups need signal.' : e.message) + '</div>'; return; }
    const box = document.getElementById('grbox'); if (!box) return;
    const names = l => l.map(m => esc(first(m.name))).join(', ');
    const form = grp => '<div class="card" data-keep id="grform"><b>' + (grp ? 'Change ' + esc(grp.name) : 'New group') + '</b>' +
      '<label for="grname">Name</label><input id="grname" type="text" maxlength="40" value="' + esc(grp ? grp.name : '') + '" placeholder="Weekend crew">' +
      '<label>Who is in it</label>' + g.staff.map(p => '<label class="choice"><input type="checkbox" data-gm="' + esc(p.number) + '"' +
        (grp && grp.members.some(m => m.number === p.number) ? ' checked' : '') + '> <span>' + esc(p.name) + ' <span class="status">' + esc(p.role) + '</span></span></label>').join('') +
      '<div class="err" id="grerr"></div><button class="btn" id="grsave" style="margin-top:8px">Save the group</button> <button class="btn ghost" id="grx">Cancel</button></div>';
    const draw = () => {
      box.innerHTML = '<div class="card" id="gr-built"><b>From the Staff roles</b><p class="status">These follow the Staff tab by themselves.</p>' +
        (g.builtIn.length ? g.builtIn.map(x => '<div class="trow"><div><b>' + esc(x.name) + '</b> <span class="status">' + x.members.length + ' people</span><div class="status">' + names(x.members) + '</div></div></div>').join('') : '<p class="status">None.</p>') + '</div>' +
        '<div class="card" id="gr-custom"><b>Made by a manager</b>' +
        (g.custom.length ? g.custom.map(x => '<div class="trow" data-gr="' + esc(x.id) + '"><div><b>' + esc(x.name) + '</b> <span class="status">' + x.members.length + ' people</span><div class="status">' + names(x.members) + '</div>' +
          (g.canEdit ? '<button class="btn ghost" data-gedit="' + esc(x.id) + '" style="margin-top:6px">Change</button> <button class="btn ghost" data-gdel="' + esc(x.id) + '" style="margin-top:6px">Delete</button>' : '') + '</div></div>').join('')
          : '<p class="status">None yet.</p>') +
        (g.canEdit ? '<button class="btn" id="grnew" style="margin-top:8px">New group</button>' : '') + '</div><div id="grf"></div>';
      const open = grp => {
        document.getElementById('grf').innerHTML = form(grp);
        elOr('grx').onclick = () => { document.getElementById('grf').innerHTML = ''; };
        elOr('grsave').onclick = async () => {
          const name = document.getElementById('grname').value.trim(), er = m => { document.getElementById('grerr').textContent = m; };
          const members = Array.prototype.map.call($app.querySelectorAll('[data-gm]:checked'), c => c.dataset.gm);
          if (!name) return er('Give the group a name.');
          if (!members.length) return er('Choose at least one person.');
          try { g = await call({ action: 'groupsave', fields: { id: grp ? grp.id : '', name: name, members: members } }); showGroups(grp ? 'Saved.' : name + ' made.'); }
          catch (e) { er(e.offline ? 'This needs signal. Try again in a moment.' : e.message); }
        };
        document.getElementById('grname').focus();
      };
      const nb = document.getElementById('grnew'); if (nb) nb.onclick = () => open(null);
      box.querySelectorAll('[data-gedit]').forEach(b => b.onclick = () => open(g.custom.find(x => x.id === b.dataset.gedit)));
      box.querySelectorAll('[data-gdel]').forEach(b => b.onclick = async () => {
        // Two taps. Its messages stay on the record; the group goes from the list.
        if (b.dataset.armed !== '1') { b.dataset.armed = '1'; b.textContent = 'Tap again to delete'; return; }
        try { g = await call({ action: 'groupdelete', id: b.dataset.gdel }); showGroups('Deleted. Its messages stay on the record.'); }
        catch (e) { toast(e.offline ? 'This needs signal. Try again in a moment.' : e.message); b.dataset.armed = '0'; b.textContent = 'Delete'; }
      });
    };
    draw();
  }
  async function showThread(ch) {
    frame('thread', '<span id="th-title">Messages</span>', '<p class="status" id="th-who"></p><div id="msgs" class="card msgs"><span class="status">Loading…</span></div>' +
      '<textarea id="msg-text" maxlength="1000" placeholder="Write a message"></textarea>' +
      '<label class="choice" style="margin-top:8px"><input type="checkbox" id="needsreply"> <span><b>Needs a reply</b><div class="hint">Anybody who has not tapped Got it after a while gets one reminder, and you get a list of who has not.</div></span></label>' +
      '<div id="err" class="err"></div><button class="submit" id="send">Send</button>' +
      '<p class="center"><button class="plain" id="back">Back to messages</button></p>');
    elOr('back').onclick = () => showMessages();
    /* v137: a message appears in the thread the moment Send is tapped, marked "sending…", and the
       box is empty and ready for the next one. `pending` is what has been tapped and not yet
       answered; it is drawn under whatever the server last sent, so the ten-second poll landing
       in between does not make it vanish. If it does not get through, it comes out of the thread
       and goes back in the box with the reason, exactly where it would have been before. */
    let pending = [], lastHtml = '', chain = Promise.resolve(), failed = null, lastOut = null;
    /* v160: what a message's receipts say, and whose eyes they are for. The backend sends
       `receipt` to a recipient and `status` to the sender or a manager; a message from before
       backend 141 has neither, and nothing is drawn. */
    const openLists = new Set();
    const at12 = st2 => { const m2 = /(\d{1,2}):(\d{2})/.exec(String(st2 || '')); if (!m2) return ''; const h = +m2[1]; return (h % 12 || 12) + ':' + m2[2] + ' ' + (h >= 12 ? 'PM' : 'AM'); };
    const receiptHtml = (m, kind) => {
      let h = '';
      if (m.receipt && !m.mine) h += m.receipt.got
        ? '<div class="status rcpt" data-gotdone="' + esc(m.id) + '">You confirmed you read this at ' + at12(m.receipt.got) + '.</div>'
        : '<div class="rcpt" data-gotwrap="' + esc(m.id) + '"><button class="btn ghost" data-got="' + esc(m.id) + '" style="padding:8px 14px;font-size:15px">Got it</button> ' +
          '<span class="status">Tap Got it so ' + esc(first(m.from || '')) + ' knows you\'ve read this.</span></div>';
      const s3 = m.status;
      if (s3 && s3.total) {
        if (kind === 'person' && s3.total === 1) {
          const p = s3.list[0], nm = esc(first(p.name));
          h += '<div class="status rcpt' + (m.mine ? ' mine' : '') + '" data-st="' + esc(m.id) + '">' +
            (p.got ? 'Got it from ' + nm + ' · ' + at12(p.got) : p.seen ? 'Seen by ' + nm + ' · ' + at12(p.seen) : 'Not seen yet') + '</div>';
        } else {
          const open = openLists.has(m.id), list = s3.list;
          const got = list.filter(x => x.got), seen = list.filter(x => x.seen), none = list.filter(x => !x.seen);
          h += '<div class="rcpt' + (m.mine ? ' mine' : '') + '"><button class="plain" data-st="' + esc(m.id) + '" style="padding:2px 0;font-size:14px">' +
            'Got it: ' + s3.got + ' of ' + s3.total + ' · Seen: ' + s3.seen + ' of ' + s3.total + '</button>' +
            (open ? '<div class="stlist" data-stlist="' + esc(m.id) + '">' +
              '<div><b>Got it:</b> ' + (got.length ? got.map(x => esc(first(x.name)) + ' ' + at12(x.got)).join(', ') : 'nobody yet') + '</div>' +
              '<div><b>Seen by:</b> ' + (seen.length ? seen.map(x => esc(first(x.name)) + ' ' + at12(x.seen)).join(', ') : 'nobody yet') + '</div>' +
              '<div><b>Not opened yet:</b> ' + (none.length ? none.map(x => esc(first(x.name))).join(', ') : 'nobody') + '</div></div>' : '') + '</div>';
        }
      }
      return h;
    };
    if (!document.getElementById('rcpt-css')) { const c = document.createElement('style'); c.id = 'rcpt-css';
      c.textContent = '.rcpt{margin:-4px 0 10px;font-size:14px}.rcpt.mine{text-align:right}.stlist{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:8px 10px;margin-top:4px;text-align:left}.stlist div{margin:2px 0}';
      document.head.appendChild(c); }
    // Got it and the status list, wired once on the box: the box is redrawn under them every ten seconds.
    document.getElementById('msgs').addEventListener('click', async e => {
      const g2 = e.target.closest && e.target.closest('[data-got]');
      if (g2) {
        try { await call({ action: 'gotit', id: g2.dataset.got }); await draw(); }
        catch (x) { toast(x.offline ? 'No signal: Got it was not sent. Try again.' : x.message); }
        return;
      }
      const s4 = e.target.closest && e.target.closest('button[data-st]');
      if (s4) { if (openLists.has(s4.dataset.st)) openLists.delete(s4.dataset.st); else openLists.add(s4.dataset.st); lastHtml = ''; if (lastOut) await draw(); }
    });
    const pendHtml = () => pending.map(m => '<div class="bubble mine" data-pending="1" style="opacity:.6">' + esc(m.text) + '<div class="meta">You · sending…</div></div>').join('');
    const paint = () => {
      const box = document.getElementById('msgs'); if (!box) return;
      box.innerHTML = (lastHtml || pending.length) ? lastHtml + pendHtml() : '<span class="status">No messages yet.</span>';
      box.scrollTop = box.scrollHeight;
    };
    /* v150: the ten-second reread (quiet) does not start while one is still out, and repaints
       only when the conversation has changed. It used to rebuild the list and jump to the bottom
       every ten seconds whether or not anything was new. */
    let rereading = false;
    const draw = async quiet => {
      if (quiet && rereading) return;
      rereading = true;
      try {
        const out = await call({ action: 'thread', channel: ch });
        const box = document.getElementById('msgs');
        if (!box) return stopThread();
        document.getElementById('th-title').textContent = out.label;
        // v160: who a message here reaches, before anything is sent.
        { const who = out.members || [], el = document.getElementById('th-who');
          if (el) el.textContent = who.length ? (out.kind === 'person' ? 'Just you and ' + who[0] + '.' : 'Sends to ' + who.length + (who.length === 1 ? ' person: ' : ' people: ') + who.join(', ') + '.') : ''; }
        lastOut = out;
        const was = lastHtml;
        lastHtml = out.messages.map(m => m.system ? '<p class="status center">' + esc(m.text) + '</p>'
          : '<div class="bubble ' + (m.mine ? 'mine' : 'theirs') + '" data-mid="' + esc(m.id || '') + '">' + esc(m.text) +
            '<div class="meta">' + (m.needsReply ? '<b>Needs a reply</b> · ' : '') + (m.mine ? 'You' : esc(m.from)) + ' · ' + esc(when(m.at)) + '</div></div>' + receiptHtml(m, out.kind)).join('');
        if (!(quiet && lastHtml === was)) paint();
      } catch (e) { if (pending.length) return; const box = document.getElementById('msgs'); if (box) box.innerHTML = '<span class="status">' + esc(e.offline ? 'Messages need signal.' : e.message) + '</span>'; }
      finally { rereading = false; }
    };
    const send = document.getElementById('send');
    send.onclick = () => {
      const ta = document.getElementById('msg-text'), text = ta.value.trim();
      if (!text) return;
      /* The same words sent again after a failure keep the same ID. A send that timed out may have
         landed, and the server drops a second copy of an ID it has already written. */
      const nr = document.getElementById('needsreply');
      const m = { text: text, id: failed && failed.text === text ? failed.id : uid(), needsReply: !!(nr && nr.checked) };
      if (nr) nr.checked = false;
      failed = null;
      pending.push(m); ta.value = ''; document.getElementById('err').textContent = ''; paint();
      // One at a time and in the order tapped, so two quick messages cannot land the wrong way round.
      chain = chain.then(async () => {
        try {
          await call({ action: 'send', channel: ch, text: m.text, clientId: m.id, needsReply: !!m.needsReply });
          pending = pending.filter(x => x !== m);
          await draw();
        } catch (e) {
          pending = pending.filter(x => x !== m); failed = m;
          const t2 = document.getElementById('msg-text'), er = document.getElementById('err');
          if (!t2 || !document.getElementById('msgs')) { toast('Your message was NOT sent: "' + m.text.slice(0, 60) + (m.text.length > 60 ? '…' : '') + '". ' + (e.offline ? 'No signal.' : e.message)); return; }
          paint();
          t2.value = t2.value.trim() ? m.text + '\n' + t2.value : m.text;
          if (t2.value !== m.text) failed = null;
          er.textContent = e.offline ? 'No signal. Your message wasn\'t sent. It is back in the box.' : e.message;
        }
      });
    };
    await draw();
    threadTimer = setInterval(() => { if (!document.hidden && navigator.onLine) draw(true); }, 10000);
  }

  /* ---------- need help ---------- */
  const REASONS = ['Need a hand on the line', 'Cooler near capacity', 'Equipment problem', 'Food-safety problem: stop and check', 'Injury: come now', 'Other'];
  function showHelp() {
    frame('help', 'Need help',
      '<div class="note warn">This sends a notification to everyone on the team and posts in the team chat. Anyone free taps "On my way". For a serious injury, call 911 first.</div>' +
      REASONS.map((r, i) => '<label class="choice"><input type="radio" name="why" value="' + esc(r) + '"' + (i ? '' : ' checked') + '> ' + esc(r) + '</label>').join('') +
      '<label for="hnote">Anything they should know <span class="hint">Optional</span></label><textarea id="hnote" maxlength="300" placeholder="e.g. Three deer at the red mark, grinder jammed"></textarea>' +
      '<div id="err" class="err"></div><button class="submit" id="send" style="background:var(--bad)">Send for help</button>');
    elOr('send').onclick = async () => {
      const btn = document.getElementById('send');
      btn.disabled = true; btn.textContent = 'Sending…';
      try {
        const out = await call({ action: 'help', reason: (document.querySelector('input[name=why]:checked') || {}).value, note: document.getElementById('hnote').value.trim(), clientId: uid() });
        showHome('Help request sent to ' + (out.sentTo || 0) + ' teammate' + (out.sentTo === 1 ? '' : 's') + '. You\'ll be notified when someone is on the way. Close it once it\'s sorted.');
        refresh(true);
      } catch (e) {
        btn.disabled = false; btn.textContent = 'Send for help';
        document.getElementById('err').textContent = e.offline ? 'No signal, so it couldn\'t send. Shout, or call Joe at ' + (CFG.OFFICE_PHONE || '') + '.' : e.message;
      }
    };
  }


  /* ---------- drop-offs: a deer on its way ----------
   * Hunters dropping deer off are not Home Ground members and never will be: no app, no account.
   * They text the published number, and somebody has to meet them. This is the bit of the app that
   * makes sure that somebody exists.
   *
   * Raise it, everyone gets it, first to want it takes it. Nobody takes it and after a few minutes
   * it is the on-call person's by name — because "whoever is interested" is a good way to fill a
   * job and a bad way to guarantee one.
   */
  /* ---------- v169: a check-in finds its drop-off ----------
     The same steps as the backend's closeDropForBand: the pre-check code, then his phone, then his
     name; only drop-offs raised in the last 24 hours. Two or more at a step: all of them, to ask. */
  let intakePick = null;
  function dropMatches(f) {
    const open = (((st.home || {}).drops || {}).open || []).filter(x => x.minsAgo == null || x.minsAgo < 24 * 60);
    const step = list => list.length ? list : null;
    const ref = String(f.precheckRef || '').trim().toUpperCase();
    if (ref) { const r = step(open.filter(x => new RegExp('\\bcode ' + ref.replace(/[^A-Z0-9]/g, '') + '\\b').test(String(x.note || '')))); if (r) return r; }
    let first = f.firstName, last = f.lastName;
    if (!first && !last && f.hunterName) [first, last] = split2(f.hunterName);
    // A family can share a phone: one that names somebody else is not his (backend 146 the same).
    const sameMan = x => { const [a, b] = split2(x.hunter); if (!a && !b) return true; if (!first && !last) return true;
      const lb = nkL(b), lt = nkL(last); return nkF(a) === nkF(first) || (lb.length > 1 && lt && (lb === lt || lb.indexOf(lt) === 0 || lt.indexOf(lb) === 0)); };
    const ph = digitsOf(f.hunterPhone).replace(/^1(?=\d{10}$)/, '');
    if (ph.length === 10) { const r = step(open.filter(x => digitsOf(x.phone).replace(/^1(?=\d{10}$)/, '') === ph && sameMan(x))); if (r) return r; }
    if (first && last) { const r = step(open.filter(x => { const [a, b] = split2(x.hunter); return a && b && nkF(a) === nkF(first) && nkL(b) === nkL(last); })); if (r) return r; }
    return [];
  }
  // The cards come down on this phone at once; the server closes them when the check-in lands.
  function dropGone(ids) {
    const d = (st.home || {}).drops; if (!d || !ids || !ids.length) return;
    d.open = (d.open || []).filter(x => ids.indexOf(x.id) < 0); save();
  }
  /* Which drop-off is this deer (or these deer)? A card over the screen; nothing is closed until
     somebody answers. `k` is how many may be picked: one deer, one drop-off. */
  function askDrop(list, k, done) {
    const old = document.getElementById('dropask'); if (old) old.remove();
    const el = document.createElement('div'); el.id = 'dropask';
    el.style.cssText = 'position:fixed;inset:0;z-index:60;background:rgba(0,0,0,.45);display:flex;align-items:flex-end;justify-content:center';
    const kind = k > 1 ? 'checkbox' : 'radio';
    el.innerHTML = '<div class="card" style="max-width:560px;width:100%;margin:0;border-radius:16px 16px 0 0;max-height:80vh;overflow:auto">' +
      '<b>' + (k > 1 ? 'Which drop-offs are these ' + k + ' deer?' : 'Which drop-off is this deer?') + '</b>' +
      '<p class="status" style="margin:4px 0 8px">More than one alert could be this hunter. The one' + (k > 1 ? 's' : '') + ' you pick closes; the others stay up.</p>' +
      list.map(x => '<label class="choice"><input type="' + kind + '" name="dropask" value="' + esc(x.id) + '"> <span><b>' + esc(x.hunter || x.phone || 'A hunter') + '</b> · ' +
        esc([x.deer, x.comingAt].filter(Boolean).join(' · ') || 'deer') + '<br><span class="status">' + esc(x.minsAgo == null ? '' : x.minsAgo < 2 ? 'just now' : x.minsAgo + ' min ago') +
        (x.note ? ' · ' + esc(String(x.note).slice(0, 90)) : '') + '</span></span></label>').join('') +
      '<div class="err" id="dropaskerr"></div>' +
      '<button class="btn" id="dropaskok" style="width:100%">Check in</button>' +
      '<button class="btn ghost" id="dropasknone" style="width:100%;margin-top:6px">None of these: leave the alerts up</button>' +
      '<button class="plain" id="dropaskback" style="display:block;margin:8px auto 0">Back to the form</button></div>';
    document.body.appendChild(el);
    const close = () => el.remove();
    qsOr(el, '#dropaskok').onclick = () => {
      const ids = Array.from(el.querySelectorAll('input[name=dropask]:checked')).map(x => x.value);
      if (!ids.length) { el.querySelector('#dropaskerr').textContent = 'Pick one, or tap None of these.'; return; }
      if (ids.length > k) { el.querySelector('#dropaskerr').textContent = 'Pick at most ' + k + '.'; return; }
      close(); done(ids);
    };
    qsOr(el, '#dropasknone').onclick = () => { close(); done([]); };
    qsOr(el, '#dropaskback').onclick = close;
  }
  function dropCardsHtml() {
    const d = st.home.drops;
    if (!d || !(d.open || []).length) return '';
    return d.open.map(x => {
      const who = x.hunter || x.phone || 'A hunter';
      const claimed = x.status === 'Claimed';
      return '<div class="card alert ' + (claimed ? 'amber' : 'red') + '">' +
        '<b>' + (claimed ? (x.mine ? 'You are meeting ' : esc(first(x.claimedName)) + ' is meeting ') : 'Deer coming in: ') + esc(who) + '</b>' +
        (x.deer || x.comingAt ? '<div>' + esc([x.deer, x.comingAt].filter(Boolean).join(' · ')) + '</div>' : '') +
        (x.note ? '<div>' + esc(x.note) + '</div>' : '') +
        '<div class="status">' + esc(x.minsAgo === null ? '' : x.minsAgo < 2 ? 'just now' : x.minsAgo + ' min ago') +
        ' · raised by ' + esc(x.raisedBy) +
        (x.phone && (claimed ? x.mine : true) ? ' · <a href="tel:' + esc(x.phone.replace(/[^\d+]/g, '')) + '">' + esc(x.phone) + '</a>' : '') +
        (x.escalated && !claimed ? ' · <b>nobody has taken this</b>' : '') +
        (claimed && x.callout && Number(d.calloutFee) > 0 ? ' · call-out' : '') + '</div>' +   // v182: only while a call-out pays
        '<div class="actions">' +
        (!claimed ? '<button class="btn" data-claim="' + esc(x.id) + '">I\'ll take it</button>' : '') +
        // v126: answer the hunter from the Home Ground line, not from somebody's own phone.
        /* v130 (Joe, 21 November): the two things that actually happen when the truck pulls in.
           Managers and intake, like the check-in itself. Cancel stays for the hunter who never came. */
        (atDoor() ? '<button class="btn" data-dropin="' + esc(x.id) + '">Hunter is here: check in</button>' : '') +
        (x.phone && (atDoor() || x.mine) ? '<button class="btn alt" data-droptext="' + esc(x.id) + '">Text the hunter</button>' : '') +
        (atDoor() ? '<button class="btn ghost" data-dropaway="' + esc(x.id) + '">Turn this deer away</button>' : '') +
        /* v140 (Joe, 23 November): whoever claimed it cannot go after all. It is handed back and
           the team is asked again, which Cancel never did: Cancel closes the drop-off, and is for
           the hunter who is not coming. The claimer, or a manager for them (backend 127). */
        (claimed && (x.mine || d.manager) ? '<button class="btn ghost" data-dropback="' + esc(x.id) + '">I can\'t make it</button>' : '') +
        (x.mine || d.manager ? '<button class="btn ghost" data-dropcancel="' + esc(x.id) + '">' + (d.manager ? 'Clear' : 'Cancel') + '</button>' : '') +
        '</div>' +
        /* v169: the reasons, on the card. Until v169 Cancel asked with the phone's own prompt box,
           which a Home Screen app can fail to show, and then nothing happened at all. */
        '<div class="dropwhy" data-dropwhyfor="' + esc(x.id) + '" hidden><div class="status" style="margin:8px 0 4px">Why is it being closed? It closes for everyone.</div><div class="actions">' +
          (d.manager || atDoor() ? '<button class="btn" data-dropwhy="done">Already checked in</button>' : '') +
          '<button class="btn ghost" data-dropwhy="Hunter didn\'t come">Hunter didn\'t come</button>' +
          '<button class="btn ghost" data-dropwhy="Duplicate">Duplicate</button>' +
          '<button class="btn ghost" data-dropwhy="Test">Test</button>' +
          '<button class="plain" data-dropwhy="">Keep it up</button></div>' +
          '<div class="status">If the hunter is still coming and you can\'t go, tap Keep it up, then "I can\'t make it".</div></div>' +
        '<div class="err droperr" data-droperr="' + esc(x.id) + '"></div>' +
        (!claimed && !d.onSite && Number(d.calloutFee) > 0 ? '<div class="status">Not clocked in, so this would be a call-out: $' + d.calloutFee + ' flat.</div>' : '') +
        '</div>';
    }).join('');
  }
  /* The conversation with a hunter who texted the drop-off line (v126, backend 110; Joe, 20
     November). He had been answering from his own phone, which gives his number to everybody who
     brings in a deer. A reply typed here goes out from the Home Ground number. Managers and intake
     only. It is asked for when opened, and needs signal: a reply that might or might not have gone
     is worse than one that plainly has not. */
  /* v127 (backend 111; Joe, 21 November): the same screen from a deer's card, "Message hunter",
     for every staff sign-in and any hunter with a number on the deer. `deerBack` is where Back
     goes, and its presence is what makes `id` a band. A processor is sent the name, not the number. */
  /* v130 (backend 117; Joe, 21 November): a third way in, `byPhone`, from "Messages from hunters"
     and the banner: `id` is then the number. And the conversation now reads itself again every
     ten seconds while it is open. "His reply text wasn't showing until I hit Home then went back
     to Text hunter." */
  async function showDropTexts(id, note, deerBack, byPhone) {
    const back = () => (byPhone ? showHunterInbox(byPhone === true ? undefined : byPhone) : deerBack ? deerBack() : showHome());
    const ask = () => call(byPhone ? { action: 'hunterthread', phone: id } : deerBack ? { action: 'deerthread', band: id } : { action: 'dropthread', id: id });
    frame(byPhone ? 'huntertexts' : deerBack ? 'deertexts' : 'droptexts', byPhone ? 'Message from a hunter' : deerBack ? 'Message hunter' : 'Text the hunter', '<div id="dtx"><p class="status">Loading the conversation…</p></div>', false, id);
    const box = document.getElementById('dtx');
    let t;
    try { t = await ask(); }
    catch (e) { box.innerHTML = '<div class="note bad">' + esc(e.offline ? 'The conversation needs signal.' : e.message) + '</div>' +
      '<button class="btn ghost" id="dtback">Back</button>'; elOr('dtback').onclick = back; return; }
    /* v151 (backend 135): what the line took each of his texts for, and one tap to say
       otherwise. Managers and intake get a button for each of the other two categories. */
    const moveRow = (t, m) => m.dir !== 'in' || !CAT_WORD[m.cat] ? '' :
      '<div class="dtcat" style="margin-top:6px;display:flex;flex-wrap:wrap;gap:6px;align-items:center">' + catPill(m.cat) +
      (m.movedBy ? '<span class="status">moved by ' + esc(m.movedBy) + '</span>' : '') +
      (t.canMove && m.ref ? '<span class="status">Move to:</span>' + Object.keys(CAT_WORD).filter(c => c !== m.cat).map(c =>
        '<button type="button" class="btn ghost" data-mv="' + esc(c) + '" data-ref="' + esc(m.ref) + '" data-was="' + esc(m.cat) + '" ' +
        'style="padding:6px 12px;min-height:38px;font-size:14px;width:auto">' + CAT_WORD[c] + '</button>').join('') : '') + '</div>';
    const listHtml = t => (t.texts.length ? t.texts.map(m =>
      '<div class="dtmsg" data-dir="' + m.dir + '" style="margin:8px 0;display:flex;justify-content:' + (m.dir === 'out' ? 'flex-end' : 'flex-start') + '">' +
      '<div style="max-width:86%;padding:9px 12px;border-radius:12px;border:1px solid var(--line);background:' + (m.dir === 'out' ? 'var(--paper)' : '#fff') + '">' +
      '<div style="white-space:pre-wrap;word-break:break-word">' + esc(m.body) + '</div>' +
      '<div class="status">' + esc(m.dir === 'out' ? (m.auto ? 'Sent automatically' : 'Sent by ' + (m.by || 'us')) : 'From the hunter') + ' · ' + esc(m.at) + '</div>' + moveRow(t, m) + '</div></div>').join('')
      : '<p class="status">No texts with this hunter in the last ' + (t.days ? esc(t.days) + ' days' : 'three days') + '.</p>');
    const sig = t => (t.texts || []).length + '|' + (((t.texts || []).slice(-1)[0] || {}).at || '') + '|' + (((t.texts || []).slice(-1)[0] || {}).body || '') +
      '|' + (t.texts || []).map(m => m.cat || '').join(',');   // v151: a text moved on another phone redraws the list
    let remOpen = false, remHint = '';
    const REM = [['hunter', 'Hunter'], ['non-hunter', 'Not a hunter'], ['blocked', 'Blocked'], ['staff', 'Staff']];
    const lastRef = t => (((t.texts || []).filter(m => m.dir === 'in' && m.ref).pop()) || {}).ref || '';
    const remHtml = t => !t.canMove || !lastRef(t) ? '' : remOpen
      ? '<div class="card" id="dtrem"><b>Remember this number as…</b><div class="status">The next text from it is sorted by this. ' +
        'Not a hunter and Blocked never raise a drop-off.</div><div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:8px">' +
        REM.map(x => '<button type="button" class="btn ' + (x[0] === remHint ? 'alt' : 'ghost') + '" data-rem="' + x[0] + '" style="padding:8px 12px;min-height:40px;width:auto">' + x[1] + '</button>').join('') +
        '<button type="button" class="plain" id="dtremno">Not now</button></div></div>'
      : '<button class="btn ghost" id="dtremopen" style="width:100%;margin:0 0 8px">Remember this number as…</button>';
    let shown = '', marked = false;
    /* Is "Message received" worth offering: the people who answer hunters, a number to mark, and
       his text still waiting. By number the server says so; from a drop-off or a deer it is his
       being the last word while the banner is up. */
    /* v135 (backend 123): the server now says so on all three ways in, because whose text it is
       to answer depends on whose conversation it is. */
    const received = t => !marked && (typeof t.unanswered === 'boolean' ? t.unanswered : atDoor() &&
      !!t.phone && ((t.texts || []).slice(-1)[0] || {}).dir === 'in' && (((st.home || {}).hunterTexts || {}).unanswered || 0) > 0);
    const ref = () => (byPhone ? { phone: id } : deerBack ? { band: id } : { id: id });
    const draw = (t, said) => {
      const who = t.hunter || t.phone || 'the hunter';
      shown = sig(t);
      box.innerHTML = '<div class="card"><b>' + esc(who) + '</b>' + (deerBack ? ' <span class="status">· band ' + esc(t.band || id) + '</span>' : '') + (t.hunter && t.phone ? ' · <a href="tel:' + esc(t.phone.replace(/[^\d+]/g, '')) + '">' + esc(t.phone) + '</a>' : '') +
        /* v135 (Joe, 22 November): a conversation belongs to whoever started it. Said here, so
           nobody wonders why his texts are not reaching everyone. */
        (t.owner ? '<div class="status" id="dtowner">' + (t.mine ? 'This conversation is yours. Their texts come to you alone.'
          : esc(t.owner) + ' has this conversation. Their texts go to ' + esc(t.owner) + ' alone.') + '</div>' : '') +
        (t.contact ? '<div class="status" id="dtcontact">Contacts has this number as <b>' + esc(t.contact.type) + '</b>' + (t.contact.by ? ', set by ' + esc(t.contact.by) : '') + '.</div>' : '') +
        '<div id="dtlist" style="margin-top:10px">' + listHtml(t) + '</div>' +
        '<div class="status" id="dtlive">New texts show here by themselves.</div></div>' +
        (said ? '<div class="note ok" id="dtsaid">' + esc(said) + '</div>' : '') +
        /* v131 (Joe, 21 November): "it's making me reply but the conversation is over". One tap
           that says his text was read and needs no answer: nothing is sent, and the banner goes.
           It was a faint "No reply needed" on one of the three ways into this screen; it is a
           full button now, on all three, whenever his is the last word. */
        remHtml(t) +
        (received(t) ? '<button class="btn alt" id="dtnone" style="width:100%;margin:0 0 8px">Mark handled<small style="display:block;font-weight:400">Conversation over. Nothing is sent to the hunter</small></button>' : '') +
        (t.canTake ? '<button class="btn alt" id="dttake" style="width:100%;margin:0 0 8px">Take over<small style="display:block;font-weight:400">Their texts come to you from now on. ' +
          esc(t.owner || 'The owner') + ' is told</small></button>' : '') +
        (t.canReply
          ? '<div class="card"><label for="dtbody">' + (deerBack ? 'Your message' : 'Your reply') + ' <span class="hint">goes out as a text from ' + esc(t.line || 'the Home Ground line') + ', signed Home Ground. Your own number is never shown</span></label>' +
            '<textarea id="dtbody" maxlength="' + esc(t.max || 300) + '" rows="3" autocapitalize="sentences"></textarea>' +
            // v182: characters and texts, live; past 480 characters a warning, never a block.
            '<div class="status" id="dtcount">' + esc(textCount('', t.max || 300).say) + '</div><div class="note warn" id="dtwarn" hidden></div><div class="err" id="dterr"></div>' +
            '<button class="btn" id="dtsend" style="width:100%">Send text</button></div>'
          : '<div class="note warn" id="dtwhy">' + esc(t.why || 'A text cannot be sent to this hunter.') + '</div>') +
        '<button class="btn ghost" id="dtback" style="width:100%;margin-top:8px">Back</button>';
      elOr('dtback').onclick = back;
      const ro = document.getElementById('dtremopen'); if (ro) ro.onclick = () => { remOpen = true; remHint = ''; draw(t, ''); };
      const rn = document.getElementById('dtremno'); if (rn) rn.onclick = () => { remOpen = false; draw(t, ''); };
      box.querySelectorAll('[data-rem]').forEach(b => b.onclick = async () => {
        try {
          await call({ action: 'contactset', ref: lastRef(t), type: b.dataset.rem });
          remOpen = false;
          draw(await ask(), 'Remembered as ' + b.textContent.toLowerCase() + '. The next text from this number is sorted by that.');
        } catch (e) { toast(e.offline ? 'Remembering a number needs signal.' : e.message); }
      });
      const none = document.getElementById('dtnone');
      if (none) none.onclick = async () => {
        none.disabled = true;
        try {
          // v135: named the way this screen was opened, and answered with the same conversation.
          const out = await call(Object.assign({ action: 'hunterhandled' }, ref()));
          marked = true;
          draw(out && out.texts ? out : t, 'Marked handled. Nothing was sent.'); refresh(true);
        }
        catch (e) { none.disabled = false; toast(e.offline ? 'Needs signal.' : e.message); }
      };
      const take = document.getElementById('dttake');
      if (take) take.onclick = async () => {
        take.disabled = true;
        const was = t.owner || 'The owner';
        try { draw(await call(Object.assign({ action: 'huntertake' }, ref())), 'This conversation is yours now. ' + was + ' has been told.'); refresh(true); }
        catch (e) { take.disabled = false; toast(e.offline ? 'Needs signal.' : e.message); }
      };
      const ta = document.getElementById('dtbody'), send = document.getElementById('dtsend');
      if (!ta) return;
      ta.oninput = () => { const c = textCount(ta.value, t.max || 300), w = document.getElementById('dtwarn');
        document.getElementById('dtcount').textContent = c.say;
        if (w) { w.hidden = !(ta.value.length > (t.warnAt || 480)); w.textContent = 'This will send as ' + c.parts + ' texts.'; } };
      const cid = uid();   // one id per reply typed, so a retry of the same send texts him once
      send.onclick = async () => {
        const body = ta.value.trim();
        if (!body) { document.getElementById('dterr').textContent = 'Type the message first.'; return; }
        send.disabled = true; send.textContent = 'Sending…';
        try { draw(await call(byPhone ? { action: 'hunterreply', phone: id, text: body, clientId: 'txt-' + cid }
          : deerBack ? { action: 'deerreply', band: id, text: body, clientId: 'txt-' + cid }
          : { action: 'dropreply', id: id, text: body, clientId: 'txt-' + cid }), 'Sent.'); refresh(true); }
        catch (e) { send.disabled = false; send.textContent = 'Send text';
          document.getElementById('dterr').textContent = e.offline ? 'No signal: the text has NOT gone. Try again when you have signal.' : e.message; }
      };
      const list = document.getElementById('dtlist'); if (list && list.lastElementChild) list.lastElementChild.scrollIntoView({ block: 'nearest' });
    };
    draw(t, note || '');
    /* v151: Move to. One listener on the screen, because the list of texts is drawn again every
       ten seconds. call() gives the button its "Saving…" and refuses a second tap; after the
       confirm the tap is handed back to it, since it only takes one from the last 600 ms. */
    box.onclick = async e => {
      const b = e.target && e.target.closest ? e.target.closest('[data-mv]') : null;
      if (!b || b.dataset.pressing) return;
      const to = b.dataset.mv, was = b.dataset.was;
      if (was === 'Drop-off' && !confirm('Move this text out of Drop-off?\n\nIts open drop-off is released: closed as cancelled, with a note saying why. ' +
        'Nothing is deleted, and nothing is texted to the sender.')) return;
      lastTap = { el: b, at: Date.now() };
      try {
        const out = await call({ action: 'textmove', ref: b.dataset.ref, to: to });
        remOpen = true; remHint = to === 'Not a hunter' ? 'non-hunter' : 'hunter';
        draw(await ask(), 'Moved to ' + CAT_WORD[to] + '. ' + (to === 'Drop-off'
          ? (out.raised ? 'A drop-off is raised and the team is told.' : 'This number already has an open drop-off.')
          : out.released ? 'Its drop-off was released. Nothing was deleted.' : 'Nothing else changed.'));
        refresh(true);
      } catch (x) { toast(x.offline ? 'Moving a text needs signal.' : x.message); }
    };
    /* Read it again every ten seconds while it is open. Only the list of texts is replaced, so a
       reply half typed is left alone. frame() stops this when the screen is left. */
    const mine = frameKey;
    threadTimer = setInterval(async () => {
      if (frameKey !== mine) return stopThread();
      if (document.hidden || !navigator.onLine) return;
      try {
        const now = await ask();
        const list = document.getElementById('dtlist');
        if (frameKey !== mine || !list || sig(now) === shown) return;
        shown = sig(now); list.innerHTML = listHtml(now);
        if (list.lastElementChild) list.lastElementChild.scrollIntoView({ block: 'nearest' });
        // A text from him changes whether we may answer; draw the whole thing if nothing is typed.
        const ta = document.getElementById('dtbody');
        if (((now.texts || []).slice(-1)[0] || {}).dir === 'in') marked = false;   // he wrote again
        if ((!!now.canReply !== !!document.getElementById('dtsend') || received(now) !== !!document.getElementById('dtnone') ||
          !!now.canTake !== !!document.getElementById('dttake')) && !(ta && ta.value)) draw(now, '');
      } catch (e) { /* the next one will try again */ }
    }, 10000);
  }
  /* v130: the hunter came and the deer is not being taken. A list to choose from, because the
     reason is what gets counted afterwards, and a line for anything the list does not say. Needs
     signal, like Cancel: it closes the drop-off for everybody. */
  function showDropAway(id) {
    const x = (((st.home.drops || {}).open) || []).find(o => o.id === id);
    if (!x) return showHome();
    frame('dropaway', 'Turn this deer away',
      '<div class="card"><b>' + esc(x.hunter || x.phone || 'A hunter') + '</b>' +
      (x.deer ? '<div>' + esc(x.deer) + '</div>' : '') +
      '<label for="tawhy">Why is it being turned away?</label>' +
      '<select id="tawhy"><option value="">Choose…</option>' + TURN_AWAY.map(r => '<option>' + esc(r) + '</option>').join('') + '</select>' +
      '<label for="tanote">Anything to add <span class="hint">optional, unless you chose Other</span></label>' +
      '<input id="tanote" type="text" maxlength="200" autocomplete="off">' +
      '<p class="status">Tell the hunter why and how to dispose of the deer. Never argue it at the door. ' +
      'This goes on the Turned Away record and closes the drop-off. Nothing is texted to the hunter.</p>' +
      '<div class="err" id="taerr"></div>' +
      '<button class="btn alt" id="taok">Log it as turned away</button> <button class="btn ghost" id="taback">Back</button></div>', false, id);
    elOr('taback').onclick = () => showHome();
    elOr('taok').onclick = async e => {
      const why = document.getElementById('tawhy').value, note = document.getElementById('tanote').value.trim();
      const err = m => { document.getElementById('taerr').textContent = m; };
      if (!why) return err('Choose the reason.');
      if (/^Other/.test(why) && !note) return err('Say why in the box.');
      e.target.disabled = true;
      try {
        st.home.drops = await call({ action: 'turnawaydrop', id: id, reason: /^Other/.test(why) ? 'Other' : why, note: note }); save();
        showHome('Logged as turned away.');
        refresh(true);
      } catch (x2) { e.target.disabled = false; err(x2.offline ? 'Needs signal. Nothing has been recorded yet.' : x2.message); }
    };
  }
  function wireDrops(box) {
    (box || $app).querySelectorAll('[data-droptext]').forEach(b => b.onclick = () => showDropTexts(b.dataset.droptext));
    (box || $app).querySelectorAll('[data-dropin]').forEach(b => b.onclick = () =>
      showIntake((((st.home.drops || {}).open) || []).find(o => o.id === b.dataset.dropin) || null));
    (box || $app).querySelectorAll('[data-dropaway]').forEach(b => b.onclick = () => showDropAway(b.dataset.dropaway));
    wireDropBack(box);
    // v169: Cancel (Clear, for a manager) opens the reasons on the card; a reason closes it for everyone.
    (box || $app).querySelectorAll('[data-dropcancel]').forEach(b => b.onclick = () => {
      const w = (box || $app).querySelector('[data-dropwhyfor="' + b.dataset.dropcancel + '"]'); if (w) w.hidden = !w.hidden;
    });
    (box || $app).querySelectorAll('[data-dropwhy]').forEach(b => b.onclick = async () => {
      const w = b.closest('[data-dropwhyfor]'), id = w.dataset.dropwhyfor, why = b.dataset.dropwhy;
      const er = (box || $app).querySelector('[data-droperr="' + id + '"]');
      if (!why) { w.hidden = true; return; }
      try {
        const out = await call({ action: 'canceldrop', id: id, why: why === 'done' ? 'already checked in' : why, done: why === 'done' || undefined });
        st.home.drops = out; save();
        showHome(why === 'done' ? 'Closed: already checked in.' : 'Closed.');
        refresh(true);
      } catch (e) { if (er) er.textContent = (e.offline ? 'Not closed: there is no signal. Try again when there is.' : 'Not closed: ' + e.message); }
    });
    (box || $app).querySelectorAll('[data-claim]').forEach(b => b.onclick = async () => {
      const er = (box || $app).querySelector('[data-droperr="' + b.dataset.claim + '"]');
      try {
        const out = await call({ action: 'claimdrop', id: b.dataset.claim });
        st.home.drops = out; save();
        showHome('It\'s yours. Check the deer in when it arrives and this closes itself.');
        refresh(true);
      } catch (e) { if (er) er.textContent = (e.offline ? 'Not taken: there is no signal.' : 'Not taken: ' + e.message); else toast(e.offline ? 'Needs signal.' : e.message); }
    });
  }

  // v140: wired apart from claim and cancel, and called from wireDrops() below.
  function wireDropBack(box) {
    (box || $app).querySelectorAll('[data-dropback]').forEach(b => b.onclick = async () => {
      const x = (((st.home.drops || {}).open) || []).find(o => o.id === b.dataset.dropback) || {};
      const mine = !!x.mine, who = x.hunter || x.phone || 'the hunter';
      if (!confirm((mine ? 'Hand this drop-off back?' : 'Hand this drop-off back for ' + first(x.claimedName || '') + '?') + ' The team is asked again to meet ' + who +
        (x.source === 'Text' ? ', and the hunter is texted that somebody else will be in touch.' : '.'))) return;
      b.disabled = true;
      try {
        st.home.drops = await call({ action: 'unclaimdrop', id: b.dataset.dropback }); save();
        showHome('Handed back. The team has been asked again.');
        refresh(true);
      } catch (e) { b.disabled = false; toast(e.offline ? 'Needs signal. It is still ' + (mine ? 'yours' : 'claimed') + '.' : e.message); }
    });
  }

  /** Raise one: a hunter has texted or rung. Anyone on staff can, because they might text anyone. */
  function showRaiseDrop() {
    const d = st.home.drops || {};
    const w = d.nextWindow;
    frame('raisedrop', 'A deer is coming in',
      '<div class="note ok">This notifies everyone on the team. Whoever is free takes it. If nobody does within ' +
      (d.escalateAfter || 10) + ' minutes it goes to whoever is on call' + (d.onCall ? ' (' + esc(first(d.onCall.name)) + ' today)' : ', and if nobody is on call, to the managers') + '.</div>' +
      (d.inWindow ? '<div class="note ok">Inside the posted drop-off hours, so somebody should already be there.</div>'
        : w ? '<div class="note warn">Outside the posted hours.' + (Number(d.calloutFee) > 0 ? ' Whoever goes gets the $' + d.calloutFee + ' call-out fee.' : '') +
          ' If the deer can wait, the next window is ' + esc(w.day) + ' ' + t12(w.start) + ' to ' + t12(w.end) + '.</div>' : '') +
      '<label for="dhunter">Hunter\'s name</label><input id="dhunter" maxlength="60" autocomplete="off" autocapitalize="words" autocorrect="off" spellcheck="false">' +
      '<label for="dphone">Their number <span class="hint">So whoever goes can reach them</span></label><input id="dphone" type="tel" inputmode="numeric" maxlength="24" autocomplete="off" placeholder="(508) 555-1234">' +
      '<label for="dwhen">When are they coming? <span class="hint">Optional</span></label><input id="dwhen" maxlength="40" placeholder="e.g. in 20 minutes, or 5:30" autocomplete="off">' +
      '<label for="ddeer">Deer <span class="hint">Optional</span></label><input id="ddeer" maxlength="40" placeholder="e.g. doe, or 2 deer" autocomplete="off">' +
      '<label for="dsrc">How did they reach us?</label><select id="dsrc">' +
      ['Text', 'Phone call', 'In person', 'Email'].map(x => '<option>' + x + '</option>').join('') + '</select>' +
      '<label for="dnote">Anything else <span class="hint">Optional</span></label><textarea id="dnote" maxlength="300"></textarea>' +
      '<div id="err" class="err"></div><button class="submit" id="draise">Tell the team</button>');
    elOr('draise').onclick = async () => {
      const b = document.getElementById('draise');
      const f = { hunter: document.getElementById('dhunter').value.trim(), phone: document.getElementById('dphone').value.trim(),
        comingAt: document.getElementById('dwhen').value.trim(), deer: document.getElementById('ddeer').value.trim(),
        source: document.getElementById('dsrc').value, note: document.getElementById('dnote').value.trim() };
      if (!f.hunter && !f.phone) { document.getElementById('err').textContent = 'Give their name or their number, so whoever goes knows who to look for.'; return; }
      if (f.phone && !phoneOk(f.phone)) { document.getElementById('err').textContent = PHONE_BAD + '.'; return; }   // v177
      b.disabled = true; b.textContent = 'Sending…';
      try { const out = await call({ action: 'raisedrop', fields: f }); st.home.drops = out; save();
        showHome('The team has been told. You\'ll see who takes it.'); refresh(true); }
      catch (e) { b.disabled = false; b.textContent = 'Tell the team';
        document.getElementById('err').textContent = e.offline ? 'No signal, so nobody was told. Call someone.' : e.message; }
    };
  }

  /* What the last 30 days say about whether any of this is working. Each share gets the reading
     that matters, because a number on its own invites the wrong fix: a high call-out share is
     answered by booking shifts, not by paying more per trip. */
  function last30Html(d) {
    const n = d.last30;
    if (!n || !n.drops) return '';
    const pc = a => Math.round((a / n.drops) * 100);
    const co = pc(n.callouts), es = pc(n.escalated), fee = Number(d.calloutFee) > 0;   // v182: no fee is quoted while it is 0
    return '<div class="note ' + (co >= 34 || es >= 25 ? 'warn' : 'ok') + '" style="margin:8px 0">' +
      '<b>Last 30 days: ' + n.drops + ' drop-off' + (n.drops === 1 ? '' : 's') + '.</b>' +
      '<div class="status">' + n.callouts + ' were call-outs (' + co + '%)' +
      (co >= 34 ? ' \u2014 most deer are arriving when nobody is booked. Shift cover fixes that' + (fee ? ', not a bigger call-out fee.' : '.') : '.') + '</div>' +
      '<div class="status">' + n.escalated + ' went unclaimed and escalated (' + es + '%)' +
      (es >= 25 ? ' \u2014 nobody is getting in the truck.' + (fee ? ' That is what the $' + d.calloutFee + ' is meant to buy.' : '') : '.') + '</div></div>';
  }

  /* Whether the posted windows on a day already have somebody booked. A day rostered for standby
     that is also fully covered is being paid for twice. */
  function coverHtml(x, paid) {
    if (!x.cover) return '';
    const gap = (x.uncovered || []).map(u => t12(u.start) + '\u2013' + t12(u.end)).join(', ');
    if (x.cover === 'full') return '<div class="status">Covered by booked shifts' + (x.rostered && paid ? ' \u2014 standby not needed' : '') + '.</div>';
    if (x.cover === 'part') return '<div class="status">Part-covered \u2014 no shifts booked ' + esc(gap) + '.</div>';
    return '<div class="status">No shifts booked' + (gap ? ' ' + esc(gap) : '') + '.</div>';
  }

  /** The on-call rota: a name against every day, so "nobody clicked" cannot happen. */
  async function showOnCall() {
    frame('oncall', 'On call', '<div id="oc"><p class="status">Loading…</p></div>');
    let d;
    try { d = await call({ action: 'oncall' }); }
    catch (e) { document.getElementById('oc').innerHTML = '<div class="note bad">' + esc(e.offline ? 'Needs signal.' : e.message) + '</div>'; return; }
    const box = document.getElementById('oc');
    const gaps = d.gaps === undefined ? d.days.filter(x => !x.number).length : d.gaps;
    const sb = Number(d.standby) > 0, cf = Number(d.calloutFee) > 0;   // v182 (backend 159): said only while there is a rate
    box.innerHTML =
      '<div class="card"><b>What on call means</b><div class="status">If a deer needs checking in and nobody else takes it within a few minutes, it is yours.' +
      (sb && cf ? ' Standby is $' + d.standby + ' for the day whether or not a deer comes, and if you do go out it is the $' + d.calloutFee + ' call-out fee instead of the intake fee.'
        : sb ? ' Standby is $' + d.standby + ' for the day whether or not a deer comes.' : cf ? ' If you do go out it is the $' + d.calloutFee + ' call-out fee instead of the intake fee.' : '') +
      (d.windows.length ? ' Posted drop-off hours are ' + esc(d.windows.map(w => t12(w.start) + '–' + t12(w.end)).join(', ')) + '.' : '') + '</div></div>' +
      (d.backstop
        ? '<div class="note ' + (d.backstop.firedLast30 > 3 ? 'warn' : 'ok') + '"><b>Backstop: ' + esc(d.backstop.name) + '.</b> ' +
          'Any day with nobody rostered falls to ' + esc(first(d.backstop.name)) + '. ' +
          (d.backstop.firedLast30
            ? 'That has happened <b>' + d.backstop.firedLast30 + ' time' + (d.backstop.firedLast30 === 1 ? '' : 's') + ' in the last 30 days</b>. ' +
              (d.backstop.firedLast30 > 3 ? 'The schedule is doing the opposite of its job \u2014 fill the days in.' : '')
            : 'It has not had to happen in the last 30 days.') + '</div>'
        : gaps ? '<div class="note ' + (d.days[0].number ? 'warn' : 'bad') + '"><b>' + gaps + ' of the next 14 days ' + (gaps === 1 ? 'has' : 'have') + ' nobody on call.</b> An unclaimed deer on those days falls to the managers.</div>' : '') +
      (gaps && d.backstop ? '<div class="status" style="margin:8px 0">' + gaps + ' of the next 14 days ' + (gaps === 1 ? 'has' : 'have') + ' nobody rostered.</div>' : '') +
      last30Html(d) +
      '<div class="card">' + d.days.map(x =>
        '<div class="trow"><div><b>' + esc(dayName(x.date)) + '</b>' +
        coverHtml(x, sb) +
        (x.name ? '' : '<div class="status">' + (d.backstop ? esc(first(d.backstop.name)) + ' by default' : 'nobody') + '</div>') + '</div>' +
        (d.manager ? '<select data-oc="' + esc(x.date) + '"><option value="">— nobody —</option>' +
          d.staff.map(p => '<option value="' + esc(p.number) + '"' + (p.number === x.number ? ' selected' : '') + '>' + esc(p.name) + '</option>').join('') + '</select>'
          : '<div class="tval" style="font-size:16px">' + esc(x.name ? first(x.name) : '—') + '</div>') +
        '</div>').join('') + '</div>';
    box.querySelectorAll('select[data-oc]').forEach(sel => sel.onchange = async () => {
      sel.disabled = true;
      try { await call({ action: 'setoncall', date: sel.dataset.oc, number: sel.value }); showOnCall(); }
      catch (e) { sel.disabled = false; toast(e.offline ? 'Needs signal.' : e.message); }
    });
  }


  /* ---------- the Agricultural Society's cooler fee ----------
   * A seasonal fee, $20 for Society members and $50 otherwise, waived by donating a deer. It is
   * the Society's money, not Home Ground's, so it is counted and handed over on its own and never
   * appears in the Home Ground cash figures.
   */
  /* ---------- handing a payment to Square ----------
     The counter has Square Point of Sale on the same iPad. Without this, somebody types the
     amount into Square by hand and then types the method into this app by hand, and the two
     records only agree if nobody fat-fingers anything. With it, the amount goes across, the
     transaction ID comes back, and the Square payment and the deer are tied together for good —
     which is what makes the 1099-K reconciliation mechanical rather than a January afternoon.

     Mechanics: we leave the app entirely (a URL scheme), Square takes the payment, and Square
     reopens us at the callback URL with the result in ?data=. On iOS that reload can be a cold
     start, so NOTHING may be held in memory across the jump — what we need to finish the job is
     written to localStorage first, and the band also rides along in Square's own `state` field
     as a belt-and-braces copy.

     The whole thing is dormant unless a Square application ID is set, and every path falls back
     to the manual method, because a reader that will not talk is not a reason to hold up a
     hunter at the counter. */

  const SQ_PENDING = 'hg-square-pending';

  function squareReady() {
    const s = S();
    return !!(s && s.squareAppId);
  }

  function squareStart(job) {
    const s = S();
    if (!s.squareAppId) return false;
    // Square wants the smallest currency unit, as a string.
    const cents = String(Math.round(Number(job.amount) * 100));
    if (!(Number(cents) > 0)) return false;
    try { localStorage.setItem(SQ_PENDING, JSON.stringify(Object.assign({ at: Date.now() }, job))); }
    catch (e) { /* private mode: the state field below still carries the band */ }
    const data = {
      amount_money: { amount: cents, currency_code: 'USD' },
      callback_url: s.link || location.href.split('?')[0],
      client_id: s.squareAppId,
      version: '1.3',
      notes: (job.band || '') + (job.hunter ? ' · ' + job.hunter : ''),
      state: job.band || '',
      options: { supported_tender_types: ['CREDIT_CARD'], auto_return: true },
    };
    if (s.squareLocationId) data.location_id = s.squareLocationId;
    window.location = 'square-commerce-v1://payment/create?data=' + encodeURIComponent(JSON.stringify(data));
    return true;
  }

  /* Called once on boot. If Square sent us back, finish what was started before we left. */
  function squareReturn() {
    const q = new URLSearchParams(location.search);
    const raw = q.get('data');
    if (!raw) return null;
    // Clear it from the address bar so a refresh does not replay the payment.
    try { history.replaceState({}, '', location.pathname); } catch (e) {}
    let out = {};
    try { out = JSON.parse(raw); } catch (e) { return null; }
    let job = {};
    try { job = JSON.parse(localStorage.getItem(SQ_PENDING) || '{}'); } catch (e) {}
    try { localStorage.removeItem(SQ_PENDING); } catch (e) {}
    const band = job.band || out.state || '';
    if (out.status !== 'ok') {
      const why = {
        payment_canceled: 'The payment was canceled in Square.',
        not_logged_in: 'Nobody is signed in to Square on this device.',
        no_network_connection: 'Square had no signal.',
        could_not_perform: 'Square has an unfinished transaction open — clear it and try again.',
        user_not_active: 'That Square location has not enabled card processing.',
        user_id_mismatch: 'The Square location signed in here is not the one in Settings.',
        data_invalid: 'Square rejected the request. Check the application ID and that the Web Callback URL in the Square Developer Console matches the Facility app link exactly.',
      }[out.error_code] || ('Square said: ' + (out.error_code || 'something went wrong') + '.');
      return { ok: false, band: band, job: job, message: why + (band ? ' Nothing was recorded against ' + band + '.' : '') };
    }
    // Offline Mode returns no transaction_id, only the device-generated one. Keep whichever came.
    const id = out.transaction_id || out.client_transaction_id || '';
    return { ok: true, band: band, job: job, squareId: id,
      offline: !out.transaction_id && !!out.client_transaction_id };
  }

  /* Finish a returned Square payment: queue it the same way a hand-keyed one would be, so an
     offline queue, a duplicate guard and the audit line all behave identically. */
  function squareFinish(r) {
    if (!r) return;
    if (!r.ok) { toast(r.message, false); return; }
    const job = r.job || {};
    const f = Object.assign({}, job.fields || {}, { method: 'Card (Square)', squareId: r.squareId });
    queue(job.action || 'payfee', f, (job.label || 'Payment') + ' ' + (r.band || ''));
    toast('Square payment taken' + (r.offline ? ' (offline — it will settle when Square has signal)' : '') +
      '. ' + (r.band || '') + ' recorded.', true);
  }

  /* ---------- front desk ----------
     Four jobs that are one job: a deer arriving, a deer leaving, a drop-off to claim, and money.
     They lived on four screens, which works for somebody who has used the app all season and
     does not work for whoever is covering the counter on the Saturday of shotgun week. Nothing
     here is a new action — it is the same ones, in the order the person at the desk meets them. */
  /* The front desk is drawn from the last copy we were sent, straight away, and then redrawn when
     the fresh one lands. Joe, 7 November: "clicking front desk and still having a lag for how long
     it takes to page to load." The pressed state made the tap feel heard; this is the rest of it.

     A screen that appears instantly with figures a minute old, marked as such, beats a spinner —
     the counter is usually looking for the hunter's name in the collect list, and that does not
     change between one minute and the next. Nothing is acted on from the cached copy: every tap
     from here goes to the server as it always did. */
  async function showDesk() {
    frame('desk', 'Front desk', '<div id="dk"><p class="status">Loading…</p></div>');
    let d;
    try { d = await call({ action: 'desk' }); }
    catch (e) { document.getElementById('dk').innerHTML = '<div class="note bad">' + esc(e.offline ? 'Needs signal.' : e.message) + '</div>'; return; }
    drawDesk(d, d.fromCache || 0);
  }

  function drawDesk(d, cachedAt) {
    frame('desk', 'Front desk', '<div id="dk"></div>');
    const box = document.getElementById('dk');

    const row = x => {
      const tone = x.forfeitDue ? 'bad' : x.overdue ? 'warn' : '';
      const priv = x.kind === 'private';
      const detail = priv
        ? 'processed \u00b7 ready since ' + esc(x.since) + (x.lb ? ' \u00b7 ' + x.lb + ' lb' : '')
        : 'in ' + x.daysHeld + ' day' + (x.daysHeld === 1 ? '' : 's') +
          (x.overdue ? ' \u00b7 <b>' + Math.floor(x.overdueDays) + ' past collection</b>'
                     : ' \u00b7 collect by ' + esc(x.collectBy));
      return '<div class="trow' + (tone ? ' ' + tone : '') + '" data-out="' + esc(x.band) + '">' +
        (deskSel ? '<input type="checkbox" class="selbox" data-sel="' + esc(x.band) + '"' + (deskSel.has(x.band) ? ' checked' : '') + ' aria-label="Select band ' + esc(x.band) + '">' : '') +   // v173
        '<div><b>' + esc(x.band) + '</b> <span class="hint">' + (priv ? 'processing' : 'cold storage') + '</span>' +
        (x.colour ? ' \u00b7 ' + esc(x.colour) : '') +
        '<div class="status">' + esc(x.hunter || 'no name') + ' \u00b7 ' + esc(x.deer || 'deer') +
        ' \u00b7 ' + detail + '</div></div>' +
        '<div class="tval" style="font-size:17px">' + (x.waived ? '\u2014' : money(x.owing)) + '</div></div>';
    };

    /* v173: "Select several". The ticks are kept through this screen's own redraws; a deer that has
       gone since is dropped from them. */
    if (deskSel) { v173Css(); Array.from(deskSel).forEach(b => { if (!d.collect.some(x => x.band === b)) deskSel.delete(b); }); }
    const selFoot = () => {
      const sel = d.collect.filter(x => deskSel.has(x.band));
      const also = sel.length ? d.collect.filter(x => !deskSel.has(x.band) && sel.some(y => deskSame(x, y))) : [];
      return (also.length ? '<div class="note" id="alsohis"><b>Also his:</b> ' +
          also.map(x => '<button type="button" class="btn ghost" data-also="' + esc(x.band) + '" style="margin:4px 6px 0 0;padding:8px 10px;font-size:15px">' + esc(x.band) + ' · ' + esc(x.deer || 'deer') + ' · ' + (x.kind === 'private' ? 'processing' : 'cold storage') + '</button>').join('') +
          (also.length > 1 ? '<button type="button" class="btn" id="alsoall" style="margin:4px 6px 0 0;padding:8px 10px;font-size:15px">Add all ' + also.length + '</button>' : '') + '</div>' : '') +
        '<button class="btn" id="relsel" style="width:100%;margin-top:8px"' + (sel.length ? '' : ' disabled') + '>Release selected (' + sel.length + ')</button>';
    };
    box.innerHTML =
      (cachedAt
        ? '<div class="status" style="margin:0 2px 8px">Last loaded ' +
          (Date.now() - cachedAt < 60000 ? 'a moment ago' : Math.round((Date.now() - cachedAt) / 60000) + ' min ago') +
          ' · checking for changes…</div>'
        : '') +
      '<div class="card">' +
      (d.open
        ? '<div class="note ok"><b>Posted hours — open.</b> A deer arriving now is not a call-out.</div>'
        /* v182 (backend 159): what staff are paid (`calloutFee`, 0 now) and what a hunter is charged
           (`calloutCharge`) are two amounts. A backend before 159 sends only the first. */
        : '<div class="note warn"><b>Outside posted hours.</b> Anyone coming in for a deer now is a call-out' +
          (Number(d.calloutFee) > 0 ? ': Home Ground pays ' + money(d.calloutFee) : '') +
          (d.passCallout && d.charging ? (Number(d.calloutFee) > 0 ? ', and ' : ': ') + (d.calloutCharge == null ? 'it' : money(d.calloutCharge)) + ' is added to a cold-storage-only hunter\'s charge.' : '.') +
          (d.nextWindow ? ' Next open: ' + esc(d.nextWindow.day + ' ' + d.nextWindow.start) + '.' : '') + '</div>') +
      '<div class="tiles">' + tile(d.today.in, 'In today') + tile(d.today.out, 'Out today') +
      tile(d.cooler.inCooler + '/' + d.cooler.cap, 'Cooler') + tile(d.collect.length, 'To collect') + '</div>' +
      gateWarn(d.gate) +
      '</div>' +

      /* From here down, the screen runs in the order the counter meets it: somebody on their way,
         somebody at the door, the money on deer already here, then a deer going back out. It used
         to run arrivals, departures, drop-offs, which asked whoever was covering the door on a
         Saturday to hold the sequence in their head rather than read it off the screen. */

      group('1 · On their way') +
      (d.drops.length
        ? '<div class="card"><b>Open drop-offs (' + d.drops.length + ')</b>' +
          '<div class="status">Somebody texted the line and is on their way. ' +
          (d.onCall ? 'On call today: ' + esc(d.onCall.name || d.onCall.number) + '.' : 'Nobody is on call today.') + '</div>' +
          d.drops.map(o => '<div class="trow"><div><b>' + esc(o.hunter || 'A hunter') + '</b>' +
            '<div class="status">' + esc(o.when || '') + (o.callout ? ' · call-out' : '') +
            (o.claimedName ? ' · ' + esc(o.claimedName) + ' is going' : ' · nobody has claimed it') + '</div></div></div>').join('') +
          '<div class="deskrow"><button class="btn alt" data-go2="raisedrop">Another one is coming in</button>' +
          '<button class="btn ghost" data-go2="oncall">On call and drop-offs</button></div></div>'
        : '<div class="card"><p class="status">Nobody has texted the line. ' +
          (d.onCall ? 'On call today: ' + esc(d.onCall.name || d.onCall.number) + '.' : 'Nobody is on call today.') + '</p>' +
          '<div class="deskrow"><button class="btn alt" data-go2="raisedrop">A deer is coming in</button>' +
          '<button class="btn ghost" data-go2="oncall">On call and drop-offs</button></div></div>') +

      /* The buttons now sit in their own row with space around them. They used to run straight on
         from the heading with no margin at all, so on a phone they jammed against the text above
         and below and read as though they were covering it (Joe, 6 November). */
      group('2 · At the door') +
      '<div class="card"><b>A deer is here</b>' +
      '<div class="status">Donated and privately processed deer are never turned away. Only cold-storage-only deer wait for space.</div>' +
      '<div class="deskrow"><button class="btn" data-go2="intake">Check a deer in</button>' +
      '<button class="btn alt" data-go2="quick">Quick check-in: several deer</button></div></div>' +   // v163

      /* Money still out on deer that are here. It sits above the collection list because this is
         the one the counter can do something about while the hunter is still in front of them. */
      ((d.unpaid || []).length
        ? group('3 · Still owing') +
          '<div class="card"><b>Waiting on payment (' + d.unpaid.length + ')</b>' +
          '<div class="status">Custom processing is paid before the deer is cut. Tap one to take the money.</div>' +
          d.unpaid.map(x => '<div class="trow" data-pay="' + esc(x.band) + '"><div><b>' + esc(x.hunter || 'no name') + '</b>' +
            '<div class="status">' + esc(x.band) + ' · ' + esc(x.deer || 'deer') + ' · ' +
            (x.status === 'Processing' ? 'on the bench' : x.hours + ' h hung') +
            (x.paid ? ' · ' + money(x.paid) + ' of ' + money(x.price) + ' paid' : '') + '</div></div>' +
            '<div class="tval" style="font-size:17px">' + money(x.owing) + '</div></div>').join('') +
          '</div>'
        : '') +

      group(((d.unpaid || []).length ? '4' : '3') + ' \u00b7 Going back out') +
      /* The scan lives here as of 9 November (Joe). Tapping the deer off the list is the normal
         way; scanning the band is the same job done from the band in the hunter's hand, which is
         faster when the list is long and surer when two hunters share a surname. It is also the
         door to a cooler move, so it stays available even with nothing waiting to collect. */
      '<div class="card" id="collectcard"><b>Collecting a deer (' + d.collect.length + ')</b>' +
      (d.collect.length
        ? '<div class="status">' + (deskSel ? 'Tick every deer going out together. One confirmation releases them, each with its own record.'
            : 'Tap the deer they came for \u2014 cold storage and finished processing together, longest waiting first.') + '</div>' +
          (d.collect.length > 1 || deskSel ? '<div class="deskrow"><button class="btn ghost" id="selseveral">' + (deskSel ? 'Stop selecting' : 'Select several') + '</button></div>' : '') +
          d.collect.map(row).join('') + (deskSel ? selFoot() : '')
        : '<p class="status">Nothing waiting to be collected.</p>') +
      '<div class="deskrow"><button class="btn ghost" data-go2="scan">Scan a band instead</button></div></div>' +

      '<div class="card"><b>What things cost</b><div class="status">' +
      (d.charging
        ? 'Cold storage ' + money(d.fee) + ' for ' + d.coldDays + ' days, then ' + money(d.weekFee) + ' a week. '
        : '<b>Cold storage is free at the moment</b> \u2014 nothing is charged for hanging a deer until the Tick Free MV agreement is settled. Deer still come out within ' + d.coldDays + ' days. ') +
      'Private processing ' + money(d.privatePrice) + ', paid before the deer is cut. Donating is free' + (d.charging ? ' and waives cold storage' : '') + '. ' +
      (d.passCallout && d.charging ? 'Outside posted hours adds ' + money(d.calloutCharge == null ? d.calloutFee : d.calloutCharge) + ' per trip.' : '') +
      '</div></div>' +
      group('Skulls and antlers') + skullDeskHtml() +   // v176
      '<div id="outbox"></div>';

    box.querySelectorAll('.trow[data-out]').forEach(el => { el.onclick = e => {
      if (!deskSel) return openCheckout(el.dataset.out, d);
      // v173: selecting. The row and its box both tick it.
      const b = el.dataset.out; if (deskSel.has(b)) deskSel.delete(b); else deskSel.add(b);
      drawDesk(d, 0);
    }; });
    { const ss = document.getElementById('selseveral'); if (ss) ss.onclick = () => { deskSel = deskSel ? null : new Set(); drawDesk(d, 0); };
      box.querySelectorAll('[data-also]').forEach(a => a.onclick = () => { deskSel.add(a.dataset.also); drawDesk(d, 0); });
      const aa = document.getElementById('alsoall'); if (aa) aa.onclick = () => { box.querySelectorAll('[data-also]').forEach(a => deskSel.add(a.dataset.also)); drawDesk(d, 0); };
      const rs = document.getElementById('relsel'); if (rs) rs.onclick = () => openMultiRelease(d); }
    box.querySelectorAll('.trow[data-pay]').forEach(el => { el.onclick = () => showDeer(el.dataset.pay); });
    box.querySelectorAll('[data-go2]').forEach(el => { el.onclick = () => GO[el.dataset.go2](); });
  }

  /* Handing a deer over. The money is due here, and this is the only place it is asked for — but
     it is deliberately not a gate. Refusing to hand back a hunter's own carcass over $50 is a lien
     claim, and not one worth making at a counter with other hunters watching. A manager can let it
     go unpaid with a reason. What cannot happen is the question going unasked. */
  /* Handing a deer over — a hang-only one the hunter collects whole, or a privately processed one
     with $250 on it. Same door, same three questions: who is taking it, has the money been
     settled, and release it. They used to live on two screens, which split the counter's job for
     no reason anyone standing at it would recognise.

     The money is due here, and this is deliberately not a gate. Refusing to hand back a hunter's
     own carcass over a fee is a lien claim, and not one worth making at a counter with other
     hunters watching. A manager can let it go unpaid with a reason. What cannot happen is the
     question going unasked. */
  function openCheckout(band, d) {
    const x = d.collect.filter(r => r.band === band)[0];
    if (!x) return;
    const ob = document.getElementById('outbox');
    const owes = !x.waived && x.owing > 0;
    const priv = x.kind === 'private';

    const breakdown = priv
      ? '<div class="note"><b>' + money(x.due) + '</b> — custom processing' +
        (x.porkFat ? ', pork fat added' : '') +
        (x.lb ? ' · ' + x.lb + ' lb packaged' : '') +
        (x.paid ? ' · ' + money(x.paid) + ' already paid' : '') +
        '<br><b>' + (owes ? money(x.owing) + ' due now' : 'Settled') + '</b></div>' +
        (x.cuts ? '<div class="status"><b>Cut sheet:</b> ' + esc(x.cuts) + '</div>' : '')
      : x.waived
        ? '<div class="note ok"><b>Nothing to pay.</b> They donated a deer this season.</div>'
        : '<div class="note"><b>' + money(x.due) + '</b> — ' + money(x.base) + ' storage' +
          (x.weeks > 1 ? ' (' + x.weeks + ' weeks)' : '') +
          (x.calloutDue ? ' plus ' + money(x.calloutDue) + ' call-out' + (x.callouts > 1 ? ' ×' + x.callouts : '') : '') +
          (x.paid ? ' · ' + money(x.paid) + ' already paid' : '') +
          '<br><b>' + (owes ? money(x.owing) + ' due now' : 'Settled') + '</b></div>';

    ob.innerHTML = '<div class="card"><b>Checking out ' + esc(band) + '</b>' +
      '<div class="status">' + (priv ? '<b>Custom processing</b>' : '<b>Cold storage</b>') + ' · ' +
      esc(x.hunter || 'no name') + ' · ' + esc(x.deer || 'deer') +
      (x.confirmation ? ' · ' + esc(x.confirmation) : '') +
      (priv ? ' · finished ' + esc(x.since) : ' · in ' + x.daysHeld + ' days') + '</div>' +
      (x.skull ? '<div class="note warn" style="font-size:17px"><b>The skull and antlers go with him.</b> ' +
        'It is tagged ' + esc(band) + ' at the skinning station. Do not let him leave without it.</div>' +
        '<label class="choice"><input id="skullwent" type="checkbox"> <span><b>The skull went with him</b></span></label>' : '') +   // v176
      breakdown +
      (!priv && !d.open && d.passCallout && d.charging
        ? '<label class="choice"><input type="checkbox" id="ocnc"> <span>This collection is <b>not</b> a call-out — we were here anyway</span></label>'
        : '') +
      // v173: no confirmation number, no release, unless a manager says why (backend 150).
      (x.noConf ? '<div class="note bad" id="ocnoconf"><b>No MassWildlife confirmation number.</b> ' +
          (d.manager ? 'Enter it first (Owes a confirmation number), or say why it is going out without one.' : 'Enter it first (Owes a confirmation number), or ask a manager to release it.') + '</div>' +
          (d.manager ? '<input id="occr" type="text" maxlength="200" placeholder="Why it is going out without a number">' : '') : '') +
      '<label for="octo">Who is collecting it?</label><input id="octo" type="text" autocomplete="off" value="' + esc(x.hunter || '') + '" autocapitalize="words" autocorrect="off" spellcheck="false">' +
      (priv ? '<label for="oclb">Pounds going out <span class="hint">Leave as is unless it was reweighed</span></label>' +
        '<input id="oclb" type="number" inputmode="decimal" value="' + esc(x.lb || '') + '">' : '') +
      (owes
        ? (squareReady()
            ? '<button class="btn" id="ocsq">Take ' + money(x.owing) + ' on Square</button>' +
              '<div class="status">Hands the amount to Square on this device and brings the receipt back. Or record it by hand:</div>'
            : '') +
          '<label for="ocm">How are they paying?</label><select id="ocm"><option value="">Choose…</option>' +
          (d.methods || ['Cash', 'Card (Square)', 'Check']).map(m => '<option>' + esc(m) + '</option>').join('') + '</select>' +
          (d.manager
            ? '<label class="choice"><input type="checkbox" id="ocu"> <span>Let it go <b>unpaid</b> — I will chase it</span></label>' +
              '<input id="ocur" type="text" placeholder="Why it is going out unpaid" hidden>'
            : '<p class="status">If they cannot pay, a manager has to release it.</p>')
        : '') +
      '<div class="err" id="ocerr"></div>' +
      '<button class="submit" id="ocgo">Check ' + esc(band) + ' out</button></div>';

    const u = document.getElementById('ocu');
    if (u) u.onchange = () => { document.getElementById('ocur').hidden = !u.checked; };

    const err = m => { document.getElementById('ocerr').textContent = m; };
    const gather = () => {
      const to = document.getElementById('octo').value.trim();
      if (!to) { err('Say who collected it. The record has to name a person.'); return null; }
      const f = { band: band, to: to };
      if (x.noConf) {   // v173
        const cr = document.getElementById('occr'), why = cr ? cr.value.trim() : '';
        if (!why) { err(d.manager ? 'Say why it is going out without a confirmation number, or enter the number first.' : 'It has no confirmation number. Enter it first, or ask a manager to release it.'); return null; }
        f.confReason = why;
      }
      const nc = document.getElementById('ocnc');
      if (nc && nc.checked) f.callout = false;
      const lb = document.getElementById('oclb');
      if (lb && lb.value) f.pounds = lb.value;
      { const sw = document.getElementById('skullwent'); if (sw && sw.checked) f.skullWent = true; }   // v176
      return f;
    };

    /* The Square path leaves the app, so everything needed to finish has to be handed over now.
       We send the whole check-out, not just the payment — when Square returns, the deer goes out
       in one queued action rather than a payment that half-happened. */
    const sq = document.getElementById('ocsq');
    if (sq) sq.onclick = () => {
      const f = gather();
      if (!f) return;
      const ok = squareStart({ amount: x.owing, band: band, hunter: x.hunter,
        action: 'checkout', label: 'Release', fields: f });
      if (!ok) err('Square is not set up on this device. Record it by hand instead.');
    };

    elOr('ocgo').onclick = () => {
      const f = gather();
      if (!f) return;
      if (owes) {
        const unpaid = document.getElementById('ocu');
        if (unpaid && unpaid.checked) {
          const why = document.getElementById('ocur').value.trim();
          if (!why) return err('Say why it is going out unpaid.');
          f.unpaid = true; f.unpaidReason = why;
        } else {
          const m = document.getElementById('ocm').value;
          if (!m) return err('Choose how they paid, or mark it unpaid.');
          f.method = m;
        }
      }
      queue('checkout', f, 'Release ' + band);
      toast(band + ' released.', true);
      showDesk();
    };
  }

  /* Cold storage, as money rather than as deer (6 Nov). v155 (Joe, 28 November: "That
     information is on the Deer board"): it had a screen of its own, and is now the first thing
     inside "Cold storage only" on the Deer Board. One button opens it, so the board does not
     ask the backend for it on every redraw. Everything the screen did is here: the price, the
     four totals, the cooler gate, each deer's days and what it owes, and for one deer at a time
     logging a call, taking the storage charge and, a manager, forfeiting it.

     Who reaches it is exactly who did: a manager had a tile for it on Home, so a manager has the
     button here; intake had only the link on Facility status (the agreed price is not for the
     counter to quote: Joe, 7 November), so intake sees it here only when sent by that link. */
  let coldFees = null, coldFeesOpen = false, coldFeesAt = 0, coldFeesBusy = false;
  function coldFeesBox() {
    if (!seesCounter() || (!isMgr() && !coldFeesOpen)) return '';
    return '<div id="coldfees" style="margin:4px 0 10px">' + (!coldFeesOpen
      ? '<button class="btn ghost" id="cfopen" style="width:100%">Fees and collection: what is owed, who to call</button>'
      : coldFees ? coldFeesHtml(coldFees) : '<p class="status">Loading the fees…</p>') + '</div>';
  }
  function coldFeesHtml(d) {
    const row = x => {
      const tone = x.forfeitDue ? 'bad' : x.overdue ? 'warn' : '';
      const state = x.waived ? 'free: donated this season'
        : x.settled ? 'paid'
        : x.overdue ? Math.floor(x.overdueDays) + ' day' + (Math.floor(x.overdueDays) === 1 ? '' : 's') + ' past collection'
        : 'collect by ' + x.collectBy;
      return '<div class="trow' + (tone ? ' ' + tone : '') + '" data-cband="' + esc(x.band) + '" style="cursor:pointer">' +
        '<div><b>' + esc(x.band) + '</b> · ' + esc(x.hunter || 'no name') +
        '<div class="status">in ' + x.daysHeld + ' day' + (x.daysHeld === 1 ? '' : 's') + ' · ' + esc(state) +
        (x.phone ? ' · <a href="tel:' + esc(String(x.phone).replace(/[^\d+]/g, '')) + '">' + esc(x.phone) + '</a>' : ' · no phone on file') +
        (x.attempts ? ' · ' + x.attempts + ' attempt' + (x.attempts === 1 ? '' : 's') + ' logged' : '') +
        '</div></div>' +
        '<div class="tval" style="font-size:17px">' + (x.waived ? '-' : money(x.owing)) + '</div></div>';
    };
    return (d.charging
        ? '<div class="card"><b>What cold storage costs</b><div class="status">' +
          money(d.fee) + ' a deer, covering ' + d.coldDays + ' days. ' + money(d.weekFee) +
          ' for each week after that, or part of one. The hunter is texted on day ' + d.remindDays +
          ' to collect within 48 hours. Donating a deer this season makes it free; private processing includes it.</div>'
        : '<div class="card"><b>Cold storage is free at the moment</b><div class="status">' +
          'Charging is held until the Tick Free MV agreement is reached, so nothing is owed on any deer below. ' +
          'The agreed price is ' + money(d.fee) + ' for ' + d.coldDays + ' days and ' + money(d.weekFee) +
          ' a week after that, and it switches on in Settings when the agreement is signed. ' +
          'The hunter is still texted on day ' + d.remindDays + ' to collect within 48 hours.</div>') +
      '<div class="tiles">' + tile(d.deer.length, 'Hanging now') + tile(money(d.owingTotal), 'Owing') +
      tile(d.overdueCount, 'Past collection') + tile(money(d.takenThisSeason), 'Taken this season') + '</div>' +
      gateWarn(d.gate) + '</div>' +
      (d.deer.length
        ? '<div class="card"><b>What each one owes (' + d.deer.length + ')</b>' +
          '<div class="status">Longest first. ' + (isViewer() ? '' : 'Tap one to log a call, take payment or forfeit it.') + '</div>' +
          d.deer.map(row).join('') + '</div>'
        : '<div class="card"><b>What each one owes</b><p class="status">No cold-storage-only deer hanging.</p></div>') +
      (d.forfeitReady
        ? '<div class="note bad"><b>' + d.forfeitReady + ' deer can be forfeited.</b> Three logged attempts to reach the hunter are needed first, ' +
          'and it only binds because the drop-off slip says so.</div>'
        : '') +
      '<div class="form" id="actbox"></div>' +
      '<button class="plain" id="cfclose" style="display:block;margin:4px auto 0">Hide fees and collection</button>';
  }
  function coldFeesWire() {
    const box = document.getElementById('coldfees'); if (!box) return;
    const o = document.getElementById('cfopen');
    if (o) o.onclick = () => { coldFeesOpen = true; coldFees = null; box.innerHTML = '<p class="status">Loading the fees…</p>'; coldFeesLoad(); };
    const c = document.getElementById('cfclose');
    if (c) c.onclick = () => { coldFeesOpen = false; if (current === 'board') showBoard(); };
    // One row open at a time: the actions need the band, and there is no sense in several forms.
    if (!isViewer()) box.querySelectorAll('.trow[data-cband]').forEach(el => { el.onclick = e => { if (!(e.target && e.target.closest && e.target.closest('a'))) openStorage(el.dataset.cband); }; });
    // Opened, and nothing in hand or what is in hand is two minutes old: ask again, behind what is showing.
    if (coldFeesOpen && (!coldFees || Date.now() - coldFeesAt > 120000)) coldFeesLoad();
  }
  async function coldFeesLoad() {
    if (coldFeesBusy) return;
    coldFeesBusy = true;
    try {
      const d = await call({ action: 'fees', __fresh: true });
      coldFees = d; coldFeesAt = Date.now();
      const b = document.getElementById('coldfees');
      // Not over a form somebody has open on one of the deer.
      if (b && coldFeesOpen && !(document.getElementById('actbox') || {}).firstChild) { b.innerHTML = coldFeesHtml(d); coldFeesWire(); }
    } catch (e) {
      coldFeesAt = Date.now();   // so a failure is not asked again on every redraw
      const b = document.getElementById('coldfees');
      if (b && coldFeesOpen && !coldFees) b.innerHTML = '<div class="note bad" id="cferr">' + esc(e.offline ? 'The fees need signal.' : e.message) + '</div>' +
        '<button class="plain" id="cfclose" style="display:block;margin:4px auto 0">Hide fees and collection</button>';
      const c = document.getElementById('cfclose'); if (c) c.onclick = () => { coldFeesOpen = false; if (current === 'board') showBoard(); };
    } finally { coldFeesBusy = false; }
  }
  /* Facility status, and anything that used to open the Cold storage screen, comes here. */
  function showColdFees() {
    boardOpen.add('Cooler'); boardOpen.add('Cooler/Cold storage');
    // Asked for afresh, and nothing from an earlier look is shown meanwhile: the phone may have changed hands.
    coldFeesOpen = true; coldFees = null; coldFeesAt = 0;
    showBoard();
    setTimeout(() => { const b = document.getElementById('coldfees'); if (b && b.scrollIntoView) b.scrollIntoView({ block: 'start' }); }, 60);
  }

  function openStorage(band) {
    const d = coldFees, x = d && d.deer.filter(r => r.band === band)[0];
    const ab = document.getElementById('actbox');
    if (!x || !ab) return;
    /* data-keep: while this is open the board is not redrawn under it (formInUse). */
    ab.innerHTML = '<div class="card" data-keep data-cact="' + esc(band) + '"><b>' + esc(band) + '</b> · ' + esc(x.hunter || 'no name') +
      '<div class="status">In ' + x.daysHeld + ' days. ' +
      (x.waived ? 'Free: they donated this season.' : money(x.owing) + ' owing of ' + money(x.due) + '.') +
      ' Forfeiture at ' + x.forfeitAt + ' days.</div>' +
      '<button class="btn" id="sc">Log an attempt to reach them</button>' +
      (!x.waived && x.owing > 0 ? '<label for="smeth">Take payment</label><select id="smeth">' +
        '<option value="">How did they pay?</option>' +
        (d.methods || ['Cash', 'Card (Square)', 'Check']).map(m => '<option>' + esc(m) + '</option>').join('') +
        '</select><button class="btn" id="sp">Mark ' + money(x.owing) + ' paid</button>' : '') +
      (d.manager && x.forfeitDue
        ? '<label for="fwhy">Forfeit this deer <span class="hint">It becomes a donated deer and what is owed is written off</span></label>' +
          '<input id="fwhy" type="text" placeholder="What happened">' +
          '<button class="submit" id="ff">Forfeit ' + esc(band) + ' to donation</button>'
        : x.forfeitDue ? '<p class="status">A manager forfeits a deer.</p>' : '') +
      '<div class="err" id="serr"></div><button class="btn ghost" id="sclose">Close</button></div>';
    const done = () => { const a = document.getElementById('actbox'); if (a) a.innerHTML = ''; coldFeesAt = 0; coldFeesLoad(); };
    elOr('sclose').onclick = () => { const a = document.getElementById('actbox'); if (a) a.innerHTML = ''; };
    const go = async (fields, action) => {
      const e = document.getElementById('serr'); e.textContent = '';
      try { await call({ action: action, fields: fields }); done(); }
      catch (err) { const e2 = document.getElementById('serr'); if (e2) e2.textContent = err.offline ? 'Needs signal.' : err.message; }
    };
    elOr('sc').onclick = () => go({ band: band, how: 'called' }, 'storagecontact');
    const sp = document.getElementById('sp');
    if (sp) sp.onclick = () => {
      const m = document.getElementById('smeth').value;
      if (!m) { document.getElementById('serr').textContent = 'Say how they paid.'; return; }
      queue('payfee', { band: band, method: m }, 'Storage charge ' + band);
      done();
    };
    const ff = document.getElementById('ff');
    /* Two taps (v98). One tap used to take a hunter's deer: it becomes a donated deer, goes on
       MassWildlife's sheet as a donation, and what he owes is written off. The first tap says
       exactly what will happen and arms the button; the second does it. */
    if (ff) ff.onclick = () => {
      if (ff.dataset.armed !== '1') {
        ff.dataset.armed = '1'; ff.textContent = 'Tap again to forfeit ' + band;
        document.getElementById('serr').innerHTML = '<div class="note warn" id="ffwarn"><b>This takes ' + esc(x.hunter || 'the hunter') +
          '’s deer.</b> ' + esc(band) + ' becomes a donated deer and goes on MassWildlife’s sheet, and ' +
          (x.waived ? 'the charge is closed' : money(x.owing) + ' owing is written off') +
          '. Tap again only if that is what you mean. <button class="plain" id="ffno" style="padding:0">Don’t forfeit</button></div>';
        const no = document.getElementById('ffno');
        if (no) no.onclick = () => { ff.dataset.armed = '0'; ff.textContent = 'Forfeit ' + band + ' to donation'; document.getElementById('serr').textContent = ''; };
        return;
      }
      ff.disabled = true;
      go({ band: band, note: document.getElementById('fwhy').value.trim() }, 'forfeit').then(() => { const f2 = document.getElementById('ff'); if (f2) { f2.disabled = false; f2.dataset.armed = '0'; f2.textContent = 'Forfeit ' + band + ' to donation'; } });
    };
  }

  /* ---------- numbers ---------- */
  function weekHtml(w) {
    const s = S();
    const row = (label, val, note, cls) => '<div class="trow' + (cls ? ' ' + cls : '') + '"><div><b>' + esc(label) + '</b>' + (note ? '<div class="status">' + esc(note) + '</div>' : '') + '</div><div class="tval">' + esc(val) + '</div></div>';
    const total = w.total === undefined ? w.pay : w.total;
    /* v171 (backend 148): piece pay is two stages, each split across its crew, so "deer" is
       credit in tenths and the dollars are to the cent. */
    const shares = (w.breakdownShares || w.packagingShares);
    return '<div class="card"><b>This week</b> <span class="status">(since ' + esc(dayName(w.since)) + ')</span>' +
      '<div class="tiles">' + tile(deerTxt(w.deer), 'Deer processed') + tile(w.skinned === undefined ? '—' : w.skinned, 'Deer skinned') +
      tile(fmt(w.hours), 'Hours clocked') + tile(w.hours ? usd(w.perHour) : '—', 'Per hour') + '</div>' +
      row('Processing', usd(w.pay), shares ? 'breakdown shares ' + one(w.breakdownShares) + ' at $' + nz(s.breakdownRate, 75) + ' · packaging shares ' + one(w.packagingShares) + ' at $' + nz(s.packRate, 50) +
        ' · each split evenly across the crew' : deerTxt(w.deer) + ' deer at $' + s.pieceRate) +
      (w.skinPay ? row('Skinning', usd(w.skinPay), (w.skinned || 0) + ' deer at $' + (nz(s.skinRate, 25))) : '') +
      /* v182 (backend 159): no intake fee, call-out pay or standby from 12/7/2026. Each line shows
         only while there is money on it, in the backend's words: a week that earned some keeps it. */
      (w.intakePay ? row('At the door', usd(w.intakePay), (w.intakeSay || ((w.paidIntakes === undefined ? (w.intakes || 0) : w.paidIntakes) + ' deer at $' + (nz(s.intakeFee, 10)))) +
        (w.turnedAway ? ', including ' + w.turnedAway + ' turned away' : ''), 'doorrow') : '') +
      (w.calloutPay ? row('Call-outs', usd(w.calloutPay), w.calloutSay || '', 'calloutrow') : '') +
      (w.standbyPay ? row('On call', usd(w.standbyPay), w.standbySay || '', 'standbyrow') : '') +
      (w.otherPay ? row('Other time', usd(w.otherPay), fmt((w.otherHours || 0) - (w.otherWagedHours || 0)) + ' h at $' + (nz(s.otherHourly, 25))) : '') +
      (w.closePay || w.closeDays ? row('Close-out', usd(w.closePay), (w.closeDays || 0) + ' day' + (w.closeDays === 1 ? '' : 's') + ' paid on the close-out crew') : '') +   // v175: its own line; the weekly wage no longer leaves anybody unpaid
      (w.wagePay ? row('Weekly wage', usd(w.wagePay), 'in place of the hourly rate for Other time') : '') +
      (!w.pay && w.deer > 0 ? '<div class="status" data-nopiece style="margin:2px 0 6px">No piece or skinning pay is earned on this number (Settings “No piece pay for”).</div>' : '') +   // v176
      (w.adjustPay ? (w.adjustments && w.adjustments.length ? w.adjustments : [{ amount: w.adjustPay, reason: '' }]).map(a => row('Adjustment', usd(a.amount), (a.reason || 'Pay adjustments') + (a.date ? ' · ' + a.date : ''))).join('') : '') +
      row('This week', usd(total + (w.adjustPay || 0)), '') +
      (w.uncheckedHours ? row('Unchecked hours', one(w.uncheckedHours), 'closed automatically, waiting for a manager; not counted for overtime until checked', 'warnrow') : '') +
      (w.otherTapHours ? row('Other hours with processing taps', one(w.otherTapHours), 'a manager has to check these', 'warnrow') : '') +
      '<div class="status" style="margin-top:8px">All clocked time counts, including cleaning, waiting and training.' +
      (w.topUp ? ' Home Ground tops you up to minimum wage: ' + usd(w.topUp) + ' so far this week.' : '') +
      /* Overtime used to say only how many hours you had gone over, which told nobody what was
         owed. With a weekly wage and a piece rate in the same week the rate is the weighted
         average of everything earned, not the hourly — so it is worth showing. */
      (w.overtime ? ' <b>Overtime: ' + fmt(w.overtime) + ' hours over 40' +
        (w.overtimePay ? ', ' + usd(w.overtimePay) + ' owed on top at a ' + usd(w.regularRate) + ' regular rate' : '') + '.</b>' : '') +
      (w.owed && w.owed !== w.total ? ' Due this week including top-up and overtime: <b>' + usd(w.owed) + '</b>.' : '') + '</div></div>';
  }
  async function showNumbers() {
    frame('numbers', 'My numbers', '<div id="nums"><p class="status">Loading…</p></div>');
    const box = document.getElementById('nums');
    let out;
    try { out = await call({ action: 'stats' }); } catch (e) { out = { mine: st.home.mine, week: st.home.week }; if (!out.mine) { box.innerHTML = '<div class="note bad">' + esc(e.offline ? 'Needs signal.' : e.message) + '</div>'; return; } }
    const m = out.mine, s = S();
    box.innerHTML = weekHtml(out.week) +
      '<div class="card"><b>Season so far</b><div class="tiles">' +
      tile(m.deer, 'Deer processed') + tile(m.skinned === undefined ? '—' : m.skinned, 'Deer skinned') +
      tile(m.checkedIn === undefined ? '—' : m.checkedIn, 'Checked in') + tile(m.turnedAway || 0, 'Turned away') +
      tile(m.donated, 'Donated deer') + tile(fmt(m.packagedLb), 'lb packaged') +
      tile(fmt(m.groundVenisonLb), 'lb ground venison') +
      tile(m.groundPackages, s.pkgSize + ' lb packages') + tile(fmt(m.porkFatLb), 'lb pork fat') + tile(fmt(m.intactLb), 'lb intact cuts') + tile(m.avgYield ? m.avgYield + '%' : '—', 'Avg venison yield') +
      '</div><div class="status">Ground venison is calculated: packages × ' + esc(s.pkgSize) + ' lb, less the pork fat (' + esc(s.fatDonated) + '%).' +
      (m.avgMinutes ? ' Average ' + m.avgMinutes + ' minutes a deer.' : '') + '</div></div>';
  }
  async function showTeam() {
    frame('team', 'Team numbers', '<div id="team"><p class="status">Loading…</p></div>');
    const box = document.getElementById('team');
    try {
      const out = await call({ action: 'team' }), t = out.totals;
      // v182 (backend 159): the week's door column only while the door pays, or somebody's week still has intake pay on it.
      const door = Number(nz(S().intakeFee, 10)) > 0 || (out.people || []).some(p => p.week && p.week.intakePay);
      box.innerHTML = '<div class="card"><b>Facility, season so far</b><div class="tiles">' + tile(t.deer, 'Deer processed') + tile(t.donated, 'Donated deer') +
        tile(fmt(t.packagedLb), 'lb packaged') + tile(fmt(t.groundVenisonLb), 'lb ground venison') + '</div><div class="status">' + fmt(t.porkFatLb) + ' lb pork fat used · ' + fmt(t.carcassLb) + ' lb carcass weight in</div></div>' +
        '<div class="card scroll"><table><thead><tr><th>Processor</th><th>Deer</th><th>Skinned</th><th>At the door</th><th>Turned away</th><th>Donated</th><th>lb packaged</th><th>lb ground venison</th><th>Yield</th><th>Week: deer</th><th>Week: skinned</th>' + (door ? '<th data-teamdoor>Week: door</th>' : '') + '<th>Week: hours</th><th>Week: management h</th><th>Week: processing h</th><th>Week: close-out</th><th>Week: pay</th><th>Week: $/hr</th><th>Top-up</th><th>OT</th><th>Unchecked h</th><th>Other h with taps</th></tr></thead><tbody>' +
        out.people.map(p => '<tr><td><b>' + esc(p.name) + '</b><br><span class="status">' + esc(p.number) + '</span></td><td>' + p.season.deer + '</td><td>' + (p.season.skinned || 0) + '</td><td>' + (p.season.checkedIn || 0) + '</td><td>' + (p.season.turnedAway || 0) + '</td><td>' + p.season.donated + '</td><td>' + fmt(p.season.packagedLb) +
          '</td><td>' + fmt(p.season.groundVenisonLb) + '</td><td>' + (p.season.avgYield ? p.season.avgYield + '%' : '—') + '</td><td>' + p.week.deer + '</td><td>' + (p.week.skinned || 0) + (door ? '</td><td>' + (p.week.intakes || 0) : '') + '</td><td>' + fmt(p.week.hours) +
          // v179: a manager's week, split: management (Other time) and processing (skinning included)
          '</td><td data-teammgmt>' + (/manager/i.test(p.role || '') ? hrsTxt(p.week.mgmtHours != null ? p.week.mgmtHours : p.week.otherHours) : '') +
          '</td><td data-teamproc>' + (/manager/i.test(p.role || '') ? hrsTxt(p.week.floorHours != null ? p.week.floorHours : (Number(p.week.procHours) || 0) + (Number(p.week.skinHours) || 0)) : '') +
          '</td><td data-teamclose>' + (p.week.closePay ? usd(p.week.closePay) : '') +   // v175: the close-out, as its own column
          '</td><td>' + usd(p.week.total === undefined ? p.week.pay : p.week.total) +
          '</td><td>' + (p.week.hours ? '$' + fmt(p.week.perHour) : '—') + '</td><td' + (p.week.topUp ? ' class="warn"' : '') + '>' + (p.week.topUp ? '$' + fmt(p.week.topUp) : '') +
          '</td><td' + (p.week.overtime ? ' class="warn"' : '') + '>' +
          (p.week.overtime ? fmt(p.week.overtime) + (p.week.overtimePay ? '<br><span class="status">$' + fmt(p.week.overtimePay) + '</span>' : '') : '') + '</td>' +
          '<td' + (p.week.uncheckedHours ? ' class="warn"' : '') + '>' + (p.week.uncheckedHours ? one(p.week.uncheckedHours) : '') + '</td>' +
          '<td' + (p.week.otherTapHours ? ' class="warn"' : '') + '>' + (p.week.otherTapHours ? one(p.week.otherTapHours) : '') + '</td></tr>').join('') +
        '</tbody></table></div><p class="status">Week: pay is processing, skinning' + (door ? ', the door' : '') + ' and other clocked time. Top-up: what\'s owed to bring it up to minimum wage for hours clocked this week. OT: hours over 40. The full split is on the Processor Totals tab.</p>';
    } catch (e) { box.innerHTML = '<div class="note bad">' + esc(e.offline ? 'Needs signal.' : e.message) + '</div>'; }
  }

  /* ---------- daily log ---------- */
  /* What is left after the sanitation records took the cleaning checks and the sensors took the
     temperatures (Joe, 1 Nov). Two of these are here because nothing else captures them: the
     sanitizer CONCENTRATION, which the SSOP requires in writing but its forms only record as a
     temperature, and complaints. Bank deposit is managers only — the cash chain is
     taken at release → into the safe → safe to bank, and Facility Status reconciles all three. */
  const ISSUE_LOG = 'Equipment or facility issue';
  const LOGS = [
    ['Sanitizer test', 'Test-strip reading (ppm). The SSOP requires the concentration, not just the temperature'],
    ['Thermometer check', 'Ice-point reading in °F (should be 32). Check the sensors against it too'],
    ['Complaint', 'Lot number, if known. Details in the note'],
    ['Cash deposit', 'Dollars in the envelope dropped in the safe. Note: number of payments and both sets of initials'],
    ['Bank deposit', 'Managers only. Dollars taken from the safe to the bank. Note: deposit slip number'],
    // v158: not a line in the Daily Log. Choosing it opens the equipment issue screen.
    [ISSUE_LOG, '']];
  const myLogs = () => LOGS.filter(l => l[0] !== 'Bank deposit' || isMgr());
  /* Which keyboard the reading gets (v101). A test-strip reading, an ice-point temperature and a
     dollar amount are numbers, and were being typed on the letter keyboard; a complaint's lot
     number and the name of the pumping company are not. Follows the kind of entry chosen. */
  const LOG_NUMERIC = ['Sanitizer test', 'Thermometer check', 'Cash deposit', 'Bank deposit'];
  document.addEventListener('change', e => { if (e.target && e.target.id === 'lt') logKeyboard(); });
  function logKeyboard() {
    const t = document.getElementById('lt'), v = document.getElementById('lv');
    if (t && v) v.setAttribute('inputmode', LOG_NUMERIC.indexOf(t.value) >= 0 ? 'decimal' : 'text');
  }
  function showDaily() {
    setTimeout(logKeyboard, 0);
    frame('daily', 'Log book',
      '<div class="card"><label for="lt">What are you logging?</label><select id="lt">' + myLogs().map(l => '<option value="' + esc(l[0]) + '">' + esc(l[0]) + '</option>').join('') + '</select>' +
      '<div id="unitbox" hidden><label for="lu">Which one?</label><select id="lu"></select></div>' +
      '<label for="lv">Reading or result <span class="hint" id="lh"></span></label><input id="lv" type="text" autocorrect="off" spellcheck="false">' +
      '<label for="ln">Note</label><textarea id="ln"></textarea><div id="err" class="err"></div><button class="submit" id="save">Save to the log</button></div>' +
      '<p class="status">Cleaning and the pre-op check have their own signed records: Home › <b>Pre-op sanitation</b> and <b>Operational sanitation</b>. Cooler, freezer and MHU temperatures are monitored continuously by the sensors.</p>');
    const sel = document.getElementById('lt'), hint = () => {
      document.getElementById('lh').textContent = (myLogs().find(l => l[0] === sel.value) || [])[1] || '';
      const units = ({ 'Cooler temp (°F)': S().coolers, 'Freezer temp (°F)': S().freezers, 'Facility temp (°F)': S().trailers }[sel.value]) || [];
      document.getElementById('unitbox').hidden = !units.length;
      document.getElementById('lu').innerHTML = units.map(u => '<option>' + esc(u) + '</option>').join('');
    };
    sel.onchange = () => { if (sel.value === ISSUE_LOG) return showIssues(true); hint(); }; hint();
    { const open = (st.home.issues || []).length, lk = document.createElement('button');
      lk.className = 'plain'; lk.id = 'toissues'; lk.textContent = 'Equipment and facility issues' + (open ? ' (' + open + ' open)' : '');
      lk.onclick = () => showIssues(); $app.querySelector('.card').appendChild(lk); }
    elOr('save').onclick = () => {
      const type = sel.value, value = document.getElementById('lv').value.trim(), note = document.getElementById('ln').value.trim();
      if (/deposit/.test(type) && !(Number(value) > 0)) { document.getElementById('err').textContent = 'Enter the amount in dollars.'; return; }
      if (type === 'Bank deposit' && !isMgr()) { document.getElementById('err').textContent = 'Only a manager takes cash from the safe to the bank.'; return; }
      if (/temp|Thermometer/.test(type) && !isFinite(Number(value))) { document.getElementById('err').textContent = 'Enter the reading as a number.'; return; }
      if (!value && !note) { document.getElementById('err').textContent = 'Enter the reading or a note.'; return; }
      const hot = (type === 'Cooler temp (°F)' && Number(value) > 41) || (type === 'Freezer temp (°F)' && Number(value) > 10) || (type === 'Facility temp (°F)' && Number(value) > (S().trailerLimit || 42));
      queue('log', { type, value, note, unit: document.getElementById('unitbox').hidden ? '' : document.getElementById('lu').value }, type);
      showHome(type === 'Cash deposit' ? 'Cash deposit of $' + Number(value).toFixed(2) + ' logged. Make sure the envelope is through the slot.' : hot ? 'Saved. That reading is over the limit: Joe has been alerted. Check the door and the unit now.' : 'Saved to the log.');
    };
  }

  /* ---------- facility status ---------- */
  async function showStatus() {
    frame('status', 'Facility status', '<div id="fs">' + (st.lastStatus ? statusHtml(st.lastStatus, true) : '<p class="status">Loading…</p>') + '</div>');
    try {
      const out = await call({ action: 'status' });
      st.lastStatus = out.status; save();
      if (current === 'status') { document.getElementById('fs').innerHTML = statusHtml(out.status); wireStatus(); }
    } catch (e) {
      const box = document.getElementById('fs');
      if (box) box.insertAdjacentHTML('afterbegin', '<div class="note bad">' + esc(e.offline ? 'No signal. Showing the last status you loaded.' : e.message) + '</div>');
    }
    wireStatus();
  }
  function wireStatus() {
    const b = document.getElementById('fs-refresh'); if (b) b.onclick = () => showStatus();
    document.querySelectorAll('#fs [data-go2]').forEach(x => x.onclick = () => GO[x.dataset.go2]());
  }
  function statusHtml(x, stale) {
    const c = x.cooler, ago = h => h == null ? '' : h < 1 ? Math.round(h * 60) + ' min ago' : Math.floor(h) + ' h ago';
    const fill = c.inCooler >= c.capacity ? 'red' : c.pctFull >= c.alertPct ? 'amber' : '';
    // Two kinds of row: one a sensor is reporting, and one somebody wrote down. A sensor row says
    // how long ago it last spoke, because a stale sensor reading looks exactly like a good one.
    const sago = m => (m === null || m === undefined) ? '' : m < 2 ? 'just now' : m < 90 ? m + ' min ago' : ago(m / 60);
    const temp = (t, limit) => {
      const bad = t.over || t.silent || t.offline;
      if (t.sensor) return '<div class="trow' + (t.over ? ' bad' : bad ? ' warnrow' : '') + '"><div><b>' + esc(t.unit) + '</b><div class="status">' +
        esc(sago(t.minsAgo === undefined ? null : t.minsAgo)) + ' · ' + esc(t.reads === 'Probe' ? 'probe' : 'sensor body') +
        (t.humidity !== null && t.humidity !== undefined ? ' · ' + t.humidity + '% RH' : '') +
        (t.over ? ' · OVER ' + limit + '°F' : '') +
        (t.offline ? ' · SENSOR OFFLINE' : t.silent ? ' · SENSOR QUIET' : '') +
        (t.lowBattery ? ' · battery ' + t.battery + '%' : '') + '</div></div>' +
        '<div class="tval">' + (t.value !== '' && t.value !== null ? esc(t.value) + '°' : '—') + '</div></div>';
      return '<div class="trow' + (t.over ? ' bad' : t.overdue ? ' warnrow' : '') + '"><div><b>' + esc(t.unit) + '</b><div class="status">' +
        (t.at ? esc(when(t.at)) + ' · ' + ago(t.hoursAgo) + (t.by ? ' · ' + esc(t.by) : '') : 'No reading logged') +
        (t.over ? ' · OVER ' + limit + '°F' : t.overdue && t.at ? ' · reading overdue' : '') + '</div></div><div class="tval">' + (t.value !== '' ? esc(t.value) + '°' : '—') + '</div></div>';
    };
    const up = (label, u) => '<div class="status">' + label + ': ' + (u ? esc(when(u.at)) + (u.by ? ' · ' + esc(u.by) : '') + (u.value && !/^done$/i.test(u.value) ? ' · ' + esc(u.value) : '') : 'not logged yet') + '</div>';
    const p = x.people;
    return '<p class="status">As of ' + esc(when(x.at)) + (stale ? ' (last loaded)' : '') + ' · <button class="plain" id="fs-refresh" style="padding:0">Refresh</button></p>' +
      (x.openHelp ? '<div class="note bad"><b>' + x.openHelp + ' open help request' + (x.openHelp > 1 ? 's' : '') + '.</b> See Home.</div>' : '') +
      (x.ssop ? '<div class="card' + (!x.ssop.preop.done || (x.ssop.preop.held || []).length ? ' red' : '') + '"><b>Sanitation records, today</b>' +
        (x.ssop.preop.done
          ? '<div class="status">Pre-op signed ' + esc(x.ssop.preop.time || '') + ' by ' + esc(x.ssop.preop.initials || '') +
            ((x.ssop.preop.unacceptable || []).length ? ' · ' + x.ssop.preop.unacceptable.length + ' line(s) unacceptable' : ' · all lines acceptable') + '</div>' +
            ((x.ssop.preop.held || []).length ? '<div class="note bad"><b>Not released: ' + esc(x.ssop.preop.held.join(', ')) + '.</b> Nothing should be using it.</div>' : '')
          : '<div class="note bad"><b>No pre-op sanitation record today.</b> It is the gate: fill it in before any deer is touched.</div>') +
        '<div class="status">Operational sanitation walks logged: ' + x.ssop.opForms + ' · corrective action records: ' + x.ssop.corrective + '</div>' +
        '<button class="plain" data-go2="records">Read today\'s records</button>' +
        (isViewer() ? '' : ' <button class="plain" data-go2="preop">Fill in the pre-op record</button>') + '</div>' : '') +
      (x.skinning ? '<div class="card' + (x.skinning.room <= 0 ? ' amber' : '') + '"><b>Skinning</b>' +
        '<div class="tiles">' + tile(x.skinning.skinnedToday, 'Skinned today') + tile(x.skinning.hanging + ' of ' + x.skinning.cap, 'Skinned, hanging') +
        tile(x.skinning.bookedNow, 'Skinners booked now') + tile(x.skinning.room, 'Room in MHU #1') + '</div>' +
        (x.skinning.room <= 0 ? '<div class="note warn">MHU #1 is at its skinned-deer capacity. No more skin-ahead bookings until some are processed.</div>' : '') + '</div>' : '') +
      '<div class="card' + (fill ? ' ' + fill : '') + '"><b>Cooler: ' + c.inCooler + ' of ' + c.capacity + ' (' + c.pctFull + '% full)</b>' +
      '<div class="tiles">' + tile(c.donatedHanging, 'Donated hanging') + tile(c.privateHanging, 'Private hanging') +
      (c.coldStorage !== undefined ? tile(c.coldStorage, 'Cold storage') : '') +
      tile(c.processing, 'Being processed') + tile(x.ready.deer, 'Packaged, waiting') + '</div>' +
      (c.coldOverdue ? '<div class="note warn">' + c.coldOverdue + ' cold-storage deer past ' + c.coldDays + ' days. Call the hunters \u2014 the Society allows longer while there is room.</div>' : '') +
      (c.pastMaxHold ? '<div class="note bad">' + c.pastMaxHold + ' over the ' + c.maxHold + '-hour maximum hold. Tell Joe now.</div>' : '') +
      (c.pastStartBy - c.pastMaxHold > 0 ? '<div class="note warn">' + (c.pastStartBy - c.pastMaxHold) + ' past ' + c.startBy + ' hours: process next.</div>' : '') +
      (x.ready.deer ? '<div class="status">' + fmt(x.ready.lb) + ' lb packaged and waiting for pickup or delivery (' + x.ready.donated + ' donated deer).</div>' : '') + '</div>' +
      '<div class="card' + (x.oldest && x.oldest.hours >= c.maxHold ? ' red' : x.oldest && x.oldest.hours >= c.startBy ? ' amber' : '') + '"><b>Longest hanging</b>' +
      (x.oldest ? '<div class="deer"><div><span class="band">' + esc(x.oldest.band) + '</span> <span class="tag ' + (x.oldest.type === 'Donated' ? 'don">DONATED' : 'prv">PRIVATE') + '</span>' +
        '<div class="status">In ' + esc(when(x.oldest.intake)) + (x.oldest.deer ? ' · ' + esc(x.oldest.deer) : '') + '</div></div><div class="hrs">' + x.oldest.hours + ' h</div></div>' : '<div class="status">Nothing hanging.</div>') + '</div>' +
      (() => {
        const list = (x.temps.list || []), sn = x.temps.sensors || {};
        // A space with a Temp Stick on it always shows, because the sensor is always reporting.
        // A space without one shows only once somebody has written a reading down, so the freezers
        // stay out of the way until they exist (Joe, 1 Nov: three Pro units, no freezer sensors yet).
        const show = list.filter(t => t.sensor || t.at);
        return '<div class="card"><b>Temperatures</b> <span class="status">cold storage 33–37°F, never above 41 · MHUs never above 42 · freezer 0°F or colder, never above 10</span>' +
          (show.length ? show.map(t => temp(t, t.limit)).join('') : '') +
          (!sn.on ? '<div class="note warn" style="margin-top:8px"><b>The sensors are not connected.</b> Temperatures have to be logged by hand in the Log book until they are.</div>'
            : sn.unassigned ? '<div class="note warn" style="margin-top:8px"><b>' + sn.unassigned + ' sensor' + (sn.unassigned > 1 ? 's are' : ' is') + ' reporting but not placed.</b>' +
              (isMgr() ? ' <button class="plain" data-go2="sensors">Say where ' + (sn.unassigned > 1 ? 'they are' : 'it is') + '</button>' : ' A manager needs to say where in Sensors.') + '</div>'
            : !show.length ? '<div class="status" style="margin-top:8px">No readings yet.</div>' : '') +
          (sn.on && sn.reporting ? '<div class="status" style="margin-top:8px">' + sn.reporting + ' space' + (sn.reporting > 1 ? 's' : '') + ' monitored continuously · ' +
            '<button class="plain" data-go2="temprecord" style="padding:0">the temperature record</button></div>' : '') + '</div>';
      })() +
      '<div class="card"><b>People</b><div class="tiles">' + tile(p.clockedIn.length, 'Clocked in now') + tile(p.onShift ? p.onShift.booked.length + ' of ' + p.max : '—', p.onShift ? 'Booked right now' : 'Nobody booked now') + '</div>' +
      (p.clockedIn.length ? '<div class="status">Clocked in: ' + esc(p.clockedIn.map(w => w.name + ' (since ' + when(w.since).split(' ').slice(-2).join(' ') + ')').join(', ')) + '</div>' : '') +
      (p.alone ? '<div class="note warn"><b>' + esc(p.alone.name) + ' is on their own.</b>' +
        (p.alone.expected ? ' Expects to finish by ' + t12(p.alone.expected) + '.' : ' No finish time given.') + '</div>' : '') +
      (p.onShift && p.onShift.booked.length ? '<div class="status">Booked now: ' + esc(p.onShift.booked.join(', ')) + '</div>' : '') +
      (p.nextShift ? '<div class="status">Next in: ' + esc(p.nextShift.slot) + (p.nextShift.people > 1 ? ' and ' + (p.nextShift.people - 1) + ' more' : '') + ' at ' + t12(p.nextShift.starts) + '</div>' : '') + '</div>' +
      '<div class="card"><b>Today</b><div class="tiles">' + tile(x.today.in, 'Deer in') + tile(x.today.processed, 'Processed') + tile(fmt(x.today.lb), 'lb packaged') + tile(x.today.released, 'Released') + '</div>' +
      (x.today.turnedAway ? '<div class="status">' + x.today.turnedAway + ' turned away today.</div>' : '') + '</div>' +
      (x.cash ? cashHtml(x.cash) : '') +
      (x.storage && x.storage.hanging && seesCounter() ?
        '<div class="card"><b>Cold storage</b> <span class="status">cold-storage-only deer</span>' +
        '<div class="tiles">' + tile(x.storage.hanging, 'Hanging') + tile('$' + x.storage.owing, 'Owing') + '</div>' +
        (x.storage.overdue ? '<div class="note warn">' + x.storage.overdue + ' past collection' +
          (x.storage.forfeitReady ? ', ' + x.storage.forfeitReady + ' can be forfeited' : '') + '.</div>' : '') +
        '<div class="status"><button class="plain" data-go2="coldfees" style="padding:0">Fees and collection, on the Deer Board</button></div></div>' : '') +
      '<div class="card"><b>Cleaning and upkeep</b> <span class="status">last logged</span>' +
      up('Sanitizer test', x.upkeep.sanitizer) + up('Thermometer check', x.upkeep.thermometer) +
      // Nightly, and the one on this card that is a food safety step rather than housekeeping.
      up('Waste out of cold storage', x.upkeep.wasteOut) + '</div>';
  }

  function cashHtml(m) {
    const $ = n => '$' + Number(n || 0).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    const gap = m.notInSafe;
    return '<div class="card' + (gap > 0 ? ' amber' : gap < 0 ? ' red' : '') + '"><b>Cash and payments</b> <span class="status">private deer</span>' +
      '<div class="tiles">' + tile($(m.today.cash), 'Cash taken today') + tile($(m.today.deposited), 'Cash into safe today') +
      tile($(m.inSafe), 'In the safe now') + tile($(m.today.card), 'Card today') + '</div>' +
      (gap > 0 ? '<div class="note warn"><b>' + $(gap) + ' in cash taken but not logged into the safe.</b> Count it, envelope it, drop it, and log a cash deposit.</div>'
        : gap < 0 ? '<div class="note bad"><b>Deposits are ' + $(-gap) + ' more than the cash recorded at pickup.</b> Check the releases and envelopes, and tell Joe.</div>'
        : '<div class="status">All cash taken is logged into the safe.</div>') +
      '<div class="status">Last bank run: ' + (m.lastBank ? esc(when(m.lastBank.at)) + ', ' + $(m.lastBank.amount) + (m.lastBank.by ? ' · ' + esc(m.lastBank.by) : '') : 'none yet') + '</div>' +
      '<div class="status">Season: cash ' + $(m.season.cash) + ' · card ' + $(m.season.card) + (m.season.check ? ' · check ' + $(m.season.check) : '') + ' · banked ' + $(m.season.banked) + '</div>' +
      (isViewer() ? '' : '<button class="plain" data-go2="daily">Log a cash deposit</button>') + '</div>';
  }

  /* The Donation report was a screen here until v155 (Joe, 28 November: "Donations and Martin's
     sheet are handled outside the app now"): the rows to copy to MassWildlife, the comparison
     against Martin's sheet, the packaging to fill in, a download of everything, and the W-9
     chase. v155 kept the W-9 chase as a screen of its own; v157 took that out as well (Joe:
     "Remove it too"). The Donations tab, and the `martin`, `donations`, `reconcile`,
     `martinsent`, `martinpackaged`, `rebuildtabs`, `taxform` and `taxsent` actions, are all
     still in the backend, and check-in still emails the W-9 when its box is ticked. */

  /* Hunter payments was a screen here: what TFMV owed each donating hunter, and whether the
     check had gone out. Retired 7 November. Home Ground does not make those payments and has
     no sight of when TFMV makes them, so the status column was always a guess. The one part
     worth keeping — chasing the W-9 TFMV needs before it can pay anybody — moved onto the
     Donation report, which is the screen that already faces Martin and TFMV. */

  /* Running low. Anyone raises one; managers mark it ordered or received. Deliberately asks for
     almost nothing — the item, how bad it is, and optionally a word — because the price, the
     supplier and who pays belong on the purchases list, which is a job done sitting down. */
  function showSupplies(note) {
    frame('supplies', 'Running low', '<div id="sup"><p class="status">Loading…</p></div>');
    const box = document.getElementById('sup');
    const URG = ['Running low', 'We are out'];
    const draw = out => {
      const quick = out.quick || [], list = out.supplies || [];
      const open = list.filter(x => x.status === 'Open'), done = list.filter(x => x.status !== 'Open');
      box.innerHTML = (note ? '<div class="note ok">' + esc(note) + '</div>' : '') +
        '<div class="card"><b>What are we low on?</b>' +
        '<div class="chips" style="display:flex;flex-wrap:wrap;gap:6px;margin:10px 0">' +
        quick.map(q => '<button type="button" class="btn ghost" data-q="' + esc(q) + '" style="padding:8px 12px">' + esc(q) + '</button>').join('') +
        '</div>' +
        '<label for="sitem">Or type it</label><input id="sitem" type="text" maxlength="80" placeholder="Something else we need">' +
        '<label for="snote">Anything to add <span class="hint">optional</span></label><input id="snote" type="text" maxlength="200" placeholder="Down to two boxes">' +
        '<label for="surg">How bad</label><select id="surg">' + URG.map(u => '<option>' + esc(u) + '</option>').join('') + '</select>' +
        '<div class="err" id="serr"></div><button class="submit" id="sgo">Tell the managers</button></div>' +
        '<div class="card"><h3>Waiting</h3>' + (open.length ? open.map(rowHtml).join('') : '<p class="status">Nothing outstanding.</p>') + '</div>' +
        (done.length ? '<div class="card"><h3>Sorted recently</h3>' + done.map(rowHtml).join('') + '</div>' : '');
      box.querySelectorAll('[data-q]').forEach(b => b.onclick = () => { document.getElementById('sitem').value = b.dataset.q; document.getElementById('sitem').focus(); });
      elOr('sgo').onclick = async () => {
        const item = (document.getElementById('sitem').value || '').trim();
        if (!item) { document.getElementById('serr').textContent = 'Tap one above, or type what we need.'; return; }
        const btn = document.getElementById('sgo'); btn.disabled = true;
        try {
          const r = await call({ action: 'raisesupply', fields: { item: item, note: document.getElementById('snote').value.trim(), urgency: document.getElementById('surg').value },
            clientId: 'sup-' + Date.now() });
          showSupplies(r.already ? (r.upgraded ? item + ' was already flagged — now marked as out.' : item + ' is already on the list.') : item + ': the managers know.');
        } catch (e) { btn.disabled = false; document.getElementById('serr').textContent = e.offline ? 'Needs signal — try again when you have a bar.' : e.message; }
      };
      box.querySelectorAll('[data-sup]').forEach(sel => sel.onchange = async () => {
        sel.disabled = true;
        try { const r = await call({ action: 'setsupply', id: sel.dataset.sup, status: sel.value }); draw(Object.assign({ quick: quick }, r)); }
        catch (e) { sel.disabled = false; toast(e.offline ? 'Needs signal.' : e.message); }
      });
    };
    const rowHtml = x => '<div class="trow"><div><span><b>' + esc(x.item) + '</b>' +
      (x.urgency === 'We are out' ? ' <span class="pill" style="background:var(--red,#A12A1F);color:#fff">OUT</span>' : '') +
      '<br><span class="status">' + esc(x.by || 'Someone') + ', ' + esc(when(x.when)) +
      (x.note ? ' · ' + esc(x.note) : '') +
      (x.status !== 'Open' ? '<br>' + esc(x.status) + (x.actionedBy ? ' by ' + esc(x.actionedBy) : '') + (x.actioned ? ' · ' + esc(x.actioned) : '') : '') +
      '</span></span></div>' +
      (isMgr() ? '<div><select data-sup="' + esc(x.id) + '" aria-label="What happened to ' + esc(x.item) + '">' +
        ['Open', 'Ordered', 'Received', 'Not needed'].map(s => '<option' + (s === x.status ? ' selected' : '') + '>' + esc(s) + '</option>').join('') +
        '</select></div>' : '') + '</div>';
    call({ action: 'supplies' }).then(draw)
      .catch(e => { box.innerHTML = '<div class="note bad">' + esc(e.offline ? 'Needs signal. Try again when connected.' : e.message) + '</div>'; });
  }

  /* Speed test was a screen here until v155: it timed `ping`, the front desk and Home, to say
     whether a slow screen was the platform or the app. A diagnostic only; tests/perf.js and
     tests/perfui.js print the same figures. */

  /* Pause or resume private processing (v108, backend 86). One switch, read by the public Deer
     Dashboard, the drop-off form, the text replies and this app's own check-in. */
  function showPrivPause() {
    const s = S(), paused = s.privateOpen === false;
    frame('privpause', 'Private processing',
      '<div class="card">' +
      (paused
        ? '<div class="note bad" style="font-size:17px"><b>Paused</b>' + (s.privateNote ? ': ' + esc(s.privateNote) : '') + '</div>' +
          '<p class="status">Hunters see it on the Deer Dashboard and the drop-off form, and the first text reply tells them. ' +
          'Check-in asks for a manager override. Donated deer and cold storage are open as usual.</p>' +
          '<button class="btn" id="ppgo" style="width:100%">Resume private processing</button>'
        : '<div class="note ok" style="font-size:17px"><b>Open</b>: taking private deer.</div>' +
          '<p class="status">Pausing it changes the Deer Dashboard and the drop-off form within a minute, adds a line to the first text reply, ' +
          'and stops a private check-in unless a manager overrides. Donated deer and cold storage are not affected.</p>' +
          '<label for="ppnote">Note for hunters <span class="hint">optional, e.g. Back Dec 1</span></label><input id="ppnote" type="text" maxlength="60">' +
          '<button class="btn" id="ppgo" style="width:100%;margin-top:10px;background:var(--bad)">Pause private processing</button>') +
      '<div id="pperr" class="err"></div></div>');
    elOr('ppgo').onclick = async () => {
      const b = document.getElementById('ppgo'); b.disabled = true; b.textContent = paused ? 'Resuming…' : 'Pausing…';
      try {
        const out = await call({ action: 'privateopen', open: paused, note: paused ? '' : (document.getElementById('ppnote') || {}).value || '' });
        st.home.settings = Object.assign({}, st.home.settings || {}, { privateOpen: out.privateOpen, privateNote: out.privateNote || '' }); save();
        showHome(out.privateOpen ? 'Private processing resumed.' : 'Private processing paused. The public pages show it within a minute.');
      } catch (e) {
        document.getElementById('pperr').textContent = e.offline ? 'This needs signal. Try again in a moment.' : e.message;
        b.disabled = false; b.textContent = paused ? 'Resume private processing' : 'Pause private processing';
      }
    };
  }
  /* ---------- v154 (backend 137): deer owing a confirmation number, and numbers texted in ---------- */
  /* The count where staff will see it: a Home tile whenever a deer owes a number, or a number a
     hunter texted is waiting for a manager. Red when one is overdue or waiting. */
  /* v165 (backend 144): every lug from 1 to "Meat lugs", in use or empty. Fetched each time, so a
     changed count shows at once. A manager can free one, with a reason. */
  let lugFree = 0, lugFreeTo = 0, lugSaid = null;   // v181: what the last free said, kept through the redraw that follows it
  /* v181 (backend 158, Joe, 7 December 2026). A lug only ever holds a deer that is not finished, so
     freeing one says what happened to the meat. Moved: the lug it is in now, from the lugs that are
     free and the deer's own (a lug new to the deer has its tag written first). Empty: a note before
     any breakdown; after it a reason, and the owner is told; never for the deer's only lug. */
  const lugFreeOnly = x => !!x.broken && (x.all || [x.lug]).length <= 1;
  function lugFreeForm(x, out) {
    v173Css(); lugCss();
    const p2 = k => ('0' + k).slice(-2), own = (x.all || []).filter(k => k !== x.lug);
    const free = (out.lugs || []).filter(y => y.empty && !y.logDeer).map(y => y.lug).concat(own).sort((a, b) => a - b);
    return '<div class="card" data-lugform="' + x.lug + '" style="margin:8px 0 0;border:2px solid var(--line)">' +
      '<b style="font-size:19px">What happened to the meat in lug ' + p2(x.lug) + '?</b>' +
      '<div class="status">Band ' + esc(x.band) + ' is not finished, so its record follows the meat.</div>' +
      '<label class="bigtick"><input type="radio" name="lugmeat" value="moved"> <span>Moved to another lug</span></label>' +
      '<label class="bigtick"><input type="radio" name="lugmeat" value="empty"> <span>Lug was empty / nothing in it</span></label>' +
      '<div id="lugmoved" hidden><label>Which lug is the meat in now? <span class="hint">only lugs that are free' + (own.length ? ', and this deer’s own' : '') + '</span></label>' +
        (free.length ? '<div class="lugchips">' + free.map(k => '<button type="button" class="lugchip' + (lugFreeTo === k ? ' on' : '') + '" data-lugto="' + k + '"' + (own.indexOf(k) >= 0 ? ' data-lugown' : '') + '>' + p2(k) + '</button>').join('') + '</div>'
          : '<div class="note warn">No lug is free. Free the lug the meat went into first, or ask a manager.</div>') +
        '<div class="note warn" data-lugtagline style="font-size:17px" hidden></div>' +
        '<label class="choice" data-lugtagrow hidden><input id="lugtag" type="checkbox"> <span><b>Tag written</b></span></label></div>' +
      '<div id="lugempty" hidden>' + (lugFreeOnly(x)
        ? '<div class="note bad" data-lugonly>Its breakdown has started and lug ' + p2(x.lug) + ' is its only lug, so its meat is in a lug. Pick the lug it was moved to: a deer that is not finished is never left with no lug.</div>'
        : '<label for="lugwhy">' + (x.broken ? 'Why was it empty? <span class="hint">required: its breakdown has started, and ' + esc(out.tells || 'the owner is') + ' told</span>'
          : 'Note <span class="hint">optional: it is still hanging, nothing has been broken down</span>') + '</label><input id="lugwhy" type="text" maxlength="200" autocomplete="off">') + '</div>' +
      '<div class="err" id="lugerr"></div>' +
      '<div class="actions"><button class="btn" data-lugdo="' + x.lug + '">Free lug ' + p2(x.lug) + '</button> <button class="btn ghost" data-lugno>Cancel</button></div></div>';
  }
  function lugFreeWire(bx, out) {
    const f = bx.querySelector('[data-lugform]'); if (!f) return;
    const x = (out.lugs || []).find(y => y.lug === +f.dataset.lugform) || {};
    const show = () => { const m = (f.querySelector('input[name="lugmeat"]:checked') || {}).value || '';
      f.querySelectorAll('input[name="lugmeat"]').forEach(r => r.closest('label').classList.toggle('on', r.checked));
      elOr('lugmoved').hidden = m !== 'moved'; elOr('lugempty').hidden = m !== 'empty';
      if (m === 'empty' && !lugFreeOnly(x)) { const w = document.getElementById('lugwhy'); if (w) w.focus(); } };
    f.querySelectorAll('input[name="lugmeat"]').forEach(r => r.onchange = show);
    f.querySelectorAll('[data-lugto]').forEach(c => c.onclick = () => {
      lugFreeTo = +c.dataset.lugto;
      f.querySelectorAll('[data-lugto]').forEach(o => o.classList.toggle('on', o === c));
      const own = c.hasAttribute('data-lugown'), line = f.querySelector('[data-lugtagline]'), row = f.querySelector('[data-lugtagrow]'), tick = document.getElementById('lugtag');
      if (tick) tick.checked = false;
      if (line) { line.hidden = own; line.innerHTML = 'Write <b>' + esc(x.band) + ' / ' + esc(x.conf || 'no confirmation number') + '</b> on lug ' + ('0' + lugFreeTo).slice(-2) + '’s tag now'; }
      if (row) row.hidden = own;
      const er = document.getElementById('lugerr'); if (er) er.textContent = '';
    });
  }
  /* What the free sends, or null with the reason said. */
  function lugFreeAsk(x, out, f, say) {
    const p2 = k => ('0' + k).slice(-2), meat = f ? (f.querySelector('input[name="lugmeat"]:checked') || {}).value || '' : '';
    if (!meat) return say('Say what happened to the meat in lug ' + p2(x.lug) + ': it was moved to another lug, or the lug had nothing in it.');
    if (meat === 'moved') {
      if (!lugFreeTo) return say('Pick the lug the meat is in now.');
      const own = (x.all || []).indexOf(lugFreeTo) >= 0;
      if (!own && !(document.getElementById('lugtag') || {}).checked) return say('Write ' + x.band + ' / ' + (x.conf || 'no confirmation number') + ' on the tag of lug ' + p2(lugFreeTo) + ', then tick Tag written.');
      return Object.assign({ meat: 'moved', to: lugFreeTo }, own ? {} : { tagWritten: true });
    }
    if (lugFreeOnly(x)) return say('Lug ' + p2(x.lug) + ' is the only lug band ' + x.band + ' has, and its breakdown has started. Pick the lug the meat was moved to.');
    const why = String((document.getElementById('lugwhy') || {}).value || '').trim();
    if (x.broken && why.length < 3) return say('Say why lug ' + p2(x.lug) + ' had nothing in it. The reason is the record, and ' + (out.tells || 'the owner is') + ' told.');
    return { meat: 'empty', reason: why };
  }
  /* v181: a lug number, from the scanner's typed box. The deer whose record lists it, or the one the
     Lug Log still puts there; otherwise what the board says about it. */
  async function lugFind(k) {
    const p2 = ('0' + k).slice(-2);
    try {
      const out = await call({ action: 'lugs' }), x = (out.lugs || []).find(y => y.lug === k);
      if (!x) return { say: 'There is no lug ' + k + '. The lugs are numbered 1 to ' + out.total + '.' };
      if (!x.empty) return { band: x.band };
      if (x.logDeer) return { band: x.logDeer.band, log: true };
      return { say: 'Lug ' + p2 + ' is empty.' + (x.last ? ' It last held band ' + x.last.band + (x.last.hunter ? ' (' + x.last.hunter + ')' : '') + ', ' + String(x.last.action || '').toLowerCase() + ' ' + when(x.last.at) + '.' : '') };
    } catch (e) {
      const h = lugHolderD(k, '');
      return h ? { band: band(h.Band) } : { say: e.offline ? 'Looking up a lug needs signal.' : e.message };
    }
  }
  async function showLugs(said) {
    if (!said && lugSaid && Date.now() - lugSaid.at < 20000) said = lugSaid.text;   // v181: the refresh after a free redraws the board
    if (!document.getElementById('lugcss')) { const c = document.createElement('style'); c.id = 'lugcss';
      c.textContent = '.lugrow{display:flex;gap:10px;align-items:flex-start;padding:10px 0;border-top:1px solid var(--line)}.lugrow .lugno{flex:none;width:52px;font-size:22px;font-weight:800}' +
        '.lugrow.empty .lugno{color:#0007}.lugrow>div{flex:1}.lugrow.long .lugno{color:var(--bad)}';
      document.head.appendChild(c); }
    frame('lugs', 'Lugs', '<div id="lugbox"><div class="card"><span class="status">Loading…</span></div></div>');
    let out;
    try { out = await call({ action: 'lugs' }); }
    catch (e) { const bx = document.getElementById('lugbox'); if (bx) bx.innerHTML = '<div class="card"><div class="note warn">' + esc(e.offline ? 'The lug board needs signal.' : e.message) + '</div></div>'; return; }
    drawLugs(out, said);
  }
  function drawLugs(out, said) {
    const bx = document.getElementById('lugbox'); if (!bx) return;
    const ago = h => h >= 48 ? Math.floor(h / 24) + ' days ago' : h >= 1 ? Math.floor(h) + ' h ago' : Math.max(1, Math.round(h * 60)) + ' min ago';
    bx.innerHTML = (said ? '<div class="note ok" id="lugsaid">' + esc(said) + '</div>' : '') +
      '<div class="card"><b id="lugsum" style="font-size:19px">In use: ' + out.inUse + ' · Empty: ' + out.empty + ' · Total: ' + out.total + '</b>' +
      (out.limit > 0 ? '<div class="status">Red: in use longer than ' + esc(out.limit) + ' hours (the Settings row “Processing stuck after”).</div>' : '') +
      (isViewer() ? '' : '<button class="btn alt" id="lugstartmany" style="width:100%;margin:8px 0 0">Start several</button>') + '</div>' +   // v174
      // v173: the deer that are off the rail, each with its lugs.
      (l => '<div class="card" id="inlugs"><b>In lugs: ' + l.length + (l.length === 1 ? ' deer' : ' deer') + ' broken down</b>' +
        '<div class="status">Off the rail, so in no unit\u2019s count. Each stays here until it is finished.</div>' +
        l.map(d => '<button class="plain row-btn" data-lugopen="' + esc(band(d.Band)) + '" data-inlugrow style="text-decoration:none;border-top:1px solid var(--line)"><b>' + esc(d['Hunter name'] || 'No name') +
          '</b> · band ' + esc(band(d.Band)) + ' <span class="status">lugs ' + esc(lugTxt(lugsOfD(d))) + '</span></button>').join('') + '</div>')(
        deerList().filter(d => d.Status === 'Processing' && !placeOf(d) && lugsOfD(d).length)) +
      '<div class="card">' + (out.lugs || []).map(x => x.empty
        ? '<div class="lugrow empty" data-lugrow="' + x.lug + '" data-lugstate="empty"><span class="lugno">' + ('0' + x.lug).slice(-2) + '</span><div><b>Empty</b>' +
          (x.last ? '<div class="status">Last held band ' + esc(x.last.band) + (x.last.hunter ? ' (' + esc(x.last.hunter) + ')' : '') + ' · ' + esc(String(x.last.action || '').toLowerCase()) + ' ' + esc(when(x.last.at)) + '</div>' : '') +
          // v181 (backend 158): the Lug Log still puts a deer that is not finished in this lug.
          (x.logDeer ? '<div class="note warn" data-luglogrow="' + x.lug + '" style="margin-top:6px"><b>The Lug Log still puts band ' + esc(x.logDeer.band) + (x.logDeer.hunter ? ' (' + esc(x.logDeer.hunter) + ')' : '') +
            ' in this lug</b>' + (x.logDeer.noLug ? ', and its record has no lug.' : ', though its record lists other lugs.') +
            ' <button class="plain" data-lugopen="' + esc(x.logDeer.band) + '" style="padding:0;text-decoration:underline">Open it</button></div>' : '') + '</div></div>'
        : '<div class="lugrow' + (x.long ? ' long' : '') + '" data-lugrow="' + x.lug + '" data-lugstate="used"' + (x.long ? ' data-luglong' : '') + '><span class="lugno">' + ('0' + x.lug).slice(-2) + '</span><div>' +
          '<button class="plain" data-lugopen="' + esc(x.band) + '" style="padding:0;text-align:left"><b>' + esc(x.hunter || 'No name') + '</b> · band ' + esc(x.band) + '</button>' +
          '<div class="status">' + esc(x.stage) + (x.processor ? ' · ' + esc(x.processor) : '') + ' · filled ' + esc(ago(Number(x.hours) || 0)) +
            (x.long ? ' <span class="tag red">IN USE ' + Math.floor(x.hours) + ' H</span>' : '') + '</div>' +
          (out.canFree ? (lugFree === x.lug ? lugFreeForm(x, out)   // v181 (backend 158): what happened to the meat
            : '<button class="btn ghost" data-lugfree="' + x.lug + '" style="margin-top:6px">Free this lug</button>') : '') +
          '</div></div>').join('') + '</div>';
    { const many = document.getElementById('lugstartmany'); if (many) many.onclick = () => { if (sm && sm.results) sm = null; showStartMany(); }; }   // v174
    bx.querySelectorAll('[data-lugopen]').forEach(b => b.onclick = () => showDeer(b.dataset.lugopen));
    bx.querySelectorAll('[data-lugfree]').forEach(b => b.onclick = () => { lugFree = +b.dataset.lugfree; lugFreeTo = 0; drawLugs(out);
      const f = bx.querySelector('[data-lugform]'); if (f) try { f.scrollIntoView({ block: 'center' }); } catch (e) { /* it is on screen */ } });
    bx.querySelectorAll('[data-lugno]').forEach(b => b.onclick = () => { lugFree = 0; lugFreeTo = 0; drawLugs(out); });
    lugFreeWire(bx, out);
    bx.querySelectorAll('[data-lugdo]').forEach(b => b.onclick = async () => {
      const k = +b.dataset.lugdo, x = (out.lugs || []).find(y => y.lug === k) || {}, f = bx.querySelector('[data-lugform]'), er = document.getElementById('lugerr');
      const say = m => { if (er) er.textContent = m; return null; };
      const ask = lugFreeAsk(x, out, f, say); if (!ask) return;
      try {
        const fresh = await call(Object.assign({ action: 'freelug', lug: k }, ask));
        lugFree = 0; lugFreeTo = 0;
        lugSaid = { at: Date.now(), text: ask.meat === 'moved' ? 'Lug ' + ('0' + k).slice(-2) + ' is free. Band ' + x.band + ' is in lug ' + ('0' + ask.to).slice(-2) + ' now.'
          : 'Lug ' + ('0' + k).slice(-2) + ' is free.' + (x.broken && fresh.tells ? ' ' + fresh.tells.replace(/ is$/, ' has been told.').replace(/ are$/, ' have been told.') : '') };
        drawLugs(fresh, lugSaid.text);
        refresh(true).catch(() => {});
      }
      catch (e) { say(e.offline ? 'Freeing a lug needs signal.' : e.message); }
    });
  }
  /* v163: quick check-ins still owing their details. Managers and intake, the people who finish them. */
  function quickTile() {
    if (isViewer() || !atDoor()) return '';
    const k = deerList().filter(quickOwed).length;
    if (!k) return '';
    return big('quickowed', 'Check-in details owed (' + k + ')', 'Quick check-ins · finish each one from here or from its card', 'alt');
  }
  function showQuickOwed() {
    const list = deerList().filter(quickOwed).sort((a, b) => String(a.Band).localeCompare(String(b.Band)));
    frame('quickowed', 'Check-in details owed',
      '<p class="status">Deer taken on the quick check-in. Nothing waits on these: they can be skinned and processed. Finish each one when the hunter is here or calls back.</p>' +
      (list.length ? list.map(d => '<div class="card" data-qo="' + esc(band(d.Band)) + '">' +
        '<b>Band ' + esc(band(d.Band)) + '</b> <span class="tag ' + (d.Type === 'Donated' ? 'don">DONATED' : 'prv">PRIVATE') + '</span>' +
        '<div>' + esc(d['Hunter name'] || 'No name on the deer') + (d['Hunter phone'] ? ' <span class="status">' + esc(d['Hunter phone']) + '</span>' : '') + '</div>' +
        '<div class="status">' + esc(d.Deer || 'Deer') + ' · ' + esc(d['MassWildlife confirmation'] || 'no confirmation #') + ' · checked in ' + esc(when(d.Intake)) + '</div>' +
        '<div class="status">Still to take: ' + esc(quickMissing(d).join(', ')) + '</div>' +
        '<div class="actions"><button class="btn" data-qfin="' + esc(band(d.Band)) + '">Finish check-in</button> ' +
        '<button class="btn ghost" data-qopen="' + esc(band(d.Band)) + '">Open the deer</button></div></div>').join('')
        : '<div class="card"><span class="status">Nothing owed. Every quick check-in has been finished.</span></div>'));
    $app.querySelectorAll('[data-qfin]').forEach(b => b.onclick = () => {
      const d = deerList().find(x => band(x.Band) === b.dataset.qfin); if (d) showIntake(null, d); });
    $app.querySelectorAll('[data-qopen]').forEach(b => b.onclick = () => showDeer(b.dataset.qopen));
  }

  /* ---------- v163 (backend 142): quick check-in, one hunter and several deer ----------
     Joe, 30 November: "shotgunners bringing in multiple deer". The name and phone once, then per
     deer the confirmation number, donated or private, and doe or buck. The rest is owed (above).
     Kept in `qd`, not read back from the screen, so a redraw cannot lose a half-typed batch. */
  let qd = null;
  const qdNew = () => ({ name: '', phone: '', lic: '', licAuto: '', email: '', address: '', from: null, txt: false, nomob: false, phAuto: '', found: null, notHim: '', deer: [{ cf: '', type: '', kind: '', skull: '' }] });
  /* v166: a hunter already on file, by the name typed, exactly and only one. The quick screen takes no
     customer ID, so the name is what there is to match on. */
  const qFind = name => {
    const k = String(name || '').trim().toLowerCase().replace(/\s+/g, ' ');
    if (k.length < 3) return null;
    // v169: any name he has used (Gabe or Gabriel), as the people list now carries them all.
    const hits = (st.hunters.list || []).filter(h => (h.names && h.names.length ? h.names : [h.name]).some(nm => String(nm || '').trim().toLowerCase().replace(/\s+/g, ' ') === k));
    return hits.length === 1 ? hits[0] : null;
  };
  const q10 = p => String(p || '').replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '').length === 10;
  const QKINDS = ['Doe', 'Button buck', 'Sub-legal adult male', 'Antlered buck'];
  function nextBands(k) {
    const t = new Date(), pre = ('0' + (t.getMonth() + 1)).slice(-2) + ('0' + t.getDate()).slice(-2) + t.getFullYear();
    const used = deerList().map(x => band(x.Band)).concat(st.outbox.map(x => band((x.fields || {}).band)))
      .filter(x => x.length === 10 && x.indexOf(pre) === 0).map(x => parseInt(x.slice(8), 10) || 0);
    const from = Math.max(0, ...used) + 1, out = [];
    for (let i = 0; i < k; i++) out.push(pre + ('0' + (from + i)).slice(-2));
    return out;
  }
  async function printBandsHere(list) {
    try { await loadQR(); } catch (e) { toast(e.message); return; }
    bandCss();
    const pages = [];
    list.forEach(d => { pages.push(intakeBandHtml(d)); if (antlerBandFor(d)) pages.push(antlerBandHtml(d)); });
    printPages(pages);
  }
  function qFoundHtml() {   // v166
    const f = qd && qd.found;
    return f ? '<div class="note ok" style="margin:8px 0 0">' + (f.phone ? 'Mobile' : 'Customer ID') + (f.phone && f.lic ? ' and customer ID' : '') + ' on file for <b>' + esc(f.name) + '</b>' + (f.lastSeen ? ' from his last deer (' + esc(f.lastSeen) + ')' : '') +
      ': <b>' + esc([f.phone, f.lic ? 'ID ' + f.lic : ''].filter(Boolean).join(', ')) + '</b>. Check ' + (f.lic ? 'the ID against his license' : 'it with him') + '. <button type="button" class="plain" id="qnothim" style="padding:0">Not him</button></div>' : '';
  }
  function qPickedHtml() {   // v169
    const h = qd && qd.from;
    return h ? conflictHtml(h) + '<div class="note ok" data-qpicked>Filled in from our records for <b>' + esc(h.name) + '</b>' + (qd.email || qd.address ? '; ' +
      [qd.email ? 'email' : '', qd.address ? 'mailing address' : ''].filter(Boolean).join(' and ') + ' on file go with each deer' : '') +
      '. Check the customer ID against the license. <button type="button" class="plain" id="qunpick" style="padding:0">Not him</button></div>' +
      (qd.noEmail ? '<div class="note warn" data-qnoemail style="margin-top:6px"><b>No email on file: ask for it.</b><input id="qemail" type="email" inputmode="email" autocapitalize="off" autocomplete="off" placeholder="Hunter email (optional)" value="' + esc(qd.email || '') + '" style="margin-top:6px"></div>' : '') : '';   // v176
  }
  function showQuick() {
    if (!qd) qd = qdNew();
    if (!atDoor()) { showIntake(); return; }   // the same "managers and intake" screen the full form shows
    if (!document.getElementById('qcss')) { const c = document.createElement('style'); c.id = 'qcss';
      c.textContent = '.qseg{display:flex;flex-wrap:wrap;gap:6px;margin:6px 0 2px}.qseg label{flex:1 1 auto;position:relative;border:1.5px solid var(--green);border-radius:10px;padding:10px 12px;text-align:center;font-weight:700;cursor:pointer;color:var(--green);background:#fff}' +
        '.qseg input{position:absolute;opacity:0;pointer-events:none}.qseg label.on{background:var(--green);color:#fff}.qdeer h3{margin:0 0 4px;font-size:18px}.qdeer .qx{float:right}';
      document.head.appendChild(c); }
    const s = S(), todayBand = bandColour(new Date()), bands = nextBands(qd.deer.length);
    const seg = (i, key, opts, labels) => '<div class="qseg" role="radiogroup">' + opts.map((o, j) =>
      '<label class="' + (qd.deer[i][key] === o ? 'on' : '') + '"><input type="radio" name="q' + key + i + '" value="' + esc(o) + '" data-qf="' + key + '"' + (qd.deer[i][key] === o ? ' checked' : '') + '>' + esc(labels ? labels[j] : o) + '</label>').join('') + '</div>';
    /* v164: the antler band rule is antlerBandFor(): an antlered buck, not cold storage, with a skull
       answer. So only those are asked, and only those print a second band. */
    const asksSkull = x => x.kind === 'Antlered buck' && x.type !== 'Cold storage';
    const antlers = qd.deer.filter(x => asksSkull(x) && x.skull).length;
    const paused = s.privateOpen === false;
    const coldWords = s.coldCharging
      ? 'Cold storage: $' + esc(nz(s.coldFee, 50)) + ' covers ' + esc(s.coldDays || 7) + ' days, then $' + esc(nz(s.coldWeekFee, 50)) + ' a week, due when they collect. Free if they donate a deer this season.'
      : 'Cold storage: free at the moment. They still collect it within ' + esc(s.coldDays || 7) + ' days.';
    frame('quick', 'Quick check-in',
      coolerBanner() +
      (todayBand ? '<div class="note ok" style="font-size:17px">' + swatch(todayBand) + ' today. Make sure the <b>' + esc(todayBand) + '</b> roll is in the band printer.</div>' : '') +
      '<p class="status">For a hunter bringing in several deer. Take the name, mobile and each deer’s confirmation number now; the rest of each check-in is owed and can be finished later from the deer’s card. Nothing waits on it.</p>' +
      '<div class="card" id="qhunter"><div class="grid2">' +
        '<div><label for="qname">Hunter name</label><input id="qname" type="text" autocomplete="off" autocapitalize="words" autocorrect="off" spellcheck="false" value="' + esc(qd.name) + '"></div>' +
        // v166: "mobile", because it is texted; needed only when a deer has no confirmation number.
        '<div><label for="qphone">Hunter mobile <span class="hint">needed when a deer has no confirmation number</span></label>' +
          '<input id="qphone" type="tel" inputmode="numeric" autocomplete="off" placeholder="(508) 555-1234" value="' + esc(qd.phone) + '"' + (qd.nomob ? ' disabled' : '') + '></div></div>' +
        // v169: the customer ID (optional), and the lookup by name, mobile or ID.
        '<div class="grid2" style="margin-top:8px"><div><label for="qlic">Customer ID <span class="hint">optional · on the license</span></label>' +
          '<input id="qlic" type="text" inputmode="numeric" autocomplete="off" enterkeyhint="next" value="' + esc(qd.lic) + '"></div></div>' +
        '<div id="qfound">' + qFoundHtml() + '</div><div id="qsugg"></div><div id="qpicked">' + qPickedHtml() + '</div>' +
        // v164: so pickup and collection texts can go, in the full form's words (wording 2).
        '<label class="choice" style="margin-top:8px"><input id="qtxt" type="checkbox"' + (qd.txt ? ' checked' : '') + (qd.nomob ? ' disabled' : '') + '> <span><b>“Text me about my deer: pickup, or anything needed to finish check-in, like my confirmation number.”</b> ' +
        'Read it to him and tick it only on a yes.</span></label>' +
        // v166: so a hunter with no mobile is never stuck.
        '<label class="choice"><input id="qnomob" type="checkbox"' + (qd.nomob ? ' checked' : '') + '> <span><b>No mobile phone</b><br><span class="hint">Check in anyway. A deer with no confirmation number then shows on the Owes a confirmation number list as can\u2019t text.</span></span></label>' +
        '<div class="err" id="qherr"></div></div>' +
      qd.deer.map((x, i) => '<div class="card qdeer" data-qi="' + i + '">' +
        (qd.deer.length > 1 ? '<button class="plain qx" data-qdel="' + i + '" aria-label="Remove deer ' + (i + 1) + '">Remove</button>' : '') +
        '<h3>Deer ' + (i + 1) + ' <span class="status" style="font-size:15px">· band <b class="qband">' + esc(bands[i]) + '</b></span></h3>' +
        '<label for="qcf' + i + '">Confirmation number <span class="hint">or the number on the state’s metal tag. Blank if he has none yet: the deer owes it</span></label>' +
        '<input id="qcf' + i + '" data-qf="cf" type="text" autocapitalize="characters" autocorrect="off" autocomplete="off" spellcheck="false" value="' + esc(x.cf) + '">' +
        // v164: cold storage, and private only while it is open; the note from Settings in its place when paused.
        (paused ? seg(i, 'type', ['Donated', 'Cold storage']) + '<div class="status" data-qpaused>Private processing is paused' + (s.privateNote ? ': ' + esc(s.privateNote) : '') + '.</div>'
          : seg(i, 'type', ['Donated', 'Cold storage', 'Private'])) +
        (x.type === 'Cold storage' ? '<div class="status" data-qcold>' + coldWords + '</div>' : '') +
        seg(i, 'kind', QKINDS, ['Doe', 'Button buck', 'Sub-legal male', 'Antlered buck']) +
        (asksSkull(x) ? '<div class="qskull"><label>Does he want the skull and antlers back?</label>' +
          seg(i, 'skull', ['Yes', 'No'], ['Yes, keep the head', 'No, discard it']) +
          '<p class="status" data-skulltext style="margin:4px 0 0">We text you when it’s ready. It must be picked up within 1 week of that text or it’s forfeited.</p></div>' : '') +
        qSkfHtml(x, i) +   // v176
        '</div>').join('') +
      '<button class="btn ghost" id="qadd" style="width:100%">Add another deer</button>' +
      '<div class="err" id="qerr"></div>' +
      '<button class="submit" id="qsave">Check in ' + qd.deer.length + ' deer and print ' + (qd.deer.length + antlers) + ' band' + (qd.deer.length + antlers === 1 ? '' : 's') + '</button>' +
      '<button class="btn ghost" id="qfull" style="width:100%">Use the full check-in instead</button>');
    const box = $app;
    qSkfWire(box);   // v176
    /* v166: the roster fills the mobile in for a hunter already on file. Only into an empty box, or
       over what it filled itself; "Not him" takes it back out and stops it for that name. */
    const qFill = () => {
      const h = qd.notHim === String(qd.name || '').trim().toLowerCase() ? null : qFind(qd.name);
      const pin = document.getElementById('qphone');
      if (h && h.phone && !qd.nomob && (!qd.phone || qd.phone === qd.phAuto)) { qd.phone = qd.phAuto = phoneShow(h.phone); qd.found = { name: h.name, lastSeen: h.lastSeen || '', phone: qd.phone }; }   // v177: in the one format
      else if (h && !qd.found && h.id && !(h.otherIds || []).length && (!qd.lic || qd.lic === qd.licAuto)) qd.found ={ name: h.name, lastSeen: h.lastSeen || '', phone: '' };   // v172: the ID alone
      else if (!h && qd.phAuto && qd.phone === qd.phAuto) { qd.phone = qd.phAuto = ''; qd.found = null; }
      else if (!h) qd.found = null;
      if (pin && pin.value !== qd.phone) pin.value = qd.phone;
      /* v172: the customer ID with it, when he has one ID on file and the box is empty (or was ours). */
      const one = h && h.id && !(h.otherIds || []).length ? h.id : '';
      if (one && (!qd.lic || qd.lic === qd.licAuto)) { qd.lic = qd.licAuto = one; if (qd.found) qd.found.lic = one; }
      else if (!one && qd.licAuto && qd.lic === qd.licAuto) { qd.lic = qd.licAuto = ''; }
      const lin = document.getElementById('qlic'); if (lin && lin.value !== qd.lic) lin.value = qd.lic;
      const fb = document.getElementById('qfound'); if (fb) { fb.innerHTML = qFoundHtml(); wireNotHim(); }
    };
    const wireNotHim = () => { const nh = document.getElementById('qnothim'); if (nh) nh.onclick = () => {
      qd.notHim = String(qd.name || '').trim().toLowerCase(); if (qd.phone === qd.phAuto) qd.phone = ''; qd.phAuto = '';
      if (qd.lic === qd.licAuto) qd.lic = ''; qd.licAuto = '';   // v172
      qd.found = null; qFill(); }; };
    wireNotHim();
    qsOr(box, '#qname').oninput = e => { qd.name = e.target.value; qFill(); qSugg(); };
    qsOr(box, '#qphone').oninput = e => { qd.phone = e.target.value; e.target.classList.remove('bad'); if (qd.phone !== qd.phAuto) { qd.found = null; const fb = document.getElementById('qfound'); if (fb) fb.innerHTML = ''; } qSugg(); };
    qsOr(box, '#qlic').oninput = e => { qd.lic = e.target.value; if (qd.lic !== qd.licAuto) qd.licAuto = ''; qSugg(); };
    /* v169: suggestions as they type; a tap fills the ID, the mobile, and the email and address sent with each deer. */
    const qSugg = () => {
      const sb = document.getElementById('qsugg'); if (!sb) return;
      if (qd.from) { sb.innerHTML = ''; return; }
      const hits = hunterSearch({ name: qd.name, phone: qd.phAuto && qd.phone === qd.phAuto ? '' : qd.phone, lic: qd.lic });
      sb.innerHTML = hits.length ? '<p class="status" style="margin:8px 0 4px">Been here before? Tap to fill in:</p>' + hits.map(hunterRowHtml).join('') : '';
      sb.querySelectorAll('[data-h]').forEach(b => b.onclick = () => {
        const h = hits[+b.dataset.h];
        if (!String(qd.name || '').trim()) qd.name = h.name;
        if (!(h.otherIds || []).length && h.id) qd.lic = h.id;
        // Chosen, not filled by the name match: so the name match (qFill) does not take it back out.
        if (!qd.nomob && h.phone && (!qd.phone || qd.phone === qd.phAuto)) { qd.phone = phoneShow(h.phone); qd.phAuto = ''; }
        qd.email = h.email || ''; qd.address = h.address || ''; qd.from = h; qd.found = null; qd.noEmail = !String(h.email || '').trim();   // v176
        showQuick();
      });
    };
    const qun = document.getElementById('qunpick');
    if (qun) qun.onclick = () => { if (qd.from && qd.lic === qd.from.id) qd.lic = ''; if (qd.from && phoneDigits(qd.phone) === phoneDigits(qd.from.phone)) qd.phone = ''; qd.email = qd.address = ''; qd.noEmail = false; qd.from = null; showQuick(); };
    qSugg();
    // v169: Return in a confirmation number box closes the keyboard; nothing moves the cursor.
    box.querySelectorAll('.qdeer [data-qf="cf"]').forEach(el => { el.setAttribute('enterkeyhint', 'done'); el.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); el.blur(); } }); });
    qsOr(box, '#qtxt').onchange = e => { qd.txt = e.target.checked; };
    qsOr(box, '#qnomob').onchange = e => { qd.nomob = e.target.checked; if (qd.nomob) { qd.txt = false; qd.phone = qd.phAuto = ''; qd.found = null; } showQuick(); };
    loadHunters().then(() => { if (current === 'quick' && qd) qFill(); }).catch(() => {});
    box.querySelectorAll('.qdeer [data-qf="cf"]').forEach(el => el.oninput = () => { qd.deer[+el.closest('.qdeer').dataset.qi].cf = el.value; });
    box.querySelectorAll('.qdeer input[type=radio]').forEach(el => el.onchange = () => {
      const x = qd.deer[+el.closest('.qdeer').dataset.qi];
      x[el.dataset.qf] = el.value;
      if (!asksSkull(x)) x.skull = '';   // v164: a cold-storage deer is never asked
      showQuick();
    });
    box.querySelectorAll('[data-qdel]').forEach(b => b.onclick = () => { qd.deer.splice(+b.dataset.qdel, 1); showQuick(); });
    qsOr(box, '#qadd').onclick = () => {
      qd.deer.push({ cf: '', type: '', kind: '', skull: '' }); showQuick();
      const last = document.getElementById('qcf' + (qd.deer.length - 1)); if (last) last.focus();
    };
    qsOr(box, '#qfull').onclick = () => showIntake();
    const err = m => { document.getElementById('qerr').textContent = m; return false; };
    // v166: what is missing about the hunter is said beside the hunter's fields too, not only down at the button.
    /* v169 (Joe: "No field should move the cursor on its own"): the mobile box is outlined and the
       reason said beside it, but the cursor stays where it is. Until v169 this focused the mobile
       box, which on a phone looked like the cursor jumping there from the confirmation number. */
    const herr = m => { const h = document.getElementById('qherr'); if (h) { h.textContent = m; h.scrollIntoView({ block: 'center' }); }
      const p = document.getElementById('qphone'); if (p && !p.disabled) p.classList.add('bad'); return err(m); };
    const txtOk = () => !qd.txt ? null : String(qd.phone || '').replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '').length === 10;
    /* v173: what is missing, every item, in the order the checks below would say it. The marks are
       put back after this screen redraws itself (a tap on Donated redraws it), without moving it. */
    const quickMissing = () => {
      const M = [], phone = String(qd.phone || '').trim();
      if (!String(qd.name || '').trim()) M.push({ el: document.getElementById('qname'), label: 'Hunter name', note: 'Enter the hunter’s name.' });
      qd.deer.forEach((x, i) => {
        const card = document.querySelector('.qdeer[data-qi="' + i + '"]'), w = 'Deer ' + (i + 1) + ': ';
        const seg = k => { const r = card && card.querySelector('input[data-qf="' + k + '"]'); return r ? r.closest('.qseg') : null; };
        if (!x.type || (x.type === 'Private' && paused)) M.push({ els: [seg('type')], label: 'Deer ' + (i + 1) + ' type', note: w + (paused ? 'donated or cold storage?' : 'donated, cold storage or private?') });
        if (!x.kind) M.push({ els: [seg('kind')], label: 'Deer ' + (i + 1) + ' doe or buck', note: w + 'doe or buck?' });
        if (asksSkull(x) && !x.skull) M.push({ els: [seg('skull')], label: 'Deer ' + (i + 1) + ' skull', note: w + 'ask him whether he wants the skull and antlers back. Once the head goes out with the waste it is gone.' });
      });
      const owes = qd.deer.map((x, i) => (!String(x.cf || '').trim() && x.type !== 'Cold storage') ? i + 1 : 0).filter(Boolean);
      const pm = !qd.nomob && phone && !q10(phone) ? PHONE_BAD + '.'
        : txtOk() === false ? 'He said yes to texts: enter his mobile number, or untick the box.'
        : owes.length && !qd.nomob && !q10(phone) ? 'Deer ' + owes.join(' and ') + (owes.length > 1 ? ' have' : ' has') + ' no confirmation number, so we text him for it: enter his mobile number, or tick "No mobile phone".' : '';
      if (pm) M.push({ el: document.getElementById('qphone'), label: 'Hunter phone', note: pm, phone: true });
      return M.filter(it => it.el || (it.els && it.els[0]));
    };
    if (qd.missOn) { const M0 = quickMissing(); if (M0.length) missShow(M0, false); else qd.missOn = false; }
    qsOr(box, '#qsave').onclick = async e => {
      const btn = e.currentTarget;
      const name = String(qd.name || '').trim(), phone = String(qd.phone || '').trim();
      { const he = document.getElementById('qherr'); if (he) he.textContent = ''; }
      { const M = quickMissing();   // v173
        if (M.length) { const said = M[0].note, ph = M.filter(it => it.phone)[0];
          qd.missOn = true; missShow(M, true);
          if (ph) { const h = document.getElementById('qherr'); if (h) h.textContent = ph.note; }
          return err(M.length === 1 ? said : M.length + ' things are missing. They are marked, and named at the top.'); }
        qd.missOn = false; missClear(); }
      if (!name) return err('Enter the hunter’s name.');
      const seen = {};
      for (let i = 0; i < qd.deer.length; i++) {
        const x = qd.deer[i], w = 'Deer ' + (i + 1) + ': ', cf = String(x.cf || '').trim().toUpperCase();
        if (cf && seen[cf] != null) return err(w + 'that number is also on deer ' + (seen[cf] + 1) + '. Each deer has its own number.');
        if (cf) seen[cf] = i;
        const clash = cf ? deerList().find(d => String(d['MassWildlife confirmation'] || '').trim().toUpperCase() === cf) : null;
        if (clash) return err(w + cf + ' is already on band ' + band(clash.Band) + ' (' + (clash['Hunter name'] || 'no name recorded') + '). A number belongs to one deer. If this one really is a second use, check it in with the full form.');
        if (!x.type || (x.type === 'Private' && paused)) return err(w + (paused ? 'donated or cold storage?' : 'donated, cold storage or private?'));
        if (!x.kind) return err(w + 'doe or buck?');
        if (asksSkull(x) && !x.skull) return err(w + 'ask him whether he wants the skull and antlers back. Once the head goes out with the waste it is gone.');
      }
      /* v166: the mobile is needed only to chase a missing confirmation number (cold storage is never
         chased), and "No mobile phone" lets that through. One that is typed must be a real one. */
      const owes = qd.deer.map((x, i) => (!String(x.cf || '').trim() && x.type !== 'Cold storage') ? i + 1 : 0).filter(Boolean);
      if (!qd.nomob && phone && !q10(phone)) return herr(PHONE_BAD + '.');
      if (txtOk() === false) return herr('He said yes to texts: enter his mobile number, or untick the box.');
      if (owes.length && !qd.nomob && !q10(phone)) return herr('Deer ' + owes.join(' and ') + (owes.length > 1 ? ' have' : ' has') + ' no confirmation number, so we text him for it: enter his mobile number, or tick "No mobile phone".');
      btn.disabled = true;   // one tap: the bands are numbered and queued below, and a second tap would number them again
      /* v170: no cooler gate. v164 asked the server's coldgate here and refused cold storage when the
         cooler was too full; the cooler warns now, never blocks (the banner at the top). */
      /* v169: the drop-offs these deer close. As many as there are deer or fewer: one each, oldest
         first. More than that: asked, once (askDrop), and the button tapped again. */
      let qDrops = [], qDropNone = false;
      { const c = dropMatches({ hunterName: name, hunterPhone: qd.nomob ? '' : phone });
        if (qd.dropPick) { qDrops = qd.dropPick.ids.slice(); qDropNone = !qDrops.length; }
        else if (c.length && c.length <= qd.deer.length) qDrops = c.map(x => x.id);
        else if (c.length) { btn.disabled = false; askDrop(c, qd.deer.length, ids => { qd.dropPick = { ids: ids }; document.getElementById('qsave').click(); }); return; } }
      const bands = nextBands(qd.deer.length), rows = [];
      qd.deer.forEach((x, i) => {
        const b = bands[i], cf = String(x.cf || '').trim();
        const owesCf = !cf && x.type !== 'Cold storage';
        const f = { band: b, quick: true, hunterName: name, hunterPhone: qd.nomob ? '' : phone, confirmation: cf, type: x.type, deer: x.kind,
          // v169: the customer ID, and the email and address a tap on the lookup filled in.
          customerId: digitsOf(qd.lic) || undefined, hunterEmail: qd.email || undefined, address: qd.address || undefined,
          dropId: qDrops[i] || undefined, dropNone: qDropNone || undefined,
          skull: asksSkull(x) ? x.skull === 'Yes' : undefined,
          skinFirst: x.skf === true ? true : undefined, skinFirstReason: x.skf === true ? String(x.skfwhy || '').trim() : undefined,   // v176
          textConsent: qd.txt || undefined, textConsentV: qd.txt ? 2 : undefined,
          notes: ((owesCf ? '[no MassWildlife confirmation number at check-in]' : '') + (qd.nomob ? ' [no mobile phone]' : '')).trim() };
        const inRow = { Band: b, Intake: stamp(), Type: x.type, Deer: x.kind, 'MassWildlife confirmation': cf.toUpperCase(), 'Hunter name': name,
          'Skull kept': f.skull === true ? 'Yes' : f.skull === false ? 'No' : '', 'Skin first': f.skinFirst ? 'Yes' : '', 'Skin first reason': f.skinFirstReason || '' };
        queue('intake', f, 'Quick check-in ' + b, { print: inRow });
        rows.push(inRow);
      });
      if (stationOn() || !queueOn()) printBandsHere(rows); else rows.forEach(r => printBand(r, true));
      dropGone(qDrops);   // v169: their cards come down now, on this phone; the server closes them as each lands
      st.hunters.at = 0;
      qd = null;
      showBoard();
      toast(rows.length + (rows.length === 1 ? ' deer' : ' deer') + ' checked in for ' + name + ': band' + (rows.length === 1 ? ' ' + rows[0].Band : 's ' + rows[0].Band + ' to ' + rows[rows.length - 1].Band) +
        '. Their details are owed: finish each from its card.' +
        (owes.length ? ' ' + (owes.length === 1 ? 'One owes its' : owes.length + ' owe their') + ' confirmation number' + (owes.length === 1 ? '' : 's') + ': ' + CONF_TELL : ''), true);
    };
  }
  function confTile() {
    const c = (st.home || {}).conf;
    if (!c || isViewer() || !(c.owed || c.approve)) return '';
    return '<button class="big ' + (c.overdue || c.approve ? 'red' : 'alt') + '" data-go="confowed" id="conftile">Owes a confirmation number ' +
      '<span id="confn" style="display:inline-block;min-width:26px;padding:1px 7px;border-radius:13px;background:#fff;color:#B3261E;font-weight:800;text-align:center;vertical-align:middle">' + c.owed + '</span>' +
      '<small>' + (c.approve ? c.approve + ' texted in, waiting for a manager to approve · ' : '') + (c.overdue ? c.overdue + ' overdue · ' : '') +
      'Cannot be skinned or processed until the number is in</small></button>';
  }
  document.addEventListener('click', e => {
    const b = e.target && e.target.closest && e.target.closest('[data-cfgo]'); if (!b) return;
    e.preventDefault(); confNote = null; showConfOwed(b.dataset.cfgo || '');
  });
  /* What was just done stays up for 20 seconds, through the background refresh that redraws
     this screen (it is on GO), as Home's own note does. And that refresh leaves the screen alone
     while somebody is part way through a number. */
  let confNote = null, confAt = '';
  const confSay = t => { confNote = { text: t, at: Date.now() }; return t; };
  async function showConfOwed(focus, said) {
    const up = document.getElementById('cfo');
    if (up && focus === undefined && said === undefined && (
      Array.from(up.querySelectorAll('.cfdnum, .cfqnum')).some(i => i.value !== (i.defaultValue || '')) ||
      Array.from(up.querySelectorAll('select.cfqband')).some(x => x.selectedIndex > 0 && !x.options[x.selectedIndex].defaultSelected))) return;
    if (focus !== undefined) confAt = focus || '';
    focus = confAt;
    if (said === undefined && confNote && Date.now() - confNote.at < 20000) said = confNote.text;
    frame('confowed', 'Owes a confirmation number',
      '<p class="status">No deer is skinned or processed without its MassWildlife confirmation number. A hunter who agreed to it at the counter is texted a reminder and then a deadline notice. We do not phone hunters.</p>' +
      '<div id="cfo"><div class="card"><span class="status">Loading…</span></div></div>');
    const box = document.getElementById('cfo');
    const ago = h => h < 48 ? h + ' h ago' : Math.floor(h / 24) + ' days ago';
    const pill = (text, cls, attr) => '<span class="pill' + (cls ? ' ' + cls : '') + '"' + (attr ? ' ' + attr : '') + ' style="margin:0 6px 4px 0;display:inline-block">' + esc(text) + '</span>';
    const sent = (v, word, attr) => !v ? '' : /^failed/i.test(v) ? pill(word + ' text failed', 'wait', attr + '="failed"') : pill(word + ' text sent ' + when(v.replace(/^failed\s*/i, '')), '', attr + '="sent"');
    const draw = (out, note) => {
      if (!document.getElementById('cfo')) return;
      const pend = out.pending || [], h2 = 'style="font-size:19px;margin:16px 0 6px"';
      box.innerHTML = (note ? '<div class="note ok" id="cfsaid">' + esc(note) + '</div>' : '') +
        (out.canApprove ? '<h2 ' + h2 + ' id="cfqh">Numbers to approve' + (pend.length ? ' <span class="tag red" id="cfqn">' + pend.length + '</span>' : '') + '</h2>' +
          (pend.length ? pend.map(q => '<div class="card" data-cfq="' + esc(q.id) + '">' +
            '<b>' + esc(q.hunter || q.phone) + '</b>' + (q.hunter ? ' <span class="status">' + esc(q.phone) + '</span>' : '') + ' <span class="status">· texted ' + esc(when(q.received)) + '</span>' +
            '<div class="note" style="margin:6px 0">“' + esc(q.text) + '”</div>' +
            (q.note ? '<div class="status" data-cfwhy>' + esc(q.note.charAt(0).toUpperCase() + q.note.slice(1)) + '.</div>' : '') +
            '<label>Confirmation number <span class="hint">read from his text; correct it if it is wrong</span></label>' +
            '<input type="text" class="cfqnum" autocapitalize="characters" autocorrect="off" autocomplete="off" spellcheck="false" value="' + esc(q.number) + '">' +
            (q.others.length ? '<div class="status">Also in the text: ' + esc(q.others.join(', ')) + '</div>' : '') +
            '<label>For which deer</label><select class="cfqband">' + (q.band ? '' : '<option value="">Choose the deer…</option>') +
              q.choices.map(c => '<option value="' + esc(c.band) + '"' + (c.band === q.band ? ' selected' : '') + '>Band ' + esc(c.band) + ' · ' + esc(c.type) + (c.deer ? ' · ' + esc(c.deer) : '') + '</option>').join('') + '</select>' +
            '<div class="err"></div>' +
            '<div class="actions"><button class="btn" data-cfok="' + esc(q.id) + '">Approve</button> <button class="btn ghost" data-cfno="' + esc(q.id) + '">Reject</button></div>' +
            '<div class="status">Approve writes the number to the deer’s record and texts the hunter “Thanks, we’ve got it.” Nothing is on the record until then.</div></div>').join('')
            : '<div class="card"><span class="status">No number is waiting.</span></div>') : '') +
        '<h2 ' + h2 + ' id="cfdh">Deer owing a number' + (out.deer.length ? ' <span class="tag red" id="cfdn">' + out.deer.length + '</span>' : '') + '</h2>' +
        (out.deer.length ? out.deer.map(d => '<div class="card" data-cfd="' + esc(d.band) + '" style="cursor:pointer' + (d.band === focus ? ';outline:3px solid #B3261E' : '') + '">' +
          '<button type="button" class="plain" data-cfopen="' + esc(d.band) + '" style="float:right;padding:0 0 6px 10px">Open deer ›</button>' +   // v173: the whole card opens it too
          '<b>Band ' + esc(d.band) + '</b> <span class="tag ' + (d.type === 'Donated' ? 'don">DONATED' : 'prv">PRIVATE') + '</span>' +
          (d.overdue ? ' <span class="tag red" data-overdue>OVERDUE</span>' : '') +
          '<div>' + esc(d.hunter || 'No name on the deer') + (d.phone ? ' <span class="status">' + esc(d.phone) + '</span>' : '') + '</div>' +
          '<div class="status">' + esc(d.kind || 'Deer') + ' · checked in ' + esc(when(d.intake)) + ' · <span data-hours>' + ago(d.hours) + '</span>' + (d.status === 'Processing' ? ' · on the table' : '') + '</div>' +
          '<div style="margin-top:6px">' +
            (d.canText ? (sent(d.nudge, 'Reminder', 'data-nudge') || (d.overdue || d.deadline ? '' : pill('Reminder text at ' + d.nudgeAt + ' h', 'wait', 'data-nudge="due"'))) +
                (sent(d.deadline, 'Deadline', 'data-deadline') || (d.overdue ? '' : pill('Deadline text at ' + d.deadlineAt + ' h', 'wait', 'data-deadline="due"')))
              : sent(d.nudge, 'Reminder', 'data-nudge') + sent(d.deadline, 'Deadline', 'data-deadline') + pill('Can’t text: ' + d.cantWhy, 'wait', 'data-cant')) +
          '</div>' +
          (out.canEnter
            ? '<label>MassWildlife confirmation number</label><input type="text" class="cfdnum" autocapitalize="characters" autocorrect="off" autocomplete="off" spellcheck="false">' +
              '<div class="err"></div><div class="actions"><button class="btn" data-cfsave="' + esc(d.band) + '">Save the number</button></div>'
            : '<div class="status" style="margin-top:6px">A manager or whoever is on intake enters the number.</div>') +
          '</div>').join('')
          : '<div class="card"><span class="status">No deer in the building owes a confirmation number.</span></div>');
      const f = focus && box.querySelector('[data-cfd="' + focus.replace(/"/g, '') + '"]');
      if (f && f.scrollIntoView) { try { f.scrollIntoView({ block: 'center' }); } catch (x) {} }
    };
    box.onclick = async e => {
      const b = e.target && e.target.closest ? e.target.closest('[data-cfsave],[data-cfok],[data-cfno]') : null;
      /* v173: a tap on a row opens the deer's card. Not on its box, its buttons or its labels, which
         do what they always did. Opened here, in the app: the address is never changed. */
      if (!b && e.target && e.target.closest) {
        const row = e.target.closest('[data-cfd]');
        if (row && (e.target.closest('[data-cfopen]') || !e.target.closest('input,button,select,textarea,label,a'))) showDeer(row.dataset.cfd);
        return;
      }
      if (!b || b.dataset.pressing) return;
      const card = b.closest('.card'), err = m => { const x = card.querySelector('.err'); if (x) x.textContent = m; };
      const clean = v => String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
      err('');
      try {
        if (b.dataset.cfsave) {
          const num = clean(card.querySelector('.cfdnum').value);
          if (!/^[A-Z0-9]{4,10}$/.test(num)) return err('Type the confirmation number: 4 to 10 letters and digits.');
          await call({ action: 'editdeer', band: b.dataset.cfsave, changes: { confirmation: num }, reason: 'Confirmation number added later', clientId: 'conf-' + b.dataset.cfsave + '-' + Date.now() });
          draw(await call({ action: 'confowed' }), confSay('Band ' + b.dataset.cfsave + ' has its confirmation number, ' + num + '. It can be skinned and processed.'));
        } else if (b.dataset.cfok) {
          const num = clean(card.querySelector('.cfqnum').value), bandNo = card.querySelector('.cfqband').value;
          if (!bandNo) return err('Choose which deer this number is for.');
          if (!/^[A-Z0-9]{4,10}$/.test(num)) return err('A confirmation number is 4 to 10 letters and digits.');
          const out = await call({ action: 'confapprove', id: b.dataset.cfok, band: bandNo, confirmation: num });
          draw(out, confSay('Approved: band ' + out.approved + ' has its confirmation number, ' + out.number + '. ' +
            (out.thanked ? 'The hunter was texted “Thanks, we’ve got it.”' : 'The thank-you text could not go.')));
        } else {
          if (!confirm('Reject this number?\n\nNothing is written to the deer. It still owes its confirmation number, and the hunter is not told: message him if he needs to send it again.')) return;
          lastTap = { el: b, at: Date.now() };
          draw(await call({ action: 'confreject', id: b.dataset.cfno }), confSay('Rejected. Nothing was written to the deer; it still owes its number.'));
        }
        refresh(true);
      } catch (x) { err(x.offline ? 'This needs signal.' : x.message); }
    };
    try { draw(await call({ action: 'confowed' }), said); }
    catch (e) { box.innerHTML = '<div class="card"><span class="status">' + esc(e.offline ? 'This list needs signal.' : e.message) + '</span></div>'; }
  }
  /* ---------- v173: a refused check-in jumps to what is missing ----------
     items: { el } for a box, or { els: [...] } for a radio group or a tick box (outlined as a
     group), each with `label` (its name in the banner) and `note` (the line under it). Every one
     is marked. With `jump`, the screen goes to the first and focuses it: that happens on the tap
     of the button and at no other time, so nothing moves under somebody typing (v169). */
  function missClear() {
    document.querySelectorAll('[data-miss]').forEach(x => x.remove());
    document.querySelectorAll('.missgroup').forEach(x => x.classList.remove('missgroup'));
    document.querySelectorAll('[data-missbad]').forEach(x => { x.classList.remove('bad'); x.removeAttribute('data-missbad'); });
    const b = document.getElementById('missban'); if (b) b.remove();
  }
  function missShow(items, jump) {
    v173Css(); missClear();
    const first = it => it.el || it.els[0];
    items = (items || []).filter(it => it.el || (it.els && it.els.length && it.els[0]));
    if (!items.length) return false;
    items.sort((a, b) => first(a) === first(b) ? 0 : (first(a).compareDocumentPosition(first(b)) & 4) ? -1 : 1);
    const go = it => { const box = first(it), tgt = it.els ? (box.matches('input,select,textarea,button') ? box : box.querySelector('input,select,textarea,button') || box) : box;
      try { box.scrollIntoView({ block: 'center' }); } catch (e) {}
      try { tgt.focus({ preventScroll: true }); } catch (e) {} };
    const ban = document.createElement('div'); ban.id = 'missban'; ban.className = 'note bad'; ban.setAttribute('role', 'alert');
    const drawBan = () => { const left = items.filter(it => !it.done);
      if (!left.length) { ban.remove(); return; }
      ban.innerHTML = '<b>' + left.length + (left.length === 1 ? ' thing missing:' : ' things missing:') + '</b> ' +
        left.map(it => '<button type="button" class="plain" data-missgo="' + items.indexOf(it) + '">' + esc(it.label) + '</button>').join(', ');
      ban.querySelectorAll('[data-missgo]').forEach(b => b.onclick = () => go(items[+b.dataset.missgo])); };
    items.forEach(it => {
      const els = it.els || [it.el], last = els[els.length - 1];
      els.forEach(e => { if (it.els) e.classList.add('missgroup'); else { e.classList.add('bad'); e.setAttribute('data-missbad', '1'); } });
      const note = document.createElement('div'); note.className = 'missnote'; note.setAttribute('data-miss', '1'); note.textContent = it.note;
      last.insertAdjacentElement('afterend', note);
      const fixed = () => { if (it.done) return; it.done = true; note.remove();
        els.forEach(e => { e.classList.remove('missgroup'); if (!it.els) { e.classList.remove('bad'); e.removeAttribute('data-missbad'); } }); drawBan(); };
      els.forEach(e => { e.addEventListener('input', fixed); e.addEventListener('change', fixed); });
    });
    drawBan();
    // Under the Back and Home row, which stays at the top of the screen, so the names stay in reach.
    const msg = document.getElementById('msg'), nav = document.querySelector('.navrow');
    if (msg) msg.insertAdjacentElement('afterend', ban); else $app.insertBefore(ban, $app.firstChild);
    try { ban.style.top = (nav && /sticky|fixed/.test(getComputedStyle(nav).position) ? nav.offsetHeight + (parseInt(getComputedStyle(nav).top, 10) || 0) : 0) + 'px'; } catch (e) {}
    if (jump) go(items[0]);
    return true;
  }

  /* ---------- v173: several deer released at once (Front desk) ----------
     deskSel is the set of bands ticked, or null when nobody is selecting. */
  let deskSel = null;
  const deskSame = (a, b) => {
    const ca = digitsOf(a.cid), cb = digitsOf(b.cid);
    if (ca && cb) return ca === cb;
    const pa = digitsOf(a.phone).replace(/^1(?=\d{10}$)/, ''), pb = digitsOf(b.phone).replace(/^1(?=\d{10}$)/, '');
    if (pa.length === 10 && pb.length === 10) return pa === pb;
    const na = split2(a.hunter), nb = split2(b.hunter);
    return !!nkL(na[1]) && nkL(na[1]) === nkL(nb[1]) && !!nkF(na[0]) && nkF(na[0].split(/\s+/)[0]) === nkF(nb[0].split(/\s+/)[0]);
  };
  /* What would stop a single release stops this deer too. */
  const deskBlocks = x => {
    const out = [], priv = x.kind === 'private';
    if (priv && x.status && x.status !== 'Ready') out.push({ k: 'notready', text: 'not finished: it is ' + String(x.status).toLowerCase() });
    if (!x.waived && x.owing > 0) out.push({ k: 'unpaid', text: money(x.owing) + (priv ? ' private processing unpaid' : ' cold storage owed') });
    if (x.noConf) out.push({ k: 'conf', text: 'no MassWildlife confirmation number' });
    return out;
  };
  function openMultiRelease(d) {
    const sel = d.collect.filter(x => deskSel && deskSel.has(x.band));
    if (!sel.length) return;
    const mgr = !!d.manager;
    const staff = (st.home.staff || []).filter(p => p && p.number);
    if (!staff.some(p => p.number === st.staff.number)) staff.unshift({ number: st.staff.number, name: st.staff.name });
    const w = openSheet('<h2 id="mrh">Release ' + sel.length + ' deer</h2>' +
      sel.map(x => { const bl = deskBlocks(x), priv = x.kind === 'private';
        return '<div class="tlyrow" data-mr="' + esc(x.band) + '"><div><b>' + esc(x.band) + '</b> · ' + esc(x.deer || 'deer') + ' · ' + (priv ? 'private processing' : 'cold storage') +
          '<div class="status">' + esc(x.hunter || 'no name') + ' · <span data-mrowed>' + (x.waived ? 'nothing to pay' : x.owing > 0 ? money(x.owing) + ' owed' : 'nothing owed') + '</span></div>' +
          bl.map(b => '<div class="missnote" data-mrblock="' + b.k + '">Not released: ' + esc(b.text) + '.</div>' +
            (b.k !== 'notready' && mgr
              ? '<label class="choice"><input type="checkbox" data-mrover="' + b.k + '"> <span>' + (b.k === 'unpaid' ? 'Let it go <b>unpaid</b>' : 'Release it <b>without the number</b>') + ' <span class="hint">manager</span></span></label>' +
                '<input type="text" data-mrwhy="' + b.k + '" maxlength="200" placeholder="' + (b.k === 'unpaid' ? 'Why it is going out unpaid' : 'Why it is going out without a number') + '" hidden>'
              : '')).join('') +
          (priv ? '<label>Pounds going out <span class="hint">leave as is unless it was reweighed</span></label><input type="number" inputmode="decimal" data-mrlb value="' + esc(x.lb || '') + '">' : '') +
          (x.skull ? '<label class="choice"><input type="checkbox" data-mrskull> <span>The skull went with him</span></label>' : '') +   // v176
          '</div></div>'; }).join('') +
      '<label for="mrto">Released to</label><input id="mrto" type="text" autocomplete="off" autocapitalize="words" autocorrect="off" spellcheck="false" value="' + esc(sel[0].hunter || '') + '">' +
      '<label for="mrby">Released by</label><select id="mrby">' + staff.map(p => '<option value="' + esc(p.number) + '"' + (p.number === st.staff.number ? ' selected' : '') + '>' + esc(p.name || p.number) + '</option>').join('') + '</select>' +
      (sel.some(x => deskBlocks(x).length) && !mgr ? '<p class="status">A deer marked not released stays here. A manager can let it go with a reason.</p>' : '') +
      '<div class="err" id="mrerr"></div>' +
      '<div class="actions" style="margin-top:10px"><button class="btn" id="mrgo"></button> <button class="btn ghost" id="mrno">Cancel</button></div>');
    w.dataset.sheet = 'multirelease';
    const card = b => w.querySelector('[data-mr="' + b + '"]');
    const goes = x => deskBlocks(x).every(b => { const o = card(x.band).querySelector('[data-mrover="' + b.k + '"]'); return !!(o && o.checked); });
    const label = () => { const k = sel.filter(goes).length, go = w.querySelector('#mrgo');
      go.textContent = k === sel.length ? 'Release ' + k + ' deer' : 'Release ' + k + ' of ' + sel.length; go.disabled = !k; };
    w.querySelectorAll('[data-mrover]').forEach(o => o.onchange = () => { const why = o.closest('[data-mr]').querySelector('[data-mrwhy="' + o.dataset.mrover + '"]'); if (why) { why.hidden = !o.checked; if (o.checked) why.focus(); } label(); });
    label();
    const err = m => { w.querySelector('#mrerr').textContent = m; };
    qsOr(w, '#mrno').onclick = () => closeSheet();
    qsOr(w, '#mrgo').onclick = () => {
      const to = w.querySelector('#mrto').value.trim(), by = w.querySelector('#mrby').value;
      if (!to) return err('Say who is collecting them. The record has to name a person.');
      const jobs = [], left = [];
      for (const x of sel) {
        const c = card(x.band), f = { band: x.band, to: to, releasedBy: by };
        if (!goes(x)) { left.push({ band: x.band, why: deskBlocks(x).filter(b => { const o = c.querySelector('[data-mrover="' + b.k + '"]'); return !(o && o.checked); }).map(b => b.text).join('; ') }); continue; }
        for (const b of deskBlocks(x)) {
          const why = c.querySelector('[data-mrwhy="' + b.k + '"]').value.trim();
          if (!why) return err('Say why ' + x.band + ' is going out ' + (b.k === 'unpaid' ? 'unpaid.' : 'without a confirmation number.'));
          if (b.k === 'unpaid') { f.unpaid = true; f.unpaidReason = why; } else f.confReason = why;
        }
        const lb = c.querySelector('[data-mrlb]'); if (lb && lb.value) f.pounds = lb.value;
        { const sw = c.querySelector('[data-mrskull]'); if (sw && sw.checked) f.skullWent = true; }   // v176
        jobs.push(f);
      }
      if (!jobs.length) return err('None of these can be released yet.');
      jobs.forEach(f => { f.batch = jobs.length; });
      const state = {}, ids = jobs.map(f => queue('checkout', f, 'Release ' + f.band));
      const inner = w.querySelector('.hgsheetin');
      inner.innerHTML = '<h2>Releasing ' + jobs.length + ' deer…</h2><p class="status">Each one is saved on its own.</p>';
      let shown = false;
      const done = () => {
        if (shown || jobs.some((f, i) => !state[ids[i]])) return; shown = true;
        const ok = jobs.filter((f, i) => state[ids[i]].ok), held = jobs.filter((f, i) => state[ids[i]].held), no = jobs.filter((f, i) => state[ids[i]].error);
        inner.innerHTML = '<h2 id="mrdoneh">Released ' + ok.length + ' deer' + (held.length ? ', ' + held.length + ' waiting for signal' : '') + '</h2>' +
          jobs.map((f, i) => { const r = state[ids[i]];
            return '<div class="tlyrow" data-mrres="' + esc(f.band) + '" data-mrstate="' + (r.ok ? 'released' : r.held ? 'held' : 'refused') + '"><span class="tlymark">' + (r.ok ? '✓' : r.held ? '…' : '⚠') + '</span><div><b>' + esc(f.band) + '</b> ' +
              (r.ok ? 'released to ' + esc(to) : r.held ? 'will be released when there is signal' : '<span class="missnote">not released: ' + esc(r.error) + '</span>') + '</div></div>'; }).join('') +
          left.map(l => '<div class="tlyrow" data-mrres="' + esc(l.band) + '" data-mrstate="left"><span class="tlymark">⚠</span><div><b>' + esc(l.band) + '</b> <span class="missnote">not released: ' + esc(l.why) + '</span></div></div>').join('') +
          '<p class="status">To take one back, open the deer and undo its release, with a reason.</p>' +
          '<div class="actions"><button class="btn" id="mrdone">Done</button></div>';
        qsOr(inner, '#mrdone').onclick = () => { closeSheet(); deskSel = null; showDesk(); };
      };
      ids.forEach(id => {
        whenLanded(id, () => { if (!state[id]) { state[id] = { held: true }; done(); } })
          .then(() => { state[id] = { ok: true }; if (shown) { shown = false; } done(); },
            e => { st.outbox = st.outbox.filter(x => x.clientId !== id); save(); status(); state[id] = { error: e.message }; done(); });
      });
      setTimeout(() => { ids.forEach(id => { if (!state[id]) state[id] = { held: true }; }); done(); }, 20000);
    };
  }

  /* ---------- v173: the Deer tally ----------
     st.tally is this person's session for today: { id, by, place, places: { place: [scan] } }, each
     scan { band, at, typed, sent }. It is on the phone before it is anywhere else, and sent as the
     signal allows; the backend's Tally tab is the record. */
  const TALLY_PLACES = ['Cooler', 'MHU-1', 'MHU-2'];
  const two = x => ('0' + x).slice(-2);
  const tallyDay = () => isoDate(new Date()).replace(/-/g, '');
  const tallyMine = () => { const t = st.tally; return t && t.by === st.number && String(t.id).slice(1, 9) === tallyDay() ? t : null; };
  const tallyNew = () => { const d = new Date(); st.tally = { id: 'T' + tallyDay() + '-' + two(d.getHours()) + two(d.getMinutes()) + '-' + Math.random().toString(36).slice(2, 6), by: st.number, place: '', places: {} }; save(); return st.tally; };
  let tallySending = false, tallyView = null, tallySaid = { band: '', at: 0 }, tallyTimer = null;
  /* Which of the tally's screens is up. GO.tally is also what a background redraw and the Back
     button call, and neither may throw away the camera with its running list, or the results. */
  let tallyAt = { k: 'start' };
  function tallyGo() {
    if (current === 'tally' && tallyAt.k !== 'start') return;
    if (current !== 'home' && tallyAt.k === 'results' && tallyAt.view) return tallyResults(tallyAt.view, tallyAt.focus);
    showTally();
  }
  async function tallySend() {
    const t = tallyMine(); if (!t) return true;
    if (tallySending) return false;
    tallySending = true;
    try {
      for (const p of TALLY_PLACES) {
        const un = (t.places[p] || []).filter(x => !x.sent);
        if (!un.length) continue;
        await call({ action: 'tallyscan', session: t.id, place: p, scans: un.map(x => ({ band: x.band, at: x.at, typed: !!x.typed })) });
        un.forEach(x => { x.sent = true; }); save();
      }
      return true;
    } catch (e) { return false; }
    finally { tallySending = false; tallyStatus(); }
  }
  function tallyStatus() {
    const el = document.getElementById('tlysync'), t = tallyMine(); if (!el || !t) return;
    const un = (t.places[t.place] || []).filter(x => !x.sent).length;
    el.textContent = un ? un + ' not sent yet · kept on this phone, sent when there is signal' : 'All scans saved.';
    el.dataset.unsent = un;
  }
  /* What the app has for a band, for the running list: ✓ here, or why not. */
  function tallyKnows(b, place) {
    const d = deerList().find(x => band(x.Band) === b);
    if (!d) return { ok: false, why: 'not a deer the app has open', who: '', deer: '' };
    const live = d.Status === 'Hanging' || d.Status === 'Processing', at = live ? placeOf(d) : '';
    return { ok: live && at === place, who: d['Hunter name'] || '', deer: d.Deer || '',
      why: live ? (at ? 'the app says ' + at : d.Status === 'Processing' ? 'the app says in lugs' : 'no place recorded') : 'the app says ' + String(d.Status || 'gone').toLowerCase() };
  }
  /* One band, from the camera or the box. Counts once; says so once when it is seen again. */
  function tallyTake(text, typed) {
    const t = tallyMine(); if (!t || !t.place) return 'none';
    const raw = String(text || '').trim(), m = raw.match(/[#&]d=([^&]+)/);
    const say = (h, cls) => { const el = document.getElementById('tlymsg'); if (el) el.innerHTML = '<div class="note' + (cls ? ' ' + cls : '') + '" id="tlysaid">' + h + '</div>'; };
    if (!typed && !m) { say('That QR code isn’t a Home Ground band.', 'warn'); return 'notband'; }
    let b = m ? m[1] : raw; try { b = decodeURIComponent(b); } catch (e) {}
    b = band(b);
    if (!b) return 'none';
    const again = tallySaid.band === b && Date.now() - tallySaid.at < 4000;
    if (!typed && /[#&]r=1/.test(raw)) { if (!again || tallySaid.what !== 'antler') { say('<b>' + esc(b) + '</b>: antler band — not counted. Scan the band on the carcass.', 'warn'); } tallySaid = { band: b, at: Date.now(), what: 'antler' }; return 'antler'; }
    const list = t.places[t.place] = t.places[t.place] || [];
    if (list.some(x => x.band === b)) {
      if (!again) say('<b>' + esc(b) + '</b> already counted.', '');
      tallySaid = { band: b, at: Date.now(), what: 'dup' };
      return 'dup';
    }
    list.push({ band: b, at: stamp(), typed: !!typed, sent: false }); save();
    tallySaid = { band: b, at: Date.now(), what: 'new' };
    try { if (navigator.vibrate) navigator.vibrate(60); } catch (e) {}
    try { if (scanAudio) { const o = scanAudio.createOscillator(), g = scanAudio.createGain(); o.frequency.value = 1320; g.gain.value = 0.08;
      o.connect(g); g.connect(scanAudio.destination); o.start(); o.stop(scanAudio.currentTime + 0.09); } } catch (e) {}
    const k = tallyKnows(b, t.place);
    say('<b>' + esc(b) + '</b> counted' + (k.who ? ' · ' + esc(k.who) : '') + (k.ok ? ' ✓' : ' · ⚠ ' + esc(k.why)), k.ok ? 'ok' : 'warn');
    tallyList(); tallySend();
    return 'new';
  }
  window.__hgTallyScan = (text, typed) => tallyTake(text, typed);   // so a test can scan without a camera
  function tallyList() {
    const el = document.getElementById('tlylist'), t = tallyMine(); if (!el || !t) return;
    const list = (t.places[t.place] || []).slice().reverse();
    const cnt = document.getElementById('tlycount'); if (cnt) cnt.textContent = list.length;
    el.innerHTML = list.length ? list.map(x => { const k = tallyKnows(x.band, t.place);
      return '<div class="tlyrow" data-tly="' + esc(x.band) + '" data-tlyok="' + (k.ok ? '1' : '0') + '"><span class="tlymark" style="color:' + (k.ok ? 'var(--green)' : 'var(--bad,#B3261E)') + '">' + (k.ok ? '✓' : '⚠') + '</span><div><b>' + esc(x.band) + '</b>' +
        (k.who ? ' ' + esc(k.who) : '') + (k.deer ? ' <span class="status">' + esc(k.deer) + '</span>' : '') + (k.ok ? '' : '<div class="status">' + esc(k.why) + (x.typed ? ' · typed by hand' : '') + '</div>') + '</div></div>'; }).join('')
      : '<p class="status">Nothing scanned yet.</p>';
    tallyStatus();
  }
  /* Where a tally starts, and where it comes back to between places. */
  async function showTally(sid) {
    v173Css(); pauseScan();
    if (!atDoor()) return showHome();
    if (sid) return tallyOpen(sid);
    tallyAt = { k: 'start' };
    let t = tallyMine();
    if (!t && st.tally) { st.tally = null; save(); }
    frame('tally', 'Deer tally', '<div id="tlybox"><p class="status">Loading…</p></div>', false, 'start');
    // A session started on another phone today, or one this phone lost: the server has it.
    if (!t) { try { const out = await call({ action: 'tally' }); if (out && out.session && out.session.open) { st.tally = { id: out.session.id, by: st.number, place: '', places: {} }; save(); t = st.tally; tallyView = out.session; } } catch (e) { /* offline: start fresh */ } }
    else if (!tallyView || tallyView.id !== t.id) { try { const out = await call({ action: 'tally', session: t.id }); tallyView = out.session; } catch (e) { tallyView = null; } }
    if (current !== 'tally') return;
    const box = document.getElementById('tlybox'); if (!box) return;
    const all = deerList().filter(d => d.Status === 'Hanging' || d.Status === 'Processing');
    const done = p => tallyView && tallyView.id === (t || {}).id ? (tallyView.places || []).find(x => x.place === p) : null;
    const local = p => t ? (t.places[p] || []).length : 0;
    box.innerHTML = '<p class="status">Walk one place and scan every band in it. The app then says what matches, moves what it finds here, and explains what it cannot find. Nothing else is changed without a tap.</p>' +
      '<div class="card"><b>Which place are you counting?</b>' +
      TALLY_PLACES.map(p => { const dn = done(p), k = all.filter(d => placeOf(d) === p).length;
        return '<button class="big ' + (dn && dn.done ? 'view' : '') + '" data-tlyplace="' + p + '" style="width:100%;margin-top:8px">' + (dn && dn.done ? 'Scan more in ' + p : p) +
          '<small>' + (dn && dn.done ? esc(dn.summary) : 'The app has ' + k + ' here' + (local(p) ? ' · ' + local(p) + ' scanned so far' : '')) + '</small></button>'; }).join('') + '</div>' +
      (t && tallyView && (tallyView.places || []).length
        ? '<div class="card"><button class="btn" id="tlyresults" style="width:100%">Results so far</button>' +
          '<button class="btn ghost" id="tlyfinish" style="width:100%;margin-top:8px">Finish tally</button>' +
          '<div class="status">The tally stays open until it is finished, or midnight.</div></div>' : '');
    box.querySelectorAll('[data-tlyplace]').forEach(b => b.onclick = () => { const s0 = tallyMine() || tallyNew(); s0.place = b.dataset.tlyplace; save(); tallyScan(); });
    const rs = document.getElementById('tlyresults'); if (rs) rs.onclick = () => tallyResults(tallyView, '');
    const fn = document.getElementById('tlyfinish'); if (fn) fn.onclick = () => tallyFinish();
  }
  /* The camera, on until the place is done. The Scan a band camera, stream and reader. */
  async function tallyScan() {
    const t = tallyMine(); if (!t || !t.place) return showTally();
    pauseScan(); tallyAt = { k: 'scan' };
    const gen = ++scanGen, place = t.place, gone = () => gen !== scanGen || current !== 'tally';
    if (!scanAudio) { try { const AC = window.AudioContext || window.webkitAudioContext; if (AC) scanAudio = new AC(); } catch (e) { scanAudio = null; } }
    try { if (scanAudio && scanAudio.state === 'suspended') scanAudio.resume(); } catch (e) {}
    frame('tally', 'Deer tally · ' + esc(place),
      '<div class="card" style="padding:10px"><div id="tlywrap" style="position:relative;border-radius:12px;overflow:hidden;background:#000;height:34vh;height:34svh;min-height:200px">' +
      '<video id="tlyv" playsinline muted autoplay style="width:100%;height:100%;object-fit:cover;display:block"></video>' +
      '<div id="tlysq" style="position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);width:60%;aspect-ratio:1;max-height:88%;border:3px solid rgba(255,255,255,.9);border-radius:10px;box-shadow:0 0 0 2000px rgba(0,0,0,.28);pointer-events:none"></div></div>' +
      '<div id="tlymsg" style="min-height:44px;margin-top:6px"><p class="status center" style="margin:0">Scan each band in ' + esc(place) + '. The camera stays on.</p></div>' +
      '<div style="display:flex;gap:6px;margin-top:6px"><label for="tlyb" class="sr-only" style="position:absolute;left:-9999px">Band number</label>' +
        '<input id="tlyb" type="text" placeholder="Or type a band number" autocapitalize="characters" autocorrect="off" autocomplete="off" spellcheck="false" inputmode="numeric" enterkeyhint="done" style="flex:1;margin:0">' +
        '<button class="btn" id="tlyadd" style="margin:0">Count it</button></div></div>' +
      '<div class="card"><b>Counted in ' + esc(place) + ': <span id="tlycount">0</span></b> <span class="status" id="tlysync"></span><div id="tlylist"></div></div>' +
      '<div class="err" id="tlyerr"></div>' +
      '<button class="submit" id="tlydone">Done with ' + esc(place) + '</button>' +
      '<button class="btn ghost" id="tlyback" style="width:100%">Count another place first</button>', false, 'scan|' + place);
    tallyList();
    const add = () => { const i = document.getElementById('tlyb'), v = i.value.trim(); if (!v) return; tallyTake(v, true); i.value = ''; };
    elOr('tlyadd').onclick = add;
    document.getElementById('tlyb').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); add(); } });
    elOr('tlyback').onclick = () => { pauseScan(); tallySend(); showTally(); };
    elOr('tlydone').onclick = () => tallyPlaceDone(place);
    if (tallyTimer) clearInterval(tallyTimer);
    tallyTimer = setInterval(() => { if (current !== 'tally') { clearInterval(tallyTimer); tallyTimer = null; return; } const s0 = tallyMine(); if (s0 && TALLY_PLACES.some(p => (s0.places[p] || []).some(x => !x.sent))) tallySend(); }, 15000);
    const msg = h => { const el = document.getElementById('tlymsg'); if (el) el.innerHTML = h; };
    if (!window.HGScanDecode) { msg('<div class="note warn">The band reader is not on this phone yet. Type each band number below.</div>'); return; }
    window.HGScanDecode.ready().catch(() => {});
    const state = await cameraState();
    if (gone()) return;
    if (state === 'denied' && !streamLive()) { msg('<div class="note warn" id="tlynocam">The camera is not allowed on this phone. Type each band number below.</div>'); return; }
    try { await openCamera(); }
    catch (e) { msg('<div class="note warn" id="tlynocam">The camera did not start on this device. Type each band number below.</div>'); return; }
    if (gone()) return;
    const v = document.getElementById('tlyv');
    v.srcObject = scanStream; await v.play().catch(() => {});
    if (gone()) return;
    let busy = false;
    const tick = async () => {
      scanLoop = null;
      if (gone() || !streamLive()) return;
      const t0 = Date.now();
      if (!busy && v.readyState >= 2 && v.videoWidth) {
        busy = true;
        try { const r = await window.HGScanDecode.frame(v, 0.7); if (r.text && !gone()) tallyTake(r.text, false); } catch (e) { /* the next frame tries again */ }
        busy = false;
      }
      scanLoop = setTimeout(tick, Math.max(10, 83 - (Date.now() - t0)));
    };
    tick();
  }
  async function tallyPlaceDone(place) {
    const t = tallyMine(); if (!t) return showTally();
    const err = m => { const e = document.getElementById('tlyerr'); if (e) e.textContent = m; }, btn = document.getElementById('tlydone');
    if (!(t.places[place] || []).length && !confirm('Nothing was scanned in ' + place + '.\n\nDone anyway? Every deer the app has in ' + place + ' will be listed as not scanned.')) return;
    if (btn) { btn.disabled = true; btn.textContent = 'Working ' + place + ' out…'; }
    pauseScan();
    try {
      const un = (t.places[place] || []).filter(x => !x.sent);
      const out = await call({ action: 'tallydone', session: t.id, place: place, scans: un.map(x => ({ band: x.band, at: x.at, typed: !!x.typed })) });
      un.forEach(x => { x.sent = true; }); save();
      tallyView = out.session; refresh(true).catch(() => {});
      tallyResults(tallyView, place, out.movedNow ? 'Moved ' + out.movedNow + ' deer to ' + place + '.' : '');
    } catch (e) {
      if (btn) { btn.disabled = false; btn.textContent = 'Done with ' + place; }
      err(e.offline ? 'Working a place out needs signal. Your scans are kept on this phone: tap Done again when there is signal.' : e.message);
      if (current === 'tally') tallyScan();
    }
  }
  async function tallyOpen(sid) {
    frame('tally', 'Deer tally', '<div id="tlybox"><p class="status">Loading…</p></div>', false, 'read|' + sid);
    try { const out = await call({ action: 'tally', session: sid }); if (current !== 'tally') return; tallyResults(out.session, ''); }
    catch (e) { const b = document.getElementById('tlybox'); if (b) b.innerHTML = '<div class="note bad">' + esc(e.offline ? 'The tally needs signal.' : e.message) + '</div>'; }
  }
  async function tallyFinish() {
    const t = tallyMine(); if (!t) return;
    if (!(await tallySend())) { toast('Finishing the tally needs signal. Your scans are kept on this phone.'); return; }
    try { const out = await call({ action: 'tallyfinish', session: t.id }); st.tally = null; save(); tallyView = null; tallyResults(out.session, '', 'Tally finished. It is on the Day view.'); }
    catch (e) { toast(e.offline ? 'Finishing the tally needs signal.' : e.message); }
  }
  /* The results. `view` is the backend's session; read-only when it is not open, or not mine. */
  function tallyResults(view, focus, said) {
    if (!view) return showTally();
    pauseScan(); tallyAt = { k: 'results', view: view, focus: focus };
    const mine = tallyMine(), live = !!(view.open && mine && mine.id === view.id);
    const who = String(view.by || '').replace(/^\S+\s+/, '');
    const whys = w => { const parts = String(w || '').replace(/\.\s+(?=[A-Z])/g, '.\n').split('\n').filter(String);   // no lookbehind: older iPhones
      return parts.length ? '<ol class="tlywhy" style="margin:4px 0 0 18px;padding:0">' + parts.map(p => '<li>' + esc(p) + '</li>').join('') + '</ol>' : ''; };
    const head = x => '<button type="button" class="dband plain" data-tlyopen="' + esc(x.band) + '" style="padding:0;font-weight:800">' + esc(x.band) + '</button>' +
      (x.conf ? ' ' + esc(x.conf) : '') + (x.hunter ? ' · ' + esc(x.hunter) : '') + (x.deer ? ' <span class="status">' + esc(x.deer) + '</span>' : '');
    const did = x => x.did ? '<div class="status" data-tlydid><b>Done:</b> ' + esc(x.did) + '</div>' : '';
    const placeHtml = p => {
      const moved = p.moved.filter(x => !/undone/.test(x.did));
      return '<div class="card" data-tlyp="' + esc(p.place) + '"' + (p.place === focus ? ' style="outline:3px solid var(--green)"' : '') + '><b style="font-size:19px">' + esc(p.place) + '</b>' +
        (p.done ? '<div class="status" data-tlysum>' + esc(p.summary) + '</div>' : '<div class="note warn">Scanned, not worked out yet: ' + p.pending.length + ' band' + (p.pending.length === 1 ? '' : 's') + '. Open this place and tap Done.</div>') +
        (p.moved.length ? '<div class="note ok" data-tlymoved style="margin-top:8px"><b>' + (moved.length ? 'Moved ' + moved.length + ' deer to ' + esc(p.place) : 'The moves to ' + esc(p.place) + ' were undone') + '</b>' +
            '<div class="status">Found here; the app had them somewhere else, or nowhere. Logged as moved by ' + esc(who || 'the counter') + ', reason “Deer tally”.</div>' +
            p.moved.map(x => '<div class="tlyrow" data-tlyrow="' + esc(x.band) + '" data-tlyres="moved"><div>' + head(x) + '<div class="status">' + esc(x.did) + '</div>' + (x.why ? whys(x.why) : '') + '</div></div>').join('') +
            (live && p.canUndo ? '<div data-tlyundo><button class="btn ghost" data-tlyundobtn style="margin-top:8px">Undo these moves</button>' +
              '<div data-tlyundobox hidden><label>Why are the moves being undone?</label><input type="text" maxlength="200" data-tlyundowhy><div class="err"></div>' +
              '<button class="btn" data-tlyundogo style="margin-top:6px">Undo ' + moved.length + ' move' + (moved.length === 1 ? '' : 's') + '</button></div></div>' : '') + '</div>' : '') +
        '<details class="drop" style="margin-top:8px"><summary><span><b>Matched</b> · ' + p.matched.length + '</span><span class="status">here, as the app says</span></summary><div class="dropin">' +
          (p.matched.map(x => '<div class="tlyrow" data-tlyrow="' + esc(x.band) + '" data-tlyres="matched"><span class="tlymark" style="color:var(--green)">✓</span><div>' + head(x) + '</div></div>').join('') || '<p class="status">None.</p>') + '</div></details>' +
        '<div style="margin-top:10px"><b>The app says here, not scanned (' + p.notScanned.length + ')</b>' + (p.notScanned.length ? '<div class="status">Not changed. Most likely first.</div>' : '') +
          p.notScanned.map(x => '<div class="tlyrow" data-tlyrow="' + esc(x.band) + '" data-tlyres="notscanned"><span class="tlymark" style="color:var(--bad,#B3261E)">?</span><div>' + head(x) + whys(x.why) + did(x) +
            (live ? '<div class="tlyacts" style="margin-top:6px">' +
              '<button class="btn ghost" data-tlyact="moved" style="margin:4px 6px 0 0;padding:8px 10px;font-size:15px">Moved elsewhere</button>' +
              '<button class="btn ghost" data-tlyact="lugs" style="margin:4px 6px 0 0;padding:8px 10px;font-size:15px">Broken down into lugs</button>' +
              '<button class="btn ghost" data-tlyact="released" style="margin:4px 6px 0 0;padding:8px 10px;font-size:15px">Released</button>' +
              '<button class="btn ghost" data-tlyact="here" style="margin:4px 6px 0 0;padding:8px 10px;font-size:15px">Still here (scan missed)</button>' +
              '<button class="plain" data-tlyact="later" style="margin:4px 6px 0 0">Leave for later</button>' +
              '<div data-tlywhere hidden style="margin-top:6px"><b>Where is it?</b> ' + TALLY_PLACES.filter(q => q !== p.place).map(q => '<button class="btn" data-tlyto="' + q + '" style="margin:4px 6px 0 0;padding:8px 12px">' + q + '</button>').join('') + '</div>' +
              '<div class="err"></div></div>' : '') + '</div></div>').join('') + '</div>' +
        '<div style="margin-top:10px"><b>Scanned, but not a live deer in the app (' + p.unknown.length + ')</b>' + (p.unknown.length ? '<div class="status">Not changed. Open the deer to put it right.</div>' : '') +
          p.unknown.map(x => '<div class="tlyrow" data-tlyrow="' + esc(x.band) + '" data-tlyres="unknown"><span class="tlymark" style="color:var(--bad,#B3261E)">⚠</span><div>' + head(x) + whys(x.why) + did(x) + '</div></div>').join('') + '</div>' +
        (live ? '<button class="btn ghost" data-tlymore="' + esc(p.place) + '" style="width:100%;margin-top:10px">Scan more in ' + esc(p.place) + '</button>' : '') + '</div>';
    };
    frame('tally', 'Deer tally', (said ? '<div class="note ok" id="tlynote">' + esc(said) + '</div>' : '') +
      '<div class="card" id="tlyhead"><b>' + esc(when(view.started) || 'Tally') + '</b> · ' + esc(who) +
      '<div class="status">' + (view.finished ? 'Finished ' + esc(when(view.finished)) + '. Read only.' : live ? 'Open until it is finished, or midnight.' : view.open ? 'Open. Only ' + esc(who) + ' can add to it.' : 'Closed at midnight. Read only.') + '</div></div>' +
      (view.places || []).map(placeHtml).join('') +
      ((view.unplaced || []).length ? '<div class="card" id="tlyunplaced"><b>No place recorded (' + view.unplaced.length + ')</b><div class="status">Skinned, and nobody said where it was hung. A tally of the place it is in moves it there; or open it and tap Set where it is.</div>' +
        view.unplaced.map(x => '<div class="tlyrow" data-tlyrow="' + esc(x.band) + '" data-tlyres="noplace"><div>' + head(x) + (x.skinned ? ' <span class="status">skinned ' + esc(x.skinned) + '</span>' : '') + '</div></div>').join('') + '</div>' : '') +
      (live ? '<button class="btn" id="tlynext" style="width:100%">Count another place</button><button class="submit" id="tlyfin">Finish tally</button>' : ''), false, 'results|' + view.id);
    const redraw = (out, note) => { tallyView = out.session; refresh(true).catch(() => {}); tallyResults(out.session, focus, note); };
    $app.querySelectorAll('[data-tlyopen]').forEach(b => b.onclick = () => showDeer(b.dataset.tlyopen));
    $app.querySelectorAll('[data-tlymore]').forEach(b => b.onclick = () => { mine.place = b.dataset.tlymore; save(); tallyScan(); });
    const nx = document.getElementById('tlynext'); if (nx) nx.onclick = () => showTally();
    const fn = document.getElementById('tlyfin'); if (fn) fn.onclick = () => tallyFinish();
    $app.querySelectorAll('[data-tlyundo]').forEach(u => {
      const place = u.closest('[data-tlyp]').dataset.tlyp, bx = u.querySelector('[data-tlyundobox]');
      qsOr(u, '[data-tlyundobtn]').onclick = () => { bx.hidden = false; u.querySelector('[data-tlyundowhy]').focus(); };
      qsOr(u, '[data-tlyundogo]').onclick = async () => {
        const why = u.querySelector('[data-tlyundowhy]').value.trim(), er = u.querySelector('.err');
        if (!why) { er.textContent = 'Say why. An undo with no reason is a hole in the record.'; return; }
        try { const out = await call({ action: 'tallyundo', session: view.id, place: place, reason: why }); redraw(out, 'Undone: ' + out.undone.length + ' deer put back where the app had them.'); }
        catch (e) { er.textContent = e.offline ? 'Undoing needs signal.' : e.message; }
      };
    });
    $app.querySelectorAll('[data-tlyres="notscanned"]').forEach(row => {
      const b = row.dataset.tlyrow, place = row.closest('[data-tlyp]').dataset.tlyp, er = row.querySelector('.err');
      const item = ((view.places.find(p => p.place === place) || {}).notScanned || []).find(x => x.band === b) || {};
      const note = didText => call({ action: 'tallynote', session: view.id, place: place, band: b, did: didText });
      const fail = e => { if (er) er.textContent = e.offline ? 'This needs signal.' : e.message; };
      const live1 = (action, fields) => call({ action: action, fields: fields, at: stamp(), clientId: uid() });
      row.querySelectorAll('[data-tlyact]').forEach(a => a.onclick = async () => {
        const k = a.dataset.tlyact; if (er) er.textContent = '';
        try {
          if (k === 'moved') { row.querySelector('[data-tlywhere]').hidden = false; return; }
          if (k === 'later') return redraw(await note('Left for later'), '');
          if (k === 'here') { await call({ action: 'tallyscan', session: view.id, place: place, scans: [{ band: b, typed: true }] }); await note('Still here (scan missed)');
            return redraw(await call({ action: 'tallydone', session: view.id, place: place }), 'Band ' + b + ' counted in ' + place + '.'); }
          if (k === 'lugs') {
            if (item.status === 'Processing') { await live1('offrail', { band: b, reason: 'Deer tally' }); return redraw(await note('Broken down into lugs: taken off the rail'), 'Band ' + b + ' is off the rail, in lugs.'); }
            await note('Opened to start processing'); toast('Start processing on its card. That records the lugs and takes it off the rail.'); return showDeer(b);
          }
          if (k === 'released') { await note('Opened to release');
            if (item.type === 'Cold storage' || item.status === 'Ready') { toast('Release it from the Front desk: Collecting a deer.'); return showDesk(); }
            toast('Release it from its card.'); return showDeer(b); }
        } catch (e) { fail(e); }
      });
      // v177: a place at or over its capacity asks first; nothing is refused.
      row.querySelectorAll('[data-tlyto]').forEach(a => a.onclick = () => roomAsk(a.dataset.tlyto, b, async okd => {
        try { await live1('move', Object.assign({ band: b, to: a.dataset.tlyto, found: true, reason: 'Deer tally' }, okd ? { overOk: true } : {})); redraw(await note('Moved to ' + a.dataset.tlyto), 'Band ' + b + ' is recorded in ' + a.dataset.tlyto + '.'); }
        catch (e) { fail(e); }
      }));
    });
    const f = focus && $app.querySelector('[data-tlyp="' + focus + '"]');
    if (f && said) { try { f.scrollIntoView({ block: 'start' }); } catch (e) {} }
  }

  /* ---------- v174 (backend 151): every refusal is a stop sign ----------
     Joe, 3 December 2026: three deer were combined or lost in a week because somebody hit a
     refusal and worked around it. A refusal of something done to a deer or a lug now covers the
     screen. Cancel is the only way out of it; "Get a manager" tells every manager on the clock,
     and Joe always. Every one is written down (the Refusals tab) whether or not the button is
     tapped. */
  const STOP_WORDS = { start: 'Start processing', finish: 'Finish packaging', grind: 'Start packaging', skinbegin: 'Skin it', skin: 'Finished skinning',
    setlugs: 'Change the lugs', offrail: 'Take off the rail', move: 'Move to', carcassweight: 'Carcass weight', lugweights: 'Done breaking down', setcrew: 'Edit a crew',
    undo: 'Undo', checkout: 'Release', release: 'Release', freelug: 'Free a lug', intake: 'Check-in',
    lug: 'Choose a lug', scan: 'Scan a band', number: 'Enter a number' };   // v176: the new names; no lug label to scan
  let stopNow = null, stopTimer = null, stopQuiet = false, stopHeld = [], scanMissed = '';
  function stopCss() {
    if (document.getElementById('stopcss')) return;
    const c = document.createElement('style'); c.id = 'stopcss';
    c.textContent = '.hgstop{position:fixed;inset:0;z-index:950;background:rgba(30,0,0,.6);overflow:auto}' +
      '.hgstopin{background:#B3261E;color:#fff;width:100%;padding:26px 18px 22px;box-shadow:0 10px 40px rgba(0,0,0,.5)}' +
      '.hgstopin .stoph{font-size:44px;font-weight:900;line-height:1;letter-spacing:.02em}' +
      '.hgstopin .stopl{font-size:24px;font-weight:800;line-height:1.2;margin:10px 0 12px}' +
      '.hgstopin .stopwhy{font-size:19px;line-height:1.35;background:rgba(0,0,0,.2);border-radius:10px;padding:12px}' +
      '.hgstopin .stopwhat{font-size:15px;margin:8px 0 0}' +
      '.hgstopin .stopsaid{font-size:18px;font-weight:700;margin:14px 0 0}.hgstopin .stopsaid:empty{display:none}' +
      '.hgstopin label{color:#fff}.hgstopin a{color:#fff}' +
      '.stopbtn{display:block;width:100%;margin:16px 0 0;padding:20px;font:inherit;font-size:22px;font-weight:800;border:0;border-radius:14px;background:#fff;color:#8C1D18;cursor:pointer}' +
      '.stopbtn:disabled{opacity:.8}' +
      '.stopx{display:block;width:100%;margin:12px 0 0;padding:14px;font:inherit;font-size:17px;font-weight:700;background:none;border:2px solid rgba(255,255,255,.75);border-radius:12px;color:#fff;cursor:pointer}' +
      '.stoprow{display:block;width:100%;text-align:left;background:none;border:0;border-top:1px solid var(--line);padding:10px 0;font:inherit;color:inherit;cursor:pointer}';
    document.head.appendChild(c);
  }
  /* What a refused request was, for the card and for "Get a manager". */
  function stopInfo(body, out) {
    const f = (body && body.fields && typeof body.fields === 'object') ? body.fields : (body || {});
    const lugs = Array.isArray(f.lugs) ? f.lugs.map(Number).filter(k => k >= 1) : [];
    return { id: out.refusal, tried: body.action, band: band(f.band || ''), lug: lugs.length ? lugTxt(lugs) : (f.lug != null && f.lug !== '' ? String(f.lug) : ''),
      message: out.error || '', kind: out.kind || 'stop', approve: !!out.approve, told: out.told || null };
  }
  // While several deer are being started, the cards wait: each refusal is listed with its deer.
  function stopRaise(o) { if (stopQuiet) { stopHeld.push(o); return; } stopShow(o); }
  /* Something the app refuses itself. It is sent to the Refusals tab like any other (queued, so it
     is kept without signal), and the same card goes up. */
  function stopLocal(tried, bnd, lug, message, kind) {
    const o = { id: 'R-' + uid(), tried: tried, band: band(bnd || ''), lug: lug == null ? '' : String(lug), message: message, kind: kind || 'stop', approve: false, told: null };
    lastTap = { el: null, at: 0 };   // the button just tapped must not read "Saved" for a refusal
    if (!isViewer() && st.pin) queue('refusal', { id: o.id, tried: o.tried, band: o.band, lug: o.lug, message: o.message, kind: o.kind }, 'Refusal noted');
    stopRaise(o);
    return o;
  }
  function stopClose(quiet) {
    if (stopTimer) { clearInterval(stopTimer); stopTimer = null; }
    const w = document.getElementById('hgstop'); if (w) w.remove();
    if (!quiet) stopNow = null;
  }
  const stopOffice = () => (CFG.OFFICE_PHONE ? ' Or call the office: <a href="tel:' + esc(String(CFG.OFFICE_PHONE).replace(/[^0-9+]/g, '')) + '">' + esc(CFG.OFFICE_PHONE) + '</a>.' : '');
  function stopSaid(html) { const el = document.getElementById('stopsaid'); if (el) el.innerHTML = html; }
  /* What the Refusals tab says about this one: who was told, who has opened it, and an approval. */
  function stopState(v) {
    if (!v || !stopNow || v.id !== stopNow.id) return;
    stopNow.state = v;
    const get = document.getElementById('stopget');
    if (v.approved) {
      if (stopTimer) { clearInterval(stopTimer); stopTimer = null; }
      const fok = document.getElementById('fok');
      stopSaid('<span id="stopapproved">' + esc(v.approved.by) + ' approved it: ' + esc(v.approved.reason) + '.</span>' +
        (fok ? '<button class="stopbtn" id="stopsave">Save it now</button>' : ' Close this and save it again.'));
      const sv = document.getElementById('stopsave');
      if (sv) sv.onclick = () => { stopClose(); const b = document.getElementById('fok'); if (b) b.click(); };
      const ap = document.getElementById('stopapp'); if (ap) ap.remove();
      if (get) get.hidden = true;
      return;
    }
    if (v.answered) { stopSaid('<span id="stoptold">' + esc(v.answered) + ' has been told.</span>' + (/^yield-/.test(stopNow.kind || '') ? ' Waiting for the approval…' : '')); if (get) { get.disabled = true; get.textContent = 'A manager has been told'; } return; }
    if (v.told && v.told !== 'nobody to tell') { stopSaid('<span id="stopsent">Sent to ' + esc(v.told.replace(/, ([^,]*)$/, ' and $1')) + '.</span> Waiting for one of them to open it…');
      if (get) { get.disabled = true; get.textContent = 'A manager has been told'; } return; }
    if (v.told === 'nobody to tell') stopSaid('No manager is clocked in, and there is nobody the app can tell from here. Find one before you carry on.' + stopOffice());
  }
  async function stopAsk() {
    if (!stopNow) return;
    try { const out = await callRaw({ action: 'refusalstate', id: stopNow.id }); if (out && out.refusal) stopState(out.refusal); } catch (e) { /* asked again in a moment */ }
  }
  function stopWatch() { if (stopTimer) clearInterval(stopTimer); stopTimer = setInterval(() => { if (!document.getElementById('hgstop')) { clearInterval(stopTimer); stopTimer = null; return; } stopAsk(); }, 6000); }
  window.__hgStopAsk = stopAsk;   // so a test does not wait six seconds
  function stopShow(o) {
    stopCss(); stopClose(true);
    stopNow = Object.assign({ state: null }, o);
    const yieldKind = /^yield-/.test(o.kind || ''), d = o.band ? deerList().filter(x => band(x.Band) === o.band).pop() : null;
    const msg = String(o.message || ''), cut = msg.indexOf('? '), mgr = isMgr();
    const getWord = mgr ? 'Tell the other managers' : 'Get a manager';
    const w = document.createElement('div'); w.id = 'hgstop'; w.className = 'hgstop'; w.setAttribute('role', 'alertdialog'); w.setAttribute('aria-modal', 'true');
    w.innerHTML = '<div class="hgstopin" data-stopkind="' + esc(o.kind || 'stop') + '" data-stopid="' + esc(o.id || '') + '"><div class="stoph">STOP.</div>' +
      (yieldKind && cut > 0
        ? '<div class="stopl" id="stopline">' + esc(msg.slice(0, cut + 1)) + '</div><div class="stopwhy" id="stopwhy">' + esc(msg.slice(cut + 2)) + '</div>'
        : '<div class="stopl" id="stopline">Don’t work around this. Tell a manager now.</div><div class="stopwhy" id="stopwhy">' + esc(msg) + '</div>') +
      '<div class="stopwhat" id="stopwhat">' + esc(STOP_WORDS[o.tried] || o.tried || '') + (o.band ? ' · band ' + esc(o.band) + (d && d['Hunter name'] ? ' (' + esc(d['Hunter name']) + ')' : '') : '') +
        (o.lug ? ' · lug ' + esc(o.lug) : '') + '</div>' +
      '<div id="stopsaid" class="stopsaid"></div>' +
      (yieldKind && mgr ? '<div id="stopapp"><label for="stopwhyin">You are a manager: approve it with a reason, or leave it for another manager</label>' +
        '<input id="stopwhyin" type="text" maxlength="200" placeholder="Why this figure is right"><button class="stopbtn" id="stopapprove">Approve it</button></div>' : '') +
      '<button class="stopbtn" id="stopget">' + getWord + '</button><button class="stopx" id="stopcancel">Cancel</button></div>';
    document.body.appendChild(w);
    try { if (navigator.vibrate) navigator.vibrate([120, 60, 120]); } catch (e) { /* no vibration here */ }
    elOr('stopcancel').onclick = () => stopClose();
    const get = document.getElementById('stopget') || {};   // v177: guarded
    get.onclick = async () => {
      get.disabled = true; get.textContent = 'Telling a manager…';
      try {
        const out = await callRaw({ action: 'refusalhelp', id: o.id, tried: o.tried, band: o.band, lug: o.lug, message: o.message, kind: o.kind });
        if (!document.getElementById('hgstop') || !stopNow || stopNow.id !== o.id) return;
        get.textContent = 'A manager has been told';
        stopState(out.refusal);
        if (!(out.refusal && out.refusal.told && out.refusal.told !== 'nobody to tell')) { get.disabled = false; get.textContent = getWord; }
        stopWatch();
      } catch (e) {
        get.disabled = false; get.textContent = getWord;
        stopSaid((e.offline || e.busy ? 'That needs signal and there is none. Go and find a manager now.' : esc(e.message)) + stopOffice());
      }
    };
    const ap = document.getElementById('stopapprove');
    if (ap) ap.onclick = async () => {
      const why = String(document.getElementById('stopwhyin').value || '').trim();
      if (!why) { stopSaid('Say why it is approved. The reason is the record.'); return; }
      ap.disabled = true;
      try { const out = await callRaw({ action: 'yieldapprove', id: o.id, reason: why, clientId: uid() }); stopState(out.refusal); }
      catch (e) { ap.disabled = false; stopSaid(e.offline || e.busy ? 'Approving it needs signal.' : esc(e.message)); }
    };
    // The second refusal in 15 minutes told the managers as it was written down.
    if (o.told && o.told.length) { stopSaid('<span id="stopsent">The managers were told as this was refused: ' + esc(o.told.join(' and ')) + '.</span> Waiting for one of them to open it…'); get.disabled = true; get.textContent = 'A manager has been told'; stopWatch(); }
  }
  /* A manager's side: the refusal somebody wants him for, and every refusal of the last day. */
  const stopsHtml = () => !isMgr() ? '' : ((st.home || {}).stops || []).map(x => '<button class="htban" data-stop="' + esc(x.id) + '"><b>' + esc(x.who) + ' needs a manager</b>' +
    '<span>' + esc(x.what || 'A refusal') + (x.band ? ' · band ' + esc(x.band) : '') + (x.at ? ' · ' + esc(when(x.at)) : '') + ' · tap to open</span></button>').join('');
  async function showStop(id, said) {
    if (!isMgr()) return showHome();
    stopCss();
    frame('stops', id ? 'Refusal' : 'Refusals', '<div id="stopbox"><p class="status">Loading…</p></div>', false, id || 'list');
    let one = null, list = [], fail = '';
    try {
      if (id) one = (await callRaw({ action: 'refusalseen', id: id })).refusal;
      list = (await call({ action: 'refusals' })).refusals || [];
    } catch (e) { fail = e.offline ? 'The refusals need signal.' : e.message; }
    if (current !== 'stops') return;
    if (id && st.home && st.home.stops) { st.home.stops = st.home.stops.filter(x => x.id !== id); save(); }
    const box = document.getElementById('stopbox'); if (!box) return;
    const line = v => esc(v.what || v.action || '') + (v.band ? ' · band ' + esc(v.band) + (v.hunter ? ' (' + esc(v.hunter) + ')' : '') : '') + (v.lug ? ' · lug ' + esc(v.lug) : '');
    const fate = v => (v.told ? 'Told: ' + esc(v.told) + (v.toldAuto ? ' (unasked: a second refusal inside 15 minutes)' : '') : 'No manager was told') +
      (v.answered ? ' · opened by ' + esc(v.answered) : v.told ? ' · not opened yet' : '') + (v.approved ? ' · approved by ' + esc(v.approved.by) : '');
    box.innerHTML = (said ? '<div class="note ok" id="stopsaid2">' + esc(said) + '</div>' : '') + (fail ? '<div class="note bad">' + esc(fail) + '</div>' : '') +
      (one ? '<div class="card" id="stopone" data-stopid="' + esc(one.id) + '" data-stopkind="' + esc(one.kind) + '"><b style="font-size:19px">' + esc(one.who) + '</b> <span class="status">' + esc(when(one.when)) + '</span>' +
        '<div class="note bad" style="font-size:17px"><b>Tried: ' + line(one) + '</b><br>The app said: ' + esc(one.message) + '</div>' +
        '<div class="status" id="stopfate">' + fate(one) + '</div>' +
        (one.band ? '<button class="btn" id="stopdeer" style="margin-top:8px">Open band ' + esc(one.band) + '</button>' : '') +
        (/^yield-/.test(one.kind) ? (one.approved
          ? '<div class="note ok" id="stopappd"><b>Approved by ' + esc(one.approved.by) + ':</b> ' + esc(one.approved.reason) + (one.approved.used ? ' · used: it has been saved' : ' · ' + esc(first(one.who)) + ' saves it again') + '</div>'
          : '<label for="stopwhyin2">Approve it, with the reason <span class="hint">it then saves once when ' + esc(first(one.who)) + ' taps Save again. If the figure is wrong, do not approve: have it weighed or counted again.</span></label>' +
            '<input id="stopwhyin2" type="text" maxlength="200"><div class="err" id="stoperr2"></div><button class="btn alt" id="stopapprove2" style="margin-top:8px">Approve</button>') : '') +
        '</div>' : '') +
      '<div class="card" id="stoplist"><b>The last 24 hours</b>' + (list.length ? list.map(v => '<button type="button" class="stoprow" data-stoprow="' + esc(v.id) + '"><b>' + esc(v.who) + '</b> <span class="status">' + esc(when(v.when)) + '</span>' +
        '<div>' + line(v) + '</div><div class="status">' + esc(String(v.message || '').slice(0, 140)) + '</div><div class="status">' + fate(v) + '</div></button>').join('')
        : '<p class="status" id="stopnone">Nothing was refused in the last day.</p>') + '</div>';
    box.querySelectorAll('[data-stoprow]').forEach(b => b.onclick = () => showStop(b.dataset.stoprow));
    const dz = document.getElementById('stopdeer'); if (dz) dz.onclick = () => showDeer(one.band);
    const ap = document.getElementById('stopapprove2');
    if (ap) ap.onclick = async () => {
      const why = String(document.getElementById('stopwhyin2').value || '').trim(), er = document.getElementById('stoperr2');
      if (!why) { er.textContent = 'Say why it is approved. The reason is the record.'; return; }
      ap.disabled = true;
      try { await callRaw({ action: 'yieldapprove', id: one.id, reason: why, clientId: uid() }); showStop(one.id, 'Approved. ' + first(one.who) + ' has been told to save it again.'); }
      catch (e) { ap.disabled = false; er.textContent = e.offline ? 'Approving it needs signal.' : e.message; }
    };
  }

  /* ---------- v174: "Are you sure?" ----------
     A figure the weighed lugs do not support is asked about once. The first button goes back to
     the form; the second sends it, and the confirmation goes on the record. */
  function sureAsk(title, text, noWord, yesWord, onYes, onNo) {
    const w = openSheet('<h2 id="suretitle">' + esc(title) + '</h2><p id="suretext" style="font-size:18px;margin:0 0 14px">' + esc(text) + '</p>' +
      '<button class="btn" id="sureno" style="width:100%;margin:0 0 8px">' + esc(noWord) + '</button><button class="btn ghost" id="sureyes" style="width:100%">' + esc(yesWord) + '</button>');
    qsOr(w, '#sureno').onclick = () => { closeSheet(); if (onNo) onNo(); };
    qsOr(w, '#sureyes').onclick = () => { closeSheet(); onYes(); };
  }

  /* ---------- v180 (backend 157): a yield outside the limits, confirmed with a note ----------
     Joe, 7 December 2026: it used to be a stop, and the deer waited for a manager to approve it
     from his own phone. Now the person re-weighs (or counts again); if it comes out the same he
     says what he found and it saves. A manager reviews it afterwards on Weights to review. */
  function noteAsk(title, text, noWord, yesWord, onYes, onNo) {
    const w = openSheet('<h2 id="yntitle">' + esc(title) + '</h2><p id="yntext" style="font-size:18px;margin:0 0 14px">' + esc(text) + '</p>' +
      '<button class="btn" id="ynno" style="width:100%;margin:0 0 16px">' + esc(noWord) + '</button>' +
      '<label for="ynnote">It came out the same? Say what you found <span class="hint">It saves with your note, the deer carries on, and a manager reviews it afterwards</span></label>' +
      '<textarea id="ynnote" rows="3" maxlength="300" autocapitalize="sentences" placeholder="Big buck. Weighed both lugs twice on the bench scale, same both times"></textarea>' +
      '<div class="err" id="ynerr"></div><button class="btn ghost" id="ynyes" style="width:100%;margin-top:8px">' + esc(yesWord) + '</button>');
    w.dataset.sheet = 'yieldnote';
    qsOr(w, '#ynno').onclick = () => { closeSheet(); if (onNo) onNo(); };
    qsOr(w, '#ynyes').onclick = () => {
      const t = String(qsOr(w, '#ynnote').value || '').trim();
      if (t.length < 3) { qsOr(w, '#ynerr').textContent = 'Write the note first: what you weighed or counted again, and what you found.'; return; }
      closeSheet(); onYes(t);
    };
  }
  const nwReasons = () => { const r = S().notWeighedReasons; return Array.isArray(r) && r.length ? r : ['Scale not working', 'Forgot to weigh before breakdown']; };
  const notWeighedD = d => !!d && d['Not weighed'] === 'Yes';
  const wrOpenN = () => (isMgr() ? ((st.home || {}).weightReviews || []).length : 0);
  function wrTile() {
    const k = wrOpenN();
    return k ? big('weightreviews', 'Weights to review (' + k + ')', 'Confirmed at the bench with a note · nothing is waiting on you', 'alt') : '';
  }
  async function showWeightReviews(said) {
    if (!isMgr()) return showHome();
    frame('weightreviews', 'Weights to review', (said ? '<div class="note ok" id="wrsaid">' + esc(said) + '</div>' : '') + '<div id="wrbox"><p class="status">Loading…</p></div>');
    const box = document.getElementById('wrbox');
    let list = [];
    try { list = (await call({ action: 'weightreviews' })).reviews || []; }
    catch (e) { if (box && current === 'weightreviews') box.innerHTML = '<div class="note bad">' + esc(e.offline ? 'Weights to review needs signal.' : errSay(e, 'weights to review')) + '</div>'; return; }
    if (current !== 'weightreviews' || !box) return;
    wrDraw(box, list);
  }
  function wrDraw(box, list) {
    const lim = S().yieldStop || [15, 55], open = list.filter(x => !x.reviewedAt), done = list.filter(x => x.reviewedAt);
    if (st.home) { st.home.weightReviews = open.map(x => ({ id: x.id, band: x.band, stage: x.stage, pct: x.pct, who: first(x.who), when: x.when })); save(); }
    const figs = x => (x.stage === 'Finish' ? esc(x.packaged) + ' lb packaged' : esc(x.net) + ' lb net in the lugs') + ' from a ' + esc(x.carcass) + ' lb carcass';
    const head = x => '<b>' + esc(x.hunter || 'No name') + '</b> <span class="status">band ' + esc(x.band) + (x.type ? ' · ' + esc(x.type) : '') + (x.status ? ' · ' + esc(String(x.status).toLowerCase()) : '') + '</span>';
    const where = x => x.stage === 'Finish' ? 'at the finish' : 'at breakdown';
    box.innerHTML = '<p class="status">A yield under ' + esc(lim[0]) + '% or over ' + esc(lim[1]) + '% of the carcass weight, which the person at the bench checked again and confirmed with a note. ' +
      'The deer carried on: nothing is waiting on you. Look at each one and say what you found.</p>' +
      (open.length ? open.map(x => '<div class="card" data-wr="' + esc(x.id) + '">' + head(x) +
          '<div class="note bad" data-wrfig><b>Yield ' + esc(x.pct) + '%</b> ' + where(x) + ': ' + figs(x) + '. ' + (x.high ? 'More meat than one deer gives.' : 'Much less than one deer gives.') + '</div>' +
          '<div class="status" data-wrwho>Confirmed by <b>' + esc(x.who) + '</b> · ' + esc(when(x.when)) + '</div>' +
          '<p style="margin:6px 0;white-space:pre-wrap" data-wrnote>' + esc(x.note) + '</p>' +
          '<label>What did you find?<input type="text" maxlength="300" autocomplete="off" data-wrin></label><div class="err" data-wrerr></div>' +
          '<button class="btn" data-wrok style="margin-top:8px">Reviewed</button> <button class="btn ghost" data-wropen style="margin-top:8px">Open the deer</button></div>').join('')
        : '<div class="note ok" id="wrnone"><b>Nothing to review.</b> A yield outside the limits that somebody confirms with a note is listed here.</div>') +
      (done.length ? '<h2 style="margin-top:22px">Reviewed, last two weeks</h2>' + done.map(x => '<div class="card" data-wrdone="' + esc(x.id) + '">' + head(x) +
          '<div class="status">Yield ' + esc(x.pct) + '% ' + where(x) + ': ' + figs(x) + ' · confirmed by ' + esc(x.who) + ' ' + esc(when(x.when)) + '</div>' +
          '<p style="margin:6px 0;white-space:pre-wrap">' + esc(x.note) + '</p>' +
          '<div class="status"><b>Reviewed</b> by ' + esc(x.reviewedBy) + ' ' + esc(when(x.reviewedAt)) + ': ' + esc(x.reviewNote) + '</div></div>').join('') : '');
    box.querySelectorAll('[data-wr]').forEach(card => {
      const id = card.dataset.wr, x = open.find(y => y.id === id), ok = qsOr(card, '[data-wrok]'), er = qsOr(card, '[data-wrerr]');
      qsOr(card, '[data-wropen]').onclick = () => showDeer(x.band);
      ok.onclick = async () => {
        const why = String(qsOr(card, '[data-wrin]').value || '').trim();
        if (why.length < 3) { er.textContent = 'Say what you found. The note is the record.'; return; }
        ok.disabled = true; er.textContent = '';
        try {
          const out = await call({ action: 'weightreviewed', id: id, note: why });
          if (current !== 'weightreviews') return;
          wrDraw(box, out.reviews || []); toast('Band ' + x.band + ': reviewed, with your note.', true);
        } catch (e) { ok.disabled = false; er.textContent = e.offline ? 'Needs signal to save the review.' : errSay(e, 'weight review'); }
      };
    });
  }

  /* ---------- v181 (backend 158): deer without a lug ----------
     Breakdown started, not finished, and no lug on the record: nobody can find the meat by its lug.
     A manager finds it and sets the lug. */
  const noLugN = () => (isMgr() ? ((st.home || {}).noLug || []).length : 0);
  function noLugTile() {
    const k = noLugN();
    return k ? big('nolug', 'Deer without a lug (' + k + ')', 'Started on the bench, not finished, and in no lug · find the meat and set its lug', 'red') : '';
  }
  async function showNoLug(said) {
    if (!isMgr()) return showHome();
    frame('nolug', 'Deer without a lug', (said ? '<div class="note ok" id="nlsaid">' + esc(said) + '</div>' : '') + '<div id="nlbox"><p class="status">Loading…</p></div>');
    const box = document.getElementById('nlbox');
    let out;
    try { out = await call({ action: 'nolug' }); }
    catch (e) { if (box && current === 'nolug') box.innerHTML = '<div class="note bad">' + esc(e.offline ? 'Deer without a lug needs signal.' : errSay(e, 'deer without a lug')) + '</div>'; return; }
    if (current !== 'nolug' || !box) return;
    drawNoLug(box, out);
  }
  function drawNoLug(box, out) {
    lugCss();
    const p2 = k => ('0' + k).slice(-2), list = out.deer || [], pick = {};
    if (st.home) { st.home.noLug = list.map(x => ({ band: x.band, hunter: x.hunter, started: x.started, by: first(x.by) })); save(); }
    box.innerHTML = '<p class="status">Each of these was started on the bench, is not finished, and has no lug on its record, so nobody can find its meat by the lug. Find the meat, write the tag, and set its lug.</p>' +
      (list.length ? list.map(x => {
        const offer = x.logLugs.concat(out.free || []).filter((k, i, a) => a.indexOf(k) === i).sort((a, b) => a - b);
        pick[x.band] = x.logLugs.length === 1 ? x.logLugs[0] : 0;
        return '<div class="card" data-nl="' + esc(x.band) + '"><b>' + esc(x.hunter || 'No name') + '</b> <span class="status">band ' + esc(x.band) + (x.type ? ' · ' + esc(x.type) : '') + '</span>' +
          '<div class="status">Started ' + esc(when(x.started)) + (x.by ? ' by ' + esc(x.by) : '') + (x.net > 0 ? ' · ' + esc(x.net) + ' lb net weighed in lugs' : '') + '</div>' +
          (x.logLugs.length ? '<div class="note warn" data-nllog>The Lug Log still puts it in lug ' + esc(x.logLugs.map(p2).join(', ')) + '. Check that lug first.</div>' : '') +
          '<div data-nllast style="margin:6px 0"><b>The Lug Log, newest first</b>' + (x.last.length ? x.last.map(l => '<div class="status">Lug ' + p2(l.lug) + ' · ' + esc(l.action) +
            (l.by ? ' · ' + esc(l.by) : '') + ' · ' + esc(when(l.at)) + (l.reason ? ' · “' + esc(l.reason) + '”' : '') + '</div>').join('') : '<div class="status">Nothing: no lug was ever recorded for it.</div>') + '</div>' +
          '<label>Which lug is the meat in? <span class="hint">only lugs that are free' + (x.logLugs.length ? ', and the one the Lug Log names' : '') + '</span></label>' +
          (offer.length ? '<div class="lugchips">' + offer.map(k => '<button type="button" class="lugchip' + (pick[x.band] === k ? ' on' : '') + '" data-nlto="' + k + '">' + p2(k) + '</button>').join('') + '</div>'
            : '<div class="note warn">No lug is free. Free the lug the meat is in first.</div>') +
          '<div class="note warn" data-nltagline style="font-size:17px"' + (pick[x.band] ? '' : ' hidden') + '>Write <b>' + esc(x.band) + ' / ' + esc(x.conf || 'no confirmation number') + '</b> on lug <span data-nltaglug>' + (pick[x.band] ? p2(pick[x.band]) : '') + '</span>’s tag now</div>' +
          '<label class="choice"><input type="checkbox" data-nltag> <span><b>Tag written</b></span></label>' +
          '<label>Note <span class="hint">optional: where it was found</span><input type="text" maxlength="200" autocomplete="off" data-nlnote></label><div class="err" data-nlerr></div>' +
          '<button class="btn" data-nlok style="margin-top:8px">Set lug</button> <button class="btn ghost" data-nlopen style="margin-top:8px">Open the deer</button></div>';
      }).join('') : '<div class="note ok" id="nlnone"><b>Every deer on the bench has a lug.</b> One started with no lug on its record is listed here, and the managers are told once.</div>');
    box.querySelectorAll('[data-nl]').forEach(card => {
      const b = card.dataset.nl, x = list.find(y => y.band === b), er = qsOr(card, '[data-nlerr]'), ok = qsOr(card, '[data-nlok]');
      qsOr(card, '[data-nlopen]').onclick = () => showDeer(b);
      card.querySelectorAll('[data-nlto]').forEach(c => c.onclick = () => {
        pick[b] = +c.dataset.nlto;
        card.querySelectorAll('[data-nlto]').forEach(o => o.classList.toggle('on', o === c));
        const line = qsOr(card, '[data-nltagline]'); line.hidden = false; qsOr(card, '[data-nltaglug]').textContent = p2(pick[b]);
        qsOr(card, '[data-nltag]').checked = false; er.textContent = '';
      });
      ok.onclick = async () => {
        if (!pick[b]) { er.textContent = 'Pick the lug the meat is in.'; return; }
        if (!qsOr(card, '[data-nltag]').checked) { er.textContent = 'Write ' + b + ' / ' + (x.conf || 'no confirmation number') + ' on the tag of lug ' + p2(pick[b]) + ', then tick Tag written.'; return; }
        ok.disabled = true; er.textContent = '';
        try {
          const fresh = await call({ action: 'nolugset', band: b, lug: pick[b], note: String(qsOr(card, '[data-nlnote]').value || '').trim(), tagWritten: true });
          if (current !== 'nolug') return;
          drawNoLug(box, fresh); toast('Band ' + b + ' is in lug ' + p2(pick[b]) + ' now.', true); refresh(true).catch(() => {});
        } catch (e) { ok.disabled = false; er.textContent = e.offline ? 'Needs signal to set the lug.' : errSay(e, 'the lug'); }
      };
    });
  }

  /* ---------- v174: start several deer at once ----------
     Deer broken down together are ticked (or their bands scanned, one after another), the crew is
     picked once, and each deer is given its lug. Every deer is then saved as its own start: its
     own time, Processor number, crew, lug and Log row. One that fails does not hold the rest. */
  let sm = null;
  const smNew = () => ({ picked: [], rows: {}, crew: null, results: null, said: '' });
  function startBlock(d) {
    if (!d || d.Status !== 'Hanging' || d.Type === 'Cold storage') return 'it is not waiting to be processed';
    if (owesConf(d)) return 'no MassWildlife confirmation number';
    const iss = stopIssue(); if (iss) return 'processing is stopped until an equipment issue is fixed: ' + iss.affected;
    const g = preopBlock('start', d); if (g) return g.why;
    if (opsDuty().blocking) return 'Operational sanitation is yours to sign first';
    const owe = owedOn(d); if (owe && !owe.settled) return 'private and not paid: $' + owe.owing + ' owing';
    if (!d['Skinner']) return d['Skinning started'] ? 'skinning is not finished' : 'not skinned yet';
    if (!(num(d['Carcass weight (lb)']) > 0)) return 'no carcass weight';
    return '';
  }
  const smConf = d => String(d['MassWildlife confirmation'] || d['Tribal tag'] || '').trim() || 'no confirmation number';
  const smLugList = t => String(t || '').split(/[^0-9]+/).filter(Boolean).map(x => parseInt(x, 10)).filter(k => k >= 1);
  /* The next empty lug that nobody in this batch has been given. */
  function smNextLug(skipBand) {
    const max = Number(S().lugs) || 24, taken = [];
    Object.keys(sm.rows).forEach(b => { if (b !== skipBand && sm.picked.indexOf(b) >= 0) smLugList(sm.rows[b].lugs).forEach(k => taken.push(k)); });
    for (let k = 1; k <= max; k++) if (!lugHolderD(k, '') && taken.indexOf(k) < 0) return k;
    return 0;
  }
  function smPick(b, on) {
    const d = deerList().filter(x => band(x.Band) === b).pop();
    if (!d) return;
    sm.picked = sm.picked.filter(x => x !== b);
    if (!on) return;
    sm.picked.push(b);
    if (!sm.rows[b]) { const mine = lugsOfD(d), k = mine.length ? 0 : smNextLug(b); sm.rows[b] = { ok: false, tag: false, lugs: mine.length ? lugTxt(mine) : (k ? two(k) : '') }; }
  }
  const smTagText = (d, L) => 'Write <b>' + esc(band(d.Band)) + ' / ' + esc(smConf(d)) + '</b> on ' +
    (L.length > 1 ? 'the tags of lugs ' + esc(lugTxt(L).replace(/, ([^,]*)$/, ' and $1')) : 'lug ' + esc(lugTxt(L)) + '’s tag') + ' now';
  function showStartMany(said) {
    if (isViewer()) return showHome();
    lugCss(); v173Css(); pauseScan();
    if (!sm) sm = smNew();
    if (sm.results) return smResults();
    const hanging = deerList().filter(d => d.Status === 'Hanging' && d.Type !== 'Cold storage').sort((a, b) => sortKey(a) - sortKey(b));
    sm.picked = sm.picked.filter(b => hanging.some(d => band(d.Band) === b && !startBlock(d)));
    const picked = sm.picked.map(b => hanging.find(d => band(d.Band) === b));
    const n = picked.length, word = 'Start ' + n + ' deer';
    const row = d => { const b = band(d.Band), why = startBlock(d), about = '<b>' + esc(d['Hunter name'] || 'No name') + '</b> · ' + esc(smConf(d)) + ' <span class="status">band ' + esc(b) + ' · ' + esc(d.Type || '') + ' · ' +
        Math.floor(hoursHung(d)) + ' h' + (num(d['Carcass weight (lb)']) > 0 ? ' · ' + esc(d['Carcass weight (lb)']) + ' lb' : '') + (placeOf(d) ? ' · ' + esc(placeOf(d)) : '') + '</span>';
      return why ? '<div class="choice" data-smblocked="' + esc(b) + '" style="opacity:.75"><span style="width:22px;flex:none;font-weight:800;color:var(--bad)">✕</span><span>' + about +
          '<div class="err" style="margin:2px 0 0">Can’t be started: ' + esc(why) + '. <button type="button" class="plain" data-smopen="' + esc(b) + '" style="padding:0">Open its card</button></div></span></div>'
        : '<label class="choice" data-smrow="' + esc(b) + '"><input type="checkbox" data-smpick="' + esc(b) + '"' + (sm.picked.indexOf(b) >= 0 ? ' checked' : '') + '> <span>' + about + '</span></label>'; };
    frame('startmany', 'Start several',
      (said || sm.said ? '<div id="smmsg">' + (said || sm.said) + '</div>' : '<div id="smmsg"></div>') +
      '<p class="status">Tick the deer being broken down together, or scan their bands one after another. Each is saved as its own start, with its own time, lug and Log row.</p>' +
      '<div class="card"><button class="btn" id="smscan">Scan bands</button> <span class="status" id="smcount" style="margin-left:8px">' + n + ' ticked</span></div>' +
      '<div class="card" id="smlist"><b>Hanging, in the order they should go</b>' + (hanging.length ? hanging.map(row).join('') : '<p class="status" id="smnone">Nothing is hanging and waiting to be processed.</p>') + '</div>' +
      (n ? '<div class="card" id="smcrewbox"><b>The breakdown crew, for all ' + n + '</b>' +
          crewPick('bcrew', '<span class="hint">everyone breaking these deer down; they share each deer’s $' + esc(nz(S().breakdownRate, 75)) + ' breakdown rate evenly</span>', sm.crew ? sm.crew.join(', ') : '', { stage: 'breakdown' }) + '</div>' +
        '<div id="smeach">' + picked.map(d => { const b = band(d.Band), r = sm.rows[b], L = smLugList(r.lugs);
          return '<div class="card" data-smdeer="' + esc(b) + '"><b style="font-size:19px">' + esc(smConf(d)) + '</b> · ' + esc(d['Hunter name'] || 'No name') + ' <span class="status">band ' + esc(b) + ' · carcass ' + esc(d['Carcass weight (lb)']) + ' lb</span>' +
            '<label class="choice"><input type="checkbox" data-smok="' + esc(b) + '"' + (r.ok ? ' checked' : '') + '> <span>The confirmation number on the deer’s tag matches: <b>' + esc(smConf(d)) + '</b></span></label>' +
            '<label for="smlug-' + esc(b) + '">Lug <span class="hint">one deer to a lug; the next empty one is offered</span></label>' +
            '<input id="smlug-' + esc(b) + '" data-smlug="' + esc(b) + '" type="text" inputmode="numeric" autocomplete="off" value="' + esc(r.lugs) + '">' +
            '<div class="note warn" data-smtagline="' + esc(b) + '" style="font-size:17px"' + (L.length ? '' : ' hidden') + '>' + (L.length ? smTagText(d, L) : '') + '</div>' +
            '<label class="choice"><input type="checkbox" data-smtag="' + esc(b) + '"' + (r.tag ? ' checked' : '') + '> <span><b>Tag written</b></span></label>' +
            '<div class="err" data-smerr="' + esc(b) + '">' + esc(r.err || '') + '</div></div>'; }).join('') + '</div>' +
        '<div class="err" id="smerr"></div><button class="submit" id="smgo" data-crewfor="bcrew" data-crewbase="' + esc(word) + '">' + esc(word) + '</button>'
        : '<p class="status" id="smhint">Tick at least one deer.</p>'), false, 'pick');
    sm.said = '';
    elOr('smscan').onclick = () => smScan();
    $app.querySelectorAll('[data-smopen]').forEach(x => x.onclick = () => showDeer(x.dataset.smopen));
    $app.querySelectorAll('[data-smpick]').forEach(x => x.onchange = () => { smKeep(); smPick(x.dataset.smpick, x.checked); showStartMany(); });
    $app.querySelectorAll('[data-smok]').forEach(x => x.onchange = () => { sm.rows[x.dataset.smok].ok = x.checked; });
    $app.querySelectorAll('[data-smtag]').forEach(x => x.onchange = () => { sm.rows[x.dataset.smtag].tag = x.checked; });
    $app.querySelectorAll('[data-smlug]').forEach(x => x.oninput = () => { const b = x.dataset.smlug, r = sm.rows[b], d = hanging.find(q => band(q.Band) === b), L = smLugList(x.value);
      r.lugs = x.value; r.tag = false; const tk = $app.querySelector('[data-smtag="' + b + '"]'); if (tk) tk.checked = false;
      const ln = $app.querySelector('[data-smtagline="' + b + '"]'); if (ln) { ln.hidden = !L.length; if (L.length) ln.innerHTML = smTagText(d, L); } });
    if (n) { wireCrew($app); const go = document.getElementById('smgo'); if (go) go.onclick = () => smStart(); }
  }
  // The crew ticked so far, kept before the screen is drawn again.
  function smKeep() { if (sm && document.querySelector('[data-crewbox="bcrew"]')) sm.crew = crewRead('bcrew'); }
  const smRowErr = (b, m) => { if (sm.rows[b]) sm.rows[b].err = m; const e = $app.querySelector('[data-smerr="' + b + '"]'); if (e) { e.textContent = m; if (m) { try { e.scrollIntoView({ block: 'center' }); } catch (x) {} } } };
  async function smStart() {
    if (procCapStop('Start several', () => smStart())) return;   // v179
    const err = m => { const e = document.getElementById('smerr'); if (e) e.textContent = m; };
    const all = deerList(), max = Number(S().lugs) || 24;
    smKeep();
    const crew = sm.crew || [st.staff.number];
    const list = sm.picked.map(b => all.filter(d => band(d.Band) === b).pop()).filter(Boolean).sort((a, b) => sortKey(a) - sortKey(b));
    if (!list.length) return err('Tick the deer to start.');
    const used = {}, jobs = [];
    for (const d of list) {
      const b = band(d.Band), r = sm.rows[b] || {}, bad = m => { smRowErr(b, m); err('Not started yet: see ' + smConf(d) + ', band ' + b + '.'); };
      smRowErr(b, '');
      const why = startBlock(d); if (why) return bad('This deer cannot be started: ' + why + '.');
      if (!r.ok) return bad('Check the confirmation number on the tag, then tick the box. If it doesn’t match, stop and tell a manager.');
      const L = [];
      for (const t of String(r.lugs || '').split(/[^0-9]+/).filter(Boolean)) { const k = parseInt(t, 10);
        if (!(k >= 1 && k <= max)) return bad('There is no lug ' + t + '. The lugs are numbered 1 to ' + max + '.');
        if (L.indexOf(k) < 0) L.push(k); }
      if (!L.length) return bad('Which lug is this deer’s meat going into? Read the number off the side of it.');
      for (const k of L) {
        const h = lugHolderD(k, d.Band); if (h) { stopLocal('lug', b, two(k), lugBusyText(k, h)); return bad(lugBusyText(k, h)); }
        if (used[k]) return bad('Lug ' + two(k) + ' is given to band ' + used[k] + ' in this batch. One deer to a lug.');
      }
      L.forEach(k => { used[k] = b; });
      if (!r.tag) return bad('Write ' + b + ' / ' + smConf(d) + ' on the lug tag, then tick Tag written.');
      jobs.push({ d: d, band: b, lugs: L.sort((x, y) => x - y) });
    }
    /* Priority, asked once for the batch: deer that are ahead of any of these and are not in it. */
    const inBatch = jobs.map(j => j.band), ahead = [];
    jobs.forEach(j => aheadOf(j.d, all).forEach(x => { if (inBatch.indexOf(band(x.Band)) < 0 && ahead.indexOf(x) < 0) ahead.push(x); }));
    if (ahead.length && !window.confirm(ahead.length + ' deer ' + (ahead.length === 1 ? 'is' : 'are') + ' ahead of these in the queue:\n\n' + ahead.slice(0, 4).map(x =>
        '  ' + x.Band + ' — ' + rankName(rankOf(x)) + ', ' + Math.round(hoursHung(x)) + ' h' + (urgentDeer(x) ? ' (near the maximum hold)' : '')).join('\n') +
        (ahead.length > 4 ? '\n  …and ' + (ahead.length - 4) + ' more' : '') + '\n\nStart these ' + jobs.length + ' anyway? This is recorded.')) return err('Start ' + ahead[0].Band + ' first, or confirm the override.');
    if (!st.home.clockedIn && window.confirm('You’re not clocked in. Clock in now and carry on?')) { try { await clockInNow(); } catch (x) { /* carries on without, as a single start may */ } }
    const btn = document.getElementById('smgo'); if (btn) { btn.disabled = true; btn.textContent = 'Starting ' + jobs.length + ' deer…'; }
    const batchId = uid(), me = st.staff.number, at = stamp();
    sm.crewSent = crew.slice();
    sm.results = jobs.map(j => ({ band: j.band, hunter: j.d['Hunter name'] || '', conf: smConf(j.d), lugs: j.lugs, state: 'wait', why: '', stop: null, id: uid(), at: at,
      fields: { band: j.d.Band, processor: me, processorName: st.staff.name, weight: String(j.d['Carcass weight (lb)']), confirmationChecked: true, skinned: true, antimicrobial: true,
        ack: ahead.length > 0, lug: j.lugs[0], lugs: j.lugs, crew: crew, skinner: '', skinnerName: '', unpaidReason: '', tagWritten: true, weigh: true, batch: jobs.length, batchId: batchId } }));
    await smSend(sm.results);
  }
  /* One request a deer, one after another. A refusal's red card waits and is offered beside its deer. */
  async function smSend(items) {
    stopQuiet = true; stopHeld = [];
    try {
      for (const it of items) {
        it.state = 'sending'; if (current === 'startmany') smResults();
        try { await callRaw({ action: 'start', fields: it.fields, at: it.at, clientId: it.id }); it.state = 'ok'; it.why = ''; it.stop = null; startedLocal(it.fields, it.at); }
        catch (e) {
          // v175 (backend 152): already being processed. Theirs: it is started. Somebody else's: said so, with no stop.
          if (e.already) { alreadyLocal(e.already); it.state = e.already.mine ? 'ok' : 'refused'; it.why = alreadyText(e.already); it.stop = null; it.id = uid(); }
          else if (e.fatal) { it.state = 'refused'; it.why = e.message; it.stop = e.stop || null; it.id = uid(); }
          else { it.state = 'unsent'; it.why = e.busy ? 'The server was busy. Nothing was saved for this deer.' : 'No signal. Nothing was saved for this deer yet.'; }
        }
      }
    } finally { stopQuiet = false; stopHeld = []; }
    st.floorDay = isoDate(new Date()); save();
    refresh(true).catch(() => {});
    // v175: one deer, started, and nothing else to read: straight to its processing view.
    const all = (sm && sm.results) || [];
    if (current === 'startmany' && all.length === 1 && all[0].state === 'ok') { const b1 = all[0].band; sm = null; return showDeer(b1, false, 'started'); }
    if (current === 'startmany') smResults();
  }
  function smResults() {
    const R = sm.results || [], ok = R.filter(x => x.state === 'ok').length, busy = R.some(x => x.state === 'sending' || x.state === 'wait'), bad = R.filter(x => x.state === 'refused' || x.state === 'unsent').length;
    const crewTxt = (sm.crewSent || []).map(x => first(staffName(x))).join(', ');
    frame('startmany', 'Start several',
      '<div class="note ' + (busy ? 'warn' : bad ? 'bad' : 'ok') + '" id="smsum" style="font-size:18px"><b>' + (busy ? 'Starting… ' : '') + ok + ' of ' + R.length + ' started</b>' + (crewTxt ? ' · crew: ' + esc(crewTxt) : '') +
        (!busy && bad ? '<br>' + bad + ' not started. The others are saved.' : '') + '</div>' +
      R.map(x => '<div class="card" data-smres="' + esc(x.band) + '" data-smstate="' + x.state + '"><b style="font-size:19px">' + esc(x.conf) + '</b> · ' + esc(x.hunter || 'No name') +
        ' <span class="status">band ' + esc(x.band) + ' · lug' + (x.lugs.length > 1 ? 's ' : ' ') + esc(lugTxt(x.lugs)) + '</span>' +
        (x.state === 'ok' ? '<div class="note ok">✓ Started. In lug' + (x.lugs.length > 1 ? 's ' : ' ') + esc(lugTxt(x.lugs)) + '. Weigh its lug' + (x.lugs.length > 1 ? 's' : '') + ' at the end of breakdown.</div>'
          : x.state === 'refused' ? '<div class="note bad" style="font-size:17px">' + (x.stop ? '<b>STOP. Don’t work around this. Tell a manager now.</b><br>' : '<b>Not started.</b> ') + esc(x.why) + '</div>' +
            (x.stop ? '<button class="btn" data-smget="' + esc(x.band) + '" style="background:var(--bad);color:#fff">Get a manager</button> ' : '') + '<button class="btn ghost" data-smretry="' + esc(x.band) + '">Try again</button>'
          : x.state === 'unsent' ? '<div class="note warn"><b>Not sent.</b> ' + esc(x.why) + '</div><button class="btn" data-smretry="' + esc(x.band) + '">Try again</button>'
          : '<div class="status">' + (x.state === 'sending' ? 'Saving…' : 'Waiting its turn…') + '</div>') + '</div>').join('') +
      (busy ? '' : '<button class="btn" id="smdone" style="width:100%;margin-top:10px">Done</button><button class="btn ghost" id="smmore" style="width:100%;margin-top:8px">Start more deer</button>'), false, 'done');
    const find = b => R.find(x => x.band === b);
    // v175: each deer that started opens its processing view, where Finish is.
    $app.querySelectorAll('[data-smres][data-smstate="ok"]').forEach(c => { const o = document.createElement('button'); o.className = 'btn ghost'; o.dataset.smopen = c.dataset.smres;
      o.textContent = 'Open it'; o.onclick = () => { sm = null; showDeer(c.dataset.smres, false, 'started'); }; c.appendChild(o); });
    $app.querySelectorAll('[data-smget]').forEach(b => b.onclick = () => { const x = find(b.dataset.smget); if (x && x.stop) stopShow(x.stop); });
    $app.querySelectorAll('[data-smretry]').forEach(b => b.onclick = () => { const x = find(b.dataset.smretry); if (x) smSend([x]); });
    const dn = document.getElementById('smdone'); if (dn) dn.onclick = () => { sm = null; showBoard(); };
    const mr = document.getElementById('smmore'); if (mr) mr.onclick = () => { sm = null; showStartMany(); };
  }
  /* Bands scanned one after another: the tally's camera and reader. A band is ticked once. */
  let smSaid = { band: '', at: 0 };
  function smTake(text, typed) {
    if (!sm) sm = smNew();
    const raw = String(text || '').trim(), m = raw.match(/[#&]d=([^&]+)/);
    const say = (h, cls) => { const el = document.getElementById('smsmsg'); if (el) el.innerHTML = '<div class="note' + (cls ? ' ' + cls : '') + '" id="smssaid">' + h + '</div>'; sm.said = '<div class="note' + (cls ? ' ' + cls : '') + '">' + h + '</div>'; };
    if (!typed && !m) { say('That QR code isn’t a Home Ground band.', 'warn'); return 'notband'; }
    let b = m ? m[1] : raw; try { b = decodeURIComponent(b); } catch (e) { /* as it is */ }
    b = band(b);
    if (!b) return 'none';
    const again = smSaid.band === b && Date.now() - smSaid.at < 4000;
    smSaid = { band: b, at: Date.now() };
    if (!typed && /[#&]r=1/.test(raw)) { if (!again) say('<b>' + esc(b) + '</b>: that is the antler band. Scan the band on the carcass.', 'warn'); return 'antler'; }
    const d = deerList().filter(x => band(x.Band) === b).pop();
    if (!d) { if (!again) { say('<b>' + esc(b) + '</b> is not a deer the app has.', 'bad'); stopLocal('scan', b, '', 'Band ' + b + ' is not a deer the app has. It may be one digit off, released over a week ago, or never checked in.'); } return 'unknown'; }
    if (sm.picked.indexOf(b) >= 0) { if (!again) say('<b>' + esc(b) + '</b> is already ticked.', ''); return 'dup'; }
    const why = startBlock(d);
    if (why) { if (!again) say('<b>' + esc(b) + '</b> · ' + esc(d['Hunter name'] || '') + ' can’t be started: ' + esc(why) + '.', 'bad'); return 'blocked'; }
    smPick(b, true);
    try { if (navigator.vibrate) navigator.vibrate(60); } catch (e) {}
    try { if (scanAudio) { const o = scanAudio.createOscillator(), g = scanAudio.createGain(); o.frequency.value = 1320; g.gain.value = 0.08;
      o.connect(g); g.connect(scanAudio.destination); o.start(); o.stop(scanAudio.currentTime + 0.09); } } catch (e) {}
    say('<b>' + esc(b) + '</b> ticked · ' + esc(d['Hunter name'] || '') + ' ✓', 'ok');
    const c = document.getElementById('smscount'); if (c) c.textContent = sm.picked.length;
    return 'new';
  }
  window.__hgStartScan = (text, typed) => smTake(text, typed);   // so a test can scan without a camera
  async function smScan() {
    smKeep(); pauseScan();
    const gen = ++scanGen, gone = () => gen !== scanGen || current !== 'startmany';
    if (!scanAudio) { try { const AC = window.AudioContext || window.webkitAudioContext; if (AC) scanAudio = new AC(); } catch (e) { scanAudio = null; } }
    try { if (scanAudio && scanAudio.state === 'suspended') scanAudio.resume(); } catch (e) {}
    frame('startmany', 'Start several · scan',
      '<div class="card" style="padding:10px"><div style="position:relative;border-radius:12px;overflow:hidden;background:#000;height:34vh;height:34svh;min-height:200px">' +
      '<video id="smsv" playsinline muted autoplay style="width:100%;height:100%;object-fit:cover;display:block"></video>' +
      '<div style="position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);width:60%;aspect-ratio:1;max-height:88%;border:3px solid rgba(255,255,255,.9);border-radius:10px;box-shadow:0 0 0 2000px rgba(0,0,0,.28);pointer-events:none"></div></div>' +
      '<div id="smsmsg" style="min-height:44px;margin-top:6px"><p class="status center" style="margin:0">Scan the band on each carcass being started. The camera stays on.</p></div>' +
      '<div style="display:flex;gap:6px;margin-top:6px"><input id="smsb" type="text" placeholder="Or type a band number" aria-label="Band number" autocapitalize="characters" autocorrect="off" autocomplete="off" spellcheck="false" inputmode="numeric" enterkeyhint="done" style="flex:1;margin:0">' +
        '<button class="btn" id="smsadd" style="margin:0">Tick it</button></div></div>' +
      '<div class="card"><b>Ticked: <span id="smscount">' + sm.picked.length + '</span></b></div>' +
      '<button class="submit" id="smsdone">Done scanning</button>', false, 'scan');
    const add = () => { const i = document.getElementById('smsb'), v = i.value.trim(); if (!v) return; smTake(v, true); i.value = ''; };
    elOr('smsadd').onclick = add;
    document.getElementById('smsb').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); add(); } });
    elOr('smsdone').onclick = () => { pauseScan(); showStartMany(); };
    const msg = h => { const el = document.getElementById('smsmsg'); if (el) el.innerHTML = h; };
    if (!window.HGScanDecode) { msg('<div class="note warn">The band reader is not on this phone yet. Type each band number below.</div>'); return; }
    window.HGScanDecode.ready().catch(() => {});
    const state = await cameraState();
    if (gone()) return;
    if (state === 'denied' && !streamLive()) { msg('<div class="note warn" id="smsnocam">The camera is not allowed on this phone. Type each band number below.</div>'); return; }
    try { await openCamera(); }
    catch (e) { msg('<div class="note warn" id="smsnocam">The camera did not start on this device. Type each band number below.</div>'); return; }
    if (gone()) return;
    const v = document.getElementById('smsv');
    v.srcObject = scanStream; await v.play().catch(() => {});
    if (gone()) return;
    let busy = false;
    const tick = async () => {
      scanLoop = null;
      if (gone() || !streamLive() || !document.getElementById('smsv')) return;
      const t0 = Date.now();
      if (!busy && v.readyState >= 2 && v.videoWidth) {
        busy = true;
        try { const r = await window.HGScanDecode.frame(v, 0.7); if (r.text && !gone()) smTake(r.text, false); } catch (e) { /* the next frame tries again */ }
        busy = false;
      }
      scanLoop = setTimeout(tick, Math.max(10, 83 - (Date.now() - t0)));
    };
    tick();
  }

  /* ---------- v173: places to confirm ----------
     A manager's one-time cleanup of what the old guess left behind. The tile is on Home only while
     something is listed; "Leave these for the next tally" takes it off this device. */
  // v174: and finished deer whose yield is outside what one deer gives, each to be looked at once.
  const yieldsOwed = () => (isMgr() ? ((st.home || {}).yieldOdd || []) : []);
  function placesTile() {
    if (!isMgr()) return '';
    const k = st.placesLater ? 0 : placesOwed().length, y = yieldsOwed().length;
    return k + y ? big('places', 'Places to confirm (' + (k + y) + ')', y && k ? 'Places that were a guess, and yields to check · once each' : y ? 'Yields outside what one deer gives · check each once'
      : 'Deer whose place was a guess · one tap each, once', 'alt') : '';
  }
  function showPlaces(said) {
    const list = placesOwed().sort((a, b) => String(a.Band).localeCompare(String(b.Band)));
    const btn = (attr, label, ghost) => '<button class="btn' + (ghost ? ' ghost' : '') + '" ' + attr + ' style="margin:4px 6px 0 0">' + esc(label) + '</button>';
    const head = d => '<b>' + esc(confOrBand(d)) + '</b> · ' + esc(d['Hunter name'] || 'No name') + ' <span class="status">band ' + esc(band(d.Band)) + ' · ' + esc(d.Type || '') + '</span>';
    frame('places', 'Places to confirm',
      (said ? '<div class="note ok" id="plsaid">' + esc(said) + '</div>' : '') +
      '<p class="status">The app used to guess where a carcass was: a skinned deer nobody had moved was shown in MHU-2, and a deer stayed in its unit after it was broken down into lugs. It no longer guesses. Say where each of these is, once. Each tap is saved with your name.</p>' +
      (list.length ? list.map(d => '<div class="card" data-pl="' + esc(band(d.Band)) + '" data-plkind="' + (placeGuess(d) ? 'guess' : 'stale') + '">' + head(d) +
          (placeGuess(d)
            ? '<div class="status">Skinned' + (d['Skinned at'] ? ' ' + esc(when(d['Skinned at'])) : '') + (d['Skinner name'] ? ' by ' + esc(d['Skinner name']) : '') +
              '. No place was ever recorded; the app showed it in MHU-2 on a guess.</div><div><b>Where is it hanging?</b></div>' +
              ['MHU-2', 'MHU-1', 'Cooler'].map(p => btn('data-plset="' + p + '"', p)).join('')
            : '<div class="status">Being processed since ' + esc(when(d['Processing started'])) + (d.Butcher ? ' (' + esc(d.Butcher) + ')' : '') + ', lugs ' + esc(lugTxt(lugsOfD(d))) +
              ', and still recorded in ' + esc(d.Location) + (d['Moved at'] ? ' since ' + esc(when(d['Moved at'])) : '') + '.</div>' +
              btn('data-ploff="1"', 'Broken down: it is in lugs') + btn('data-plset="' + esc(d.Location) + '"', 'Still hanging in ' + d.Location, true)) +
          '</div>').join('') +
          '<button class="btn ghost" id="pllater" style="width:100%;margin-top:10px">Leave these for the next tally</button>'
        : '<div class="note ok" id="plnone"><b>' + (yieldsOwed().length ? 'No place to confirm.' : 'Nothing to confirm.') + '</b> Every open deer has a recorded place, or is in lugs.</div>') +
      /* v174 (backend 151): deer already on the record whose packaged pounds are over 55% or under
         15% of the carcass. Each is looked at once: the manager says what he found, and it leaves. */
      (yl => yl.length ? '<h2 style="margin-top:22px">Yields to check</h2><p class="status">Packaged pounds over ' + esc((S().yieldStop || [15, 55])[1]) + '% or under ' + esc((S().yieldStop || [15, 55])[0]) +
        '% of the carcass weight. Look at each once and say what you found: two lugs combined, a lug missing, a weight typed wrong.</p>' +
        yl.map(x => '<div class="card" data-yl="' + esc(x.band) + '"><b>' + esc(x.hunter || 'No name') + '</b> <span class="status">band ' + esc(x.band) + ' · ' + esc(x.type || '') + ' · ' + esc(String(x.status || '').toLowerCase()) + ' · finished ' + esc(when(x.finished)) + '</span>' +
          '<div class="note bad"><b>Yield ' + esc(x.pct) + '%</b>: ' + esc(x.lb) + ' lb packaged from a ' + esc(x.carcass) + ' lb carcass. ' + (x.high ? 'More meat than one deer gives: were two lugs combined?' : 'Much less than one deer gives: is a lug missing?') + '</div>' +
          '<label for="yl-' + esc(x.band) + '">What did you find?</label><input id="yl-' + esc(x.band) + '" type="text" maxlength="200" autocomplete="off"><div class="err" data-ylerr></div>' +
          '<button class="btn" data-ylok="' + esc(x.band) + '" style="margin-top:8px">Checked</button> <button class="btn ghost" data-ylopen="' + esc(x.band) + '" style="margin-top:8px">Open the deer</button></div>').join('') : '')(yieldsOwed()));
    $app.querySelectorAll('[data-yl]').forEach(card => {
      const b = card.dataset.yl;
      qsOr(card, '[data-ylopen]').onclick = () => showDeer(b);
      qsOr(card, '[data-ylok]').onclick = () => {
        const why = String(card.querySelector('input').value || '').trim();
        if (!why) { card.querySelector('[data-ylerr]').textContent = 'Say what you found. The note is the record.'; return; }
        queue('yieldchecked', { band: b, reason: why }, 'Yield checked ' + b);
        st.home.yieldOdd = (st.home.yieldOdd || []).filter(x => x.band !== b); save();
        showPlaces('Band ' + b + ': yield checked, with your note.');
      };
    });
    $app.querySelectorAll('[data-pl]').forEach(card => {
      const b = card.dataset.pl;
      card.querySelectorAll('[data-plset]').forEach(x => x.onclick = () => roomAsk(x.dataset.plset, b, okd => {   // v177: asks when the place is full; never refused
        queue('move', Object.assign({ band: b, to: x.dataset.plset, found: true, reason: 'Places to confirm' }, okd ? { overOk: true } : {}), 'Place of ' + b + ': ' + x.dataset.plset);
        showPlaces('Band ' + b + ' is recorded in ' + x.dataset.plset + '.');
      }));
      card.querySelectorAll('[data-ploff]').forEach(x => x.onclick = () => {
        queue('offrail', { band: b, reason: 'Places to confirm' }, 'Off the rail ' + b);
        showPlaces('Band ' + b + ' is off the rail, in lugs.');
      });
    });
    const later = document.getElementById('pllater');
    if (later) later.onclick = () => { st.placesLater = isoDate(new Date()); save(); showHome('Left for the next tally. The Deer tally lists every deer with no place recorded.'); };
  }
  /* ---------- v175 (backend 152; Joe's eight-part brief of 5 December 2026) ---------- */
  const clockPM = hm => { const p = String(hm || '').split(':').map(Number); return String(hm || '').indexOf(':') > 0 && isFinite(p[0]) ? (p[0] % 12 || 12) + ':' + pad(p[1] || 0) + (p[0] >= 12 ? ' PM' : ' AM') : ''; };
  const usDate = iso => { const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})$/); return m ? Number(m[2]) + '/' + Number(m[3]) + '/' + m[1] : String(iso || ''); };
  const feetTxt = v => Math.round(Number(v) || 0).toLocaleString('en-US');

  /* ---------- v176 (backend 153; Joe's nine-part brief of 5 December 2026) ---------- */

  /* --- Done breaking down ---
     The lug weights landing is the end of breakdown. It is written onto the deer this phone holds,
     so the card says "In lugs: ready to grind" before the next Home answer comes back. */
  function weighedLocal(f, at) {
    const b = band((f || {}).band), W = (f || {}).weights || {}; if (!b || !st.home) return;
    const e = emptyLug();
    (st.home.deer || []).forEach(d => {
      if (band(d.Band) !== b || d.Status !== 'Processing') return;
      const L = lugsOfD(d), was = lugWeightsD(d), w = {};
      L.forEach(k => { const g = num(W[k] !== undefined ? W[k] : W[('0' + k).slice(-2)]); w[k] = g > 0 ? g : was[k]; });
      if (!L.length || L.some(k => !(w[k] > 0))) return;
      d['Lug weights (gross lb)'] = L.map(k => ('0' + k).slice(-2) + ': ' + Number(w[k]).toFixed(1) + ' (' + (Math.round(Math.max(0, w[k] - e) * 10) / 10).toFixed(1) + ' net)').join(', ');
      d['Net venison (lb)'] = Math.round(L.reduce((t, k) => t + Math.max(0, w[k] - e), 0) * 10) / 10;
      if (!d['Breakdown finished']) { d['Breakdown finished'] = at || ''; d['Breakdown finished by'] = st.staff.number + ' ' + st.staff.name; }
    });
    save();
  }
  let nextUpFor = '';   // the band whose "Nice work. Next up:" card is showing
  /* The next deer in the queue: a Skin first deer still to skin, then the board's own order. */
  const nextDeerUp = except => deerList().filter(x => x.Status === 'Hanging' && x.Type !== 'Cold storage' && band(x.Band) !== except).sort((a, b) => queueKey(a) - queueKey(b))[0] || null;
  function nextUpHtml(d, show) {
    if (!show || !d || isViewer()) return '';
    const up = nextDeerUp(band(d.Band));
    return '<div class="card" id="nextupcard" style="border-left:5px solid var(--green)"><b style="font-size:20px">Nice work. Next up:</b>' +
      (up ? '<div style="font-size:18px;margin:6px 0 2px" data-nuband="' + esc(band(up.Band)) + '"><b>' + esc(up['Hunter name'] || up.Band) + '</b> · band ' + esc(band(up.Band)) + ' ' + skinFirstTag(up) + '</div>' +
          '<p class="status" style="margin:0 0 8px">' + (up['Skinner'] ? 'Skinned: ready to process' : 'To skin') + ' · ' + esc(placeWord(up)) + ' · ' + esc(rankName(rankOf(up))) + ' · ' + Math.round(hoursHung(up)) + ' h hung</p>' +
          '<button class="btn" id="nuopen" data-next="' + esc(up.Band) + '">Open it</button> '
        : '<p class="status" style="margin:6px 0 8px">Nothing is waiting to be skinned or processed.</p>') +
      '<button class="btn ghost" id="nuboard">Back to the board</button></div>';
  }
  function nextUpWire() {
    const o = document.getElementById('nuopen'), bk = document.getElementById('nuboard');
    if (o) o.onclick = () => { nextUpFor = ''; showDeer(o.dataset.next); };
    if (bk) bk.onclick = () => { nextUpFor = ''; showBoard(); };
  }

  /* --- Skin first (v176) ---
     A deer that cannot wait skin-on in the cooler. An optional tick at check-in, with an optional
     reason; a manager sets or clears it in Correct the record. */
  const SKF_HELP = 'For mange or heavy hair loss, a destroyed or badly damaged back end (remove it, then skin), heavy contamination, or anything else that shouldn’t hang with its hide on.';
  const SKF_PICKS = ['Mange', 'Damaged back end', 'Other'];
  const skfHtml = () => '<label class="choice" id="skfbox" style="margin-top:10px"><input id="skf" type="checkbox"> <span><b>Skin first:</b> this deer can’t wait skin-on in the cooler</span></label>' +
    '<p class="status" style="margin:2px 0 6px">' + SKF_HELP + '</p>' +
    '<div id="skfwhybox" hidden><label for="skfwhy">Why? <span class="hint">optional</span></label>' +
    '<div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:6px">' + SKF_PICKS.map(x => '<button type="button" class="btn ghost" data-skfpick="' + x + '" style="margin:0">' + x + '</button>').join('') + '</div>' +
    '<input id="skfwhy" type="text" maxlength="120" autocomplete="off" placeholder="Mange, damaged back end, or say what"></div>';
  const skfRead = () => { const on = !!(document.getElementById('skf') || {}).checked, w = document.getElementById('skfwhy'); return { on: on, why: on && w ? w.value.trim() : '' }; };
  function skfSet(on, why) {
    const sk = document.getElementById('skf'), wb = document.getElementById('skfwhybox'), wi = document.getElementById('skfwhy');
    if (!sk) return;
    sk.checked = !!on; if (wb) wb.hidden = !on; if (wi) wi.value = on ? (why || '') : '';
  }
  function skfWire() {
    const sk = document.getElementById('skf'), wb = document.getElementById('skfwhybox'), wi = document.getElementById('skfwhy');
    if (sk) sk.onchange = () => { if (wb) wb.hidden = !sk.checked; };
    document.querySelectorAll('[data-skfpick]').forEach(b => b.onclick = () => { if (!wi) return;
      if (b.dataset.skfpick === 'Other') { wi.value = 'Other: '; wi.focus(); } else wi.value = b.dataset.skfpick; });
    // v176: the "No email on file" note goes once an email is typed.
    const hem = document.getElementById('hem'), ne = document.getElementById('noemail');
    if (hem && ne) hem.addEventListener('input', () => { if (hem.value.trim()) ne.hidden = true; });
  }
  const skfEditHtml = d => { const yes = d['Skin first'] === 'Yes';
    return '<div class="grid2"><div><label for="e_skinFirst">Skin first <span class="hint">can’t wait skin-on in the cooler</span></label><select id="e_skinFirst"><option value=""' + (yes ? '' : ' selected') + '>No</option><option value="Yes"' + (yes ? ' selected' : '') + '>Yes</option></select></div>' +
      '<div><label for="e_skinFirstReason">Why <span class="hint">mange, damaged back end, other</span></label><input id="e_skinFirstReason" type="text" maxlength="120" autocomplete="off" value="' + esc(d['Skin first reason'] || '') + '"></div></div>'; };
  // The quick check-in: a tick on each deer's row, and the reason once it is ticked.
  const qSkfHtml = (x, i) => '<label class="choice" style="margin-top:8px"><input type="checkbox" data-qskf="' + i + '"' + (x.skf ? ' checked' : '') + '> <span><b>Skin first:</b> this deer can’t wait skin-on in the cooler</span></label>' +
    (x.skf ? '<p class="status" style="margin:2px 0 4px">' + SKF_HELP + '</p><input type="text" data-qskfwhy="' + i + '" maxlength="120" autocomplete="off" value="' + esc(x.skfwhy || '') + '" placeholder="Why? Mange, damaged back end, or say what (optional)">' : '');
  function qSkfWire(box) {
    box.querySelectorAll('[data-qskf]').forEach(c => c.onchange = () => { const x = qd.deer[+c.dataset.qskf]; if (!x) return; x.skf = c.checked; if (!c.checked) x.skfwhy = ''; showQuick(); });
    box.querySelectorAll('[data-qskfwhy]').forEach(c => c.oninput = () => { const x = qd.deer[+c.dataset.qskfwhy]; if (x) x.skfwhy = c.value; });
    const qe = document.getElementById('qemail'); if (qe) qe.oninput = () => { qd.email = qe.value.trim(); };
  }
  /* The band of a Skin first deer: where the logo was, a solid star over SKIN FIRST, white on a
     solid black block the size of the logo. An SVG, so it prints solid like the type block. */
  function skinFirstBlock() {
    const pts = [];
    for (let k = 0; k < 10; k++) { const a = (-90 + 36 * k) * Math.PI / 180, r = k % 2 ? 27 : 68; pts.push((99.5 + r * Math.cos(a)).toFixed(1) + ',' + (78 + r * Math.sin(a)).toFixed(1)); }
    return '<svg class="bl bsf" data-skinfirstband xmlns="http://www.w3.org/2000/svg" viewBox="0 0 199 193" role="img" aria-label="SKIN FIRST"><rect x="0" y="0" width="199" height="193" fill="#000"/>' +
      '<polygon points="' + pts.join(' ') + '" fill="#fff"/>' +
      '<text x="99.5" y="172" text-anchor="middle" font-family="Arial,Helvetica,sans-serif" font-weight="900" font-size="30" fill="#fff" textLength="176" lengthAdjust="spacingAndGlyphs">SKIN FIRST</text></svg>';
  }

  /* --- the skull trailer check (v176, backend 153; Front desk) ---
     st.skull is this person's check for today: { id, by, scans: [{ band, at, typed, sent, result,
     why, who }] }. Scans are kept on the phone and sent as they are made; the backend says which
     are skulls we hold ("seen") and which nobody expected. Nothing is ever marked picked up
     without a tap. */
  const skullDay = () => isoDate(new Date()).replace(/-/g, '');
  const skullMine = () => { const t = st.skull; return t && t.by === st.number && String(t.id).slice(1, 9) === skullDay() ? t : null; };
  const skullNew = () => { const d = new Date(); st.skull = { id: 'K' + skullDay() + '-' + two(d.getHours()) + two(d.getMinutes()) + '-' + Math.random().toString(36).slice(2, 6), by: st.number, scans: [] }; save(); return st.skull; };
  let skullAt = { k: 'start' }, skullView = null, skullSending = false, skullSaid = { band: '', at: 0 }, skullTimer = null, skullNote = '';
  function skullsGo() { if (current === 'skulls' && skullAt.k !== 'start') return; showSkulls(); }
  const skullDeskHtml = () => { const k = (st.home || {}).skulls || null;
    return '<div class="card" id="skulldesk"><b>Skulls and antlers</b><div class="status">' +
      (k ? '<span data-skheld>' + k.held + '</span> being held for hunters' + (k.forfeited ? ' · <b>' + k.forfeited + ' forfeited: OK to discard</b>' : '') + (k.notFound ? ' · <b>' + k.notFound + ' not found</b>' : '') + '. ' : '') +
      'Scan the antler band on every skull in the trailer, new ones included.</div>' +
      '<div class="deskrow"><button class="btn alt" data-go2="skulls">Skull trailer check</button></div></div>'; };
  async function skullSend() {
    const t = skullMine(); if (!t) return true;
    if (skullSending) return false;
    const un = t.scans.filter(x => !x.sent); if (!un.length) return true;
    skullSending = true;
    try {
      const out = await call({ action: 'skullscan', session: t.id, scans: un.map(x => ({ band: x.band, at: x.at, typed: !!x.typed })) });
      ((out && out.scans) || []).forEach(r => { const x = t.scans.find(y => y.band === r.band); if (x) { x.result = r.result; x.why = r.why || ''; if (r.hunter) x.who = r.hunter; } });
      un.forEach(x => { x.sent = true; }); save();
      return true;
    } catch (e) { return false; }
    finally { skullSending = false; skullList(); }
  }
  /* What this phone can say about a band before the server answers. */
  function skullKnows(b) {
    const d = deerList().filter(x => band(x.Band) === b).pop();
    if (!d) return { ok: false, who: '', why: 'not a deer this phone has; the server will say' };
    const held = d['Skull kept'] === 'Yes' && d.Type !== 'Cold storage' && !!d['Skinner'] && !d['Skull picked up'] && !d['Skull discarded'];
    return { ok: held, who: d['Hunter name'] || '', why: held ? '' : d['Skull kept'] !== 'Yes' ? 'not marked to keep the skull' : d['Skull picked up'] ? 'the book says picked up' : d['Skull discarded'] ? 'the book says discarded' : 'not recorded as skinned' };
  }
  /* One band, from the camera or the box. An antler band or a carcass band: both carry the deer's number. */
  function skullTake(text, typed) {
    const t = skullMine(); if (!t) return 'none';
    const raw = String(text || '').trim(), m = raw.match(/[#&]d=([^&]+)/);
    const say = (h, cls) => { const el = document.getElementById('skmsg'); if (el) el.innerHTML = '<div class="note' + (cls ? ' ' + cls : '') + '" id="sksaid">' + h + '</div>'; };
    if (!typed && !m) { say('That QR code isn’t a Home Ground band.', 'warn'); return 'notband'; }
    let b = m ? m[1] : raw; try { b = decodeURIComponent(b); } catch (e) {}
    b = band(b);
    if (!b) return 'none';
    const again = skullSaid.band === b && Date.now() - skullSaid.at < 4000;
    if (t.scans.some(x => x.band === b)) { if (!again) say('<b>' + esc(b) + '</b> already scanned.', ''); skullSaid = { band: b, at: Date.now() }; return 'dup'; }
    t.scans.push({ band: b, at: stamp(), typed: !!typed, sent: false }); save();
    skullSaid = { band: b, at: Date.now() };
    try { if (navigator.vibrate) navigator.vibrate(60); } catch (e) {}
    try { if (scanAudio) { const o = scanAudio.createOscillator(), g = scanAudio.createGain(); o.frequency.value = 1320; g.gain.value = 0.08;
      o.connect(g); g.connect(scanAudio.destination); o.start(); o.stop(scanAudio.currentTime + 0.09); } } catch (e) {}
    const k = skullKnows(b);
    say('<b>' + esc(b) + '</b> scanned' + (k.who ? ' · ' + esc(k.who) : '') + (k.ok ? ' ✓' : ' · ⚠ ' + esc(k.why)), k.ok ? 'ok' : 'warn');
    skullList(); skullSend();
    return 'new';
  }
  window.__hgSkullScan = (text, typed) => skullTake(text, typed);   // so a test can scan without a camera
  function skullList() {
    const el = document.getElementById('sklist'), t = skullMine(); if (!el || !t) return;
    const list = t.scans.slice().reverse();
    const cnt = document.getElementById('skcount'); if (cnt) cnt.textContent = list.length;
    el.innerHTML = list.length ? list.map(x => { const k0 = skullKnows(x.band), k = x.result ? { ok: x.result === 'seen', who: x.who || k0.who, why: x.why || 'not expected' } : k0;
      return '<div class="tlyrow" data-sk="' + esc(x.band) + '" data-skok="' + (k.ok ? '1' : '0') + '"><span class="tlymark" style="color:' + (k.ok ? 'var(--green)' : 'var(--bad,#B3261E)') + '">' + (k.ok ? '✓' : '⚠') + '</span><div><b>' + esc(x.band) + '</b>' +
        (k.who ? ' ' + esc(k.who) : '') + (k.ok ? '' : '<div class="status">' + esc(k.why) + (x.typed ? ' · typed by hand' : '') + '</div>') + '</div></div>'; }).join('')
      : '<p class="status">Nothing scanned yet.</p>';
    const sy = document.getElementById('sksync'); if (sy) { const un = t.scans.filter(x => !x.sent).length; sy.textContent = un ? un + ' not sent yet · kept on this phone, sent when there is signal' : 'All scans saved.'; sy.dataset.unsent = un; }
  }
  const skState = x => x.forfeited ? 'forfeited' : x.notFound ? 'notfound' : x.firstText ? 'texted' : !x.lastSeen ? 'unseen' : x.canText ? 'ready' : 'cant';
  function skullRowHtml(x, mgr) {
    return '<div class="trow" data-skrow="' + esc(x.band) + '" data-skstate="' + skState(x) + '" style="display:block"><b>' + esc(x.band) + '</b> ' + esc(x.hunter || 'no name') +
      (x.points ? ' · ' + esc(x.points) + ' points' : '') + ' <span class="status">in ' + esc(x.intake) + '</span>' +
      (x.forfeited ? ' <span class="tag red">FORFEITED</span>' : '') + (x.notFound ? ' <span class="tag red">CAN’T FIND</span>' : '') +
      '<div class="status">' + (x.lastSeen ? 'Last seen in the trailer ' + esc(when(x.lastSeen)) : 'Not seen in a trailer check yet') + ' · ' +
      (x.firstText ? 'pickup text sent ' + esc(when(x.firstText)) + ', collect by <b>' + esc(x.pickupBy) + '</b>' + (x.reminder ? ' · reminder ' + esc(when(String(x.reminder).replace(/^Failed /, ''))) : '')
        : x.canText ? 'not texted yet' : 'cannot be texted: ' + esc(x.cantWhy)) +
      (x.lastTexted ? ' · <span data-sklast>last texted ' + esc(when(x.lastTexted)) + '</span>' : '') + '</div>' +
      '<div style="margin-top:6px"><button class="btn ghost" data-skpick="' + esc(x.band) + '" style="margin:0 6px 0 0">Picked up</button>' +
      (x.notFound ? '<button class="btn ghost" data-skfound="' + esc(x.band) + '" style="margin:0 6px 0 0">Found it</button>' : '') +
      (x.forfeited && mgr ? '<button class="btn" data-skdiscard="' + esc(x.band) + '" style="margin:0">Confirm discarded</button>' : '') + '</div></div>';
  }
  async function showSkulls(note) {
    v173Css(); pauseScan();
    if (!atDoor()) return showHome();
    skullAt = { k: 'start' };
    if (note !== undefined) skullNote = note || '';
    frame('skulls', 'Skull trailer check', '<div id="skbox"><p class="status">Loading…</p></div>', false, 'start');
    try { skullView = await call({ action: 'skulls' }); }
    catch (e) { const b = document.getElementById('skbox'); if (b && current === 'skulls') b.innerHTML = '<div class="note bad">' + esc(e.offline ? 'The skull list needs signal.' : e.message) + '</div>'; return; }
    if (current !== 'skulls' || skullAt.k !== 'start') return;
    skullDraw();
  }
  function skullDraw() {
    const box = document.getElementById('skbox'), v = skullView || { held: [], unexpected: [] }, mgr = isMgr(), t = skullMine();
    if (!box) return;
    const held = v.held || [], forf = held.filter(x => x.forfeited), live = held.filter(x => !x.forfeited);
    const ready = live.filter(x => skState(x) === 'ready'), cant = live.filter(x => skState(x) === 'cant'), unseen = live.filter(x => skState(x) === 'unseen');
    box.innerHTML = (skullNote ? '<div class="note ok" id="sknote">' + skullNote + '</div>' : '') + '<div class="err" id="skerr"></div>' +
      '<p class="status">Scan the antler band on every skull in the trailer, including new ones going in. The app then lists what it saw, what it expected and did not see, and what it did not expect. Nothing is marked picked up without a tap.</p>' +
      '<button class="submit" id="skstart">' + (t && t.scans.length ? 'Carry on with this check (' + t.scans.length + ' scanned)' : 'Start a check') + '</button>' +
      (v.lastCheck ? '<div class="status" style="margin:6px 2px" id="sklastcheck">Last check ' + esc(when(v.lastCheck.at)) + ' by ' + esc(String(v.lastCheck.by).replace(/^\S+\s+/, '')) + ': ' + esc(v.lastCheck.what) + '.</div>' : '') +
      '<div class="card" id="sktextcard"><b>Pickup texts</b>' +
      (ready.length ? '<div class="status" data-skready>Still in the trailer and not texted yet: ' + ready.map(x => '<b>' + esc(x.hunter || x.band) + '</b> (' + esc(x.band) + ')').join(', ') +
          '. The first text gives ' + esc(v.days || 7) + ' days to collect; one reminder goes on day ' + esc(v.remindDay || 5) + '.</div>'
        : '<div class="status" data-sknoready>Nobody is waiting for a first text.</div>') +
      (cant.length ? '<div class="status" data-skcant>Cannot be texted: ' + cant.map(x => esc(x.hunter || x.band) + ' (' + esc(x.cantWhy) + ')').join(', ') + '. Ring them.</div>' : '') +
      (unseen.length ? '<div class="status" data-skunseen>' + unseen.length + ' not seen in a check yet: no text until ' + (unseen.length === 1 ? 'it is' : 'they are') + ' scanned in the trailer.</div>' : '') +
      (mgr ? '<button class="btn" id="sktexts" style="margin-top:8px"' + (ready.length ? '' : ' disabled') + '>Send pickup texts (' + ready.length + ')</button>'
        : (ready.length ? '<div class="status" data-skmgr>A manager sends the pickup texts.</div>' : '')) + '</div>' +
      (forf.length ? '<div class="card" id="skforf"><b>Forfeited: OK to discard (' + forf.length + ')</b><div class="status">Past the pickup day. A manager confirms each one as it is discarded. One collected before then is simply marked picked up.</div>' +
        forf.map(x => skullRowHtml(x, mgr)).join('') + '</div>' : '') +
      '<div class="card" id="skheld"><b>Held for hunters (' + live.length + ')</b>' + (live.length ? live.map(x => skullRowHtml(x, mgr)).join('') : '<p class="status">No skulls are being held.</p>') + '</div>' +
      ((v.unexpected || []).length ? '<div class="card" id="skunexp"><b>Scanned but not expected (' + v.unexpected.length + ')</b><div class="status">For a manager to look at.</div>' +
        v.unexpected.map(u => '<div class="trow" data-skunexp="' + esc(u.band) + '" style="display:block"><b>' + esc(u.band) + '</b> <span class="status">' + esc(when(u.at)) + '</span><div class="status">' + esc(u.why) + '</div>' +
          (mgr ? '<button class="btn ghost" data-sknote="' + esc(u.id) + '" style="margin:6px 0 0">Seen</button>' : '') + '</div>').join('') + '</div>' : '');
    const err = m => { const e = document.getElementById('skerr'); if (e) { e.textContent = m; if (m && e.scrollIntoView) e.scrollIntoView({ block: 'center' }); } };
    const fail = e => err(e.offline ? 'This needs signal.' : e.message);
    /* A tap that cannot be taken back is tapped twice: the button says what the second tap does. */
    const twice = (b, words, go) => { b.onclick = () => { if (b.dataset.armed) { b.disabled = true; go(); return; } b.dataset.armed = '1'; b.textContent = words; setTimeout(() => { if (b.isConnected && !b.disabled) { delete b.dataset.armed; skullDraw(); } }, 6000); }; };
    elOr('skstart').onclick = () => { if (!skullMine()) skullNew(); skullScan(); };
    const tx = document.getElementById('sktexts');
    if (tx) tx.onclick = async () => {
      tx.disabled = true; tx.textContent = 'Sending…';
      try {
        const out = await call({ action: 'skulltexts' });
        skullView = out;
        const sent = out.sent || [], not = (out.skipped || []).filter(x => !/not yet seen/.test(x.why));
        skullNote = (sent.length ? 'Pickup text sent to ' + sent.map(x => esc(x.hunter || x.band) + ' (collect by ' + esc(x.pickupBy) + ')').join(', ') + '.' : 'No text was sent.') +
          (not.length ? ' Not sent: ' + not.map(x => esc(x.hunter || x.band) + ' (' + esc(x.why) + ')').join(', ') + '.' : '');
        skullDraw();
      } catch (e) { skullDraw(); fail(e); }
    };
    const mark = (b, what, said) => call({ action: 'skullmark', band: b, what: what }).then(() => { refresh(true).catch(() => {}); showSkulls(said); }).catch(e => { skullDraw(); fail(e); });
    box.querySelectorAll('[data-skpick]').forEach(b => twice(b, 'Tap again: picked up', () => mark(b.dataset.skpick, 'pickedup', 'Band ' + esc(b.dataset.skpick) + ': skull picked up.')));
    box.querySelectorAll('[data-skfound]').forEach(b => b.onclick = () => { b.disabled = true; mark(b.dataset.skfound, 'found', 'Band ' + esc(b.dataset.skfound) + ': found, and back on the list.'); });
    box.querySelectorAll('[data-skdiscard]').forEach(b => twice(b, 'Tap again: discarded', () =>
      call({ action: 'skulldiscard', band: b.dataset.skdiscard }).then(() => { refresh(true).catch(() => {}); showSkulls('Band ' + esc(b.dataset.skdiscard) + ': skull discarded.'); }).catch(e => { skullDraw(); fail(e); })));
    box.querySelectorAll('[data-sknote]').forEach(b => b.onclick = () => { b.disabled = true;
      call({ action: 'skullnote', id: b.dataset.sknote }).then(() => showSkulls('')).catch(e => { skullDraw(); fail(e); }); });
  }
  /* The camera, on until the check is done. The Scan a band camera, stream and reader, as the tally uses them. */
  async function skullScan(said) {
    const t = skullMine() || skullNew();
    pauseScan(); skullAt = { k: 'scan' };
    const gen = ++scanGen, gone = () => gen !== scanGen || current !== 'skulls';
    if (!scanAudio) { try { const AC = window.AudioContext || window.webkitAudioContext; if (AC) scanAudio = new AC(); } catch (e) { scanAudio = null; } }
    try { if (scanAudio && scanAudio.state === 'suspended') scanAudio.resume(); } catch (e) {}
    frame('skulls', 'Skull trailer check',
      '<div class="card" style="padding:10px"><div id="skwrap" style="position:relative;border-radius:12px;overflow:hidden;background:#000;height:34vh;height:34svh;min-height:200px">' +
      '<video id="skv" playsinline muted autoplay style="width:100%;height:100%;object-fit:cover;display:block"></video>' +
      '<div style="position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);width:60%;aspect-ratio:1;max-height:88%;border:3px solid rgba(255,255,255,.9);border-radius:10px;box-shadow:0 0 0 2000px rgba(0,0,0,.28);pointer-events:none"></div></div>' +
      '<div id="skmsg" style="min-height:44px;margin-top:6px">' + (said ? '<div class="note bad">' + esc(said) + '</div>' : '<p class="status center" style="margin:0">Scan the antler band on every skull in the trailer. The camera stays on.</p>') + '</div>' +
      '<div style="display:flex;gap:6px;margin-top:6px"><label for="skb" class="sr-only" style="position:absolute;left:-9999px">Band number</label>' +
        '<input id="skb" type="text" placeholder="Or type the number" autocapitalize="characters" autocorrect="off" autocomplete="off" spellcheck="false" inputmode="numeric" enterkeyhint="done" style="flex:1;margin:0">' +
        '<button class="btn" id="skadd" style="margin:0">Add it</button></div></div>' +
      '<div class="card"><b>Scanned: <span id="skcount">0</span></b> <span class="status" id="sksync"></span><div id="sklist"></div></div>' +
      '<button class="submit" id="skdone">Done: show what is missing</button>' +
      '<button class="btn ghost" id="skback" style="width:100%">Back to the skull list</button>', false, 'scan');
    skullList();
    const add = () => { const i = document.getElementById('skb'), v = i.value.trim(); if (!v) return; skullTake(v, true); i.value = ''; };
    elOr('skadd').onclick = add;
    document.getElementById('skb').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); add(); } });
    elOr('skback').onclick = () => { pauseScan(); skullSend(); showSkulls(); };
    elOr('skdone').onclick = () => skullDone();
    if (skullTimer) clearInterval(skullTimer);
    skullTimer = setInterval(() => { if (current !== 'skulls') { clearInterval(skullTimer); skullTimer = null; return; } const s0 = skullMine(); if (s0 && s0.scans.some(x => !x.sent)) skullSend(); }, 15000);
    const msg = h => { const el = document.getElementById('skmsg'); if (el) el.innerHTML = h; };
    if (!window.HGScanDecode) { if (!said) msg('<div class="note warn">The band reader is not on this phone yet. Type each number below.</div>'); return; }
    window.HGScanDecode.ready().catch(() => {});
    const state = await cameraState();
    if (gone()) return;
    if (state === 'denied' && !streamLive()) { if (!said) msg('<div class="note warn" id="sknocam">The camera is not allowed on this phone. Type each number below.</div>'); return; }
    try { await openCamera(); }
    catch (e) { if (!said) msg('<div class="note warn" id="sknocam">The camera did not start on this device. Type each number below.</div>'); return; }
    if (gone()) return;
    const v = document.getElementById('skv');
    v.srcObject = scanStream; await v.play().catch(() => {});
    if (gone()) return;
    let busy = false;
    const tick = async () => {
      scanLoop = null;
      if (gone() || !streamLive()) return;
      const t0 = Date.now();
      if (!busy && v.readyState >= 2 && v.videoWidth) {
        busy = true;
        try { const r = await window.HGScanDecode.frame(v, 0.7); if (r.text && !gone()) skullTake(r.text, false); } catch (e) { /* the next frame tries again */ }
        busy = false;
      }
      scanLoop = setTimeout(tick, Math.max(10, 83 - (Date.now() - t0)));
    };
    tick();
  }
  async function skullDone() {
    const t = skullMine(); if (!t) return showSkulls();
    const btn = document.getElementById('skdone');
    if (btn) { btn.disabled = true; btn.textContent = 'Working it out…'; }
    pauseScan();
    try {
      await skullSend();
      if (t.scans.some(x => !x.sent)) throw { offline: true };
      const out = await call({ action: 'skulldone', session: t.id });
      refresh(true).catch(() => {});
      skullResults(out);
    } catch (e) {
      if (current === 'skulls') skullScan(e.offline ? 'Working the check out needs signal. Your scans are kept on this phone: tap Done again when there is signal.' : e.message);
    }
  }
  const SK_ANS = { 'picked up': 'Picked up: recorded.', 'not found': 'Can’t find: flagged for a manager.', 'skipped': 'Skipped: still on the list.' };
  const skAnsHtml = (b, ans) => (ans && SK_ANS[ans] ? '<div class="status" data-skanswer="' + esc(ans) + '"><b>' + SK_ANS[ans] + '</b></div>' : '') +
    (ans === 'picked up' ? '' : '<button class="btn ghost" data-skdo="pickedup" data-b="' + esc(b) + '" style="margin:4px 6px 0 0">Picked up</button>' +
      '<button class="btn ghost" data-skdo="cantfind" data-b="' + esc(b) + '" style="margin:4px 6px 0 0">Can’t find</button>' +
      '<button class="btn ghost" data-skdo="skip" data-b="' + esc(b) + '" style="margin:4px 0 0">Skip</button>');
  function skullResults(out) {
    skullAt = { k: 'results', view: out };
    const seen = out.seen || [], missing = out.missing || [], un = out.unexpected || [];
    frame('skulls', 'Skull trailer check',
      '<div class="card" id="skseen"><b>Scanned (' + seen.length + ')</b>' + (seen.length ? seen.map(x => '<div class="tlyrow" data-skseen="' + esc(x.band) + '"><span class="tlymark" style="color:var(--green)">✓</span><div><b>' + esc(x.band) + '</b> ' + esc(x.hunter || '') + '</div></div>').join('')
        : '<p class="status">No skull we are holding was scanned.</p>') + '</div>' +
      '<div class="card" id="skmissing"><b>Expected but not scanned (' + missing.length + ')</b>' +
      (missing.length ? '<div class="status">The book says each of these should be in the trailer. Say what you know. Nothing is marked picked up unless you tap it.</div>' +
          missing.map(x => '<div class="trow" data-skmiss="' + esc(x.band) + '" style="display:block"><b>' + esc(x.band) + '</b> ' + esc(x.hunter || 'no name') + (x.points ? ' · ' + esc(x.points) + ' points' : '') +
            '<div class="status">in ' + esc(x.intake) + (x.lastSeen ? ' · last seen ' + esc(when(x.lastSeen)) : ' · never seen in a check') + '</div>' +
            '<div data-skans="' + esc(x.band) + '" style="margin-top:4px">' + skAnsHtml(x.band, x.answer) + '</div></div>').join('')
        : '<p class="status">Every skull the book expects was scanned.</p>') + '</div>' +
      '<div class="card" id="sknotexp"><b>Scanned but not expected (' + un.length + ')</b>' +
      (un.length ? '<div class="status">Listed for a manager. Nothing about these deer was changed.</div>' +
          un.map(u => '<div class="trow" data-sknx="' + esc(u.band) + '" style="display:block"><b>' + esc(u.band) + '</b><div class="status">' + esc(u.why) + '</div></div>').join('')
        : '<p class="status">Nothing unexpected.</p>') + '</div>' +
      '<div class="err" id="skerr3"></div>' +
      '<button class="submit" id="sktolist">Skulls still here, and pickup texts</button>' +
      '<button class="btn ghost" id="skmore" style="width:100%">Scan more</button>', false, 'results');
    const err = m => { const e = document.getElementById('skerr3'); if (e) e.textContent = m; };
    const wire = () => $app.querySelectorAll('[data-skdo]').forEach(b => b.onclick = async () => {
      const bd = b.dataset.b, what = b.dataset.skdo, cell = $app.querySelector('[data-skans="' + CSS.escape(bd) + '"]');
      $app.querySelectorAll('[data-skdo][data-b="' + CSS.escape(bd) + '"]').forEach(x => { x.disabled = true; });
      try {
        const r = await call({ action: 'skullmark', session: (skullMine() || {}).id || out.session, band: bd, what: what });
        const m = missing.find(x => x.band === bd); if (m) m.answer = r.done;
        if (cell) cell.innerHTML = skAnsHtml(bd, r.done);
        err(''); wire();
        if (what === 'pickedup') refresh(true).catch(() => {});
      } catch (e) { $app.querySelectorAll('[data-skdo][data-b="' + CSS.escape(bd) + '"]').forEach(x => { x.disabled = false; }); err(e.offline ? 'This needs signal.' : e.message); }
    });
    wire();
    elOr('sktolist').onclick = () => showSkulls('');
    elOr('skmore').onclick = () => skullScan();
  }

  /* --- no second Start ---
     On 12/4 a deer was started at 6:33 PM and Start was tapped again at 6:34 and 6:36: once the
     save had landed and left the queue, the board showed the deer as Hanging again until the next
     Home answer came back, with Start on it. A start that lands is now written onto the deer this
     phone holds, and the app goes to that deer's processing view. */
  function startedLocal(f, at) {
    const b = band((f || {}).band); if (!b || !st.home) return;
    (st.home.deer || []).forEach(d => {
      if (band(d.Band) !== b || d.Status !== 'Hanging') return;
      if (f.skinned && !d['Skinner']) { d['Skinner'] = f.skinner || f.processor || st.staff.number; d['Skinner name'] = f.skinnerName || f.processorName || st.staff.name; d['Skinned at'] = at; }
      d.Status = 'Processing'; d['Processing started'] = at; d['Processor number'] = f.processor || st.staff.number; d.Butcher = f.processorName || st.staff.name;
      if (num(f.weight) > 0) d['Carcass weight (lb)'] = f.weight;
      else if (f.notWeighed === true && !(num(d['Carcass weight (lb)']) > 0)) { d['Not weighed'] = 'Yes'; d['Not weighed reason'] = f.notWeighedReason || ''; }   // v180
      if (f.crew && f.crew.length) d['Breakdown crew'] = f.crew.join(', ');
      if (f.lugs && f.lugs.length) { d['Lugs'] = f.lugs.map(k => ('0' + k).slice(-2)).join(', '); d['Lug'] = ('0' + f.lugs[0]).slice(-2); d.Location = ''; }
      if (f.weigh === true) d['Lug weights (gross lb)'] = 'not weighed yet';
    });
    save();
  }
  /* What the server said about a deer already being processed, kept on the deer this phone holds. */
  function alreadyLocal(a) {
    const b = band((a || {}).band); if (!b || !st.home) return;
    (st.home.deer || []).forEach(d => { if (band(d.Band) !== b) return;
      d.Status = 'Processing'; if (a.at) d['Processing started'] = a.at; if (a.by) d['Processor number'] = a.by; if (a.name) d.Butcher = a.name;
      if (a.crew && a.crew.length) d['Breakdown crew'] = a.crew.join(', '); });
    save();
  }
  let startedFor = '';   // the band whose "who started this" notice is showing
  const alreadyText = a => (a && a.say) || (first((a || {}).name || 'Somebody') + ' started this' + (a && a.time ? ' at ' + a.time : '') + '.');
  const onDeer = d => { const me = st.staff.number; return d['Processor number'] === me || (String(d['Breakdown crew'] || '') + ',' + String(d['Packaging crew'] || '')).split(/[,;\s]+/).indexOf(me) >= 0; };
  /* On a deer being processed, for somebody who scanned it or tapped Start on it. Theirs: finish it.
     Somebody else's: who has it, and a way onto its crew. It is never started again. */
  function startedHtml(d, show) {
    if (!show || !d || d.Status !== 'Processing' || isViewer()) return '';
    const t = clockPM(hhmm(d['Processing started'] || '')), at = t ? ' at ' + t : '', who = first(d.Butcher || staffName(d['Processor number']) || 'Somebody');
    if (onDeer(d)) return '<div class="card" id="startedby" data-mine="1" style="border-left:5px solid var(--green)"><b style="font-size:18px">' +
      (d['Processor number'] === st.staff.number ? 'You started this' + esc(at) + '.' : 'You are on the crew of this deer. ' + esc(who) + ' started it' + esc(at) + '.') + '</b>' +
      '<p class="status" style="margin:4px 0 8px">' + (weighOwedD(d) ? 'When the meat is in lugs, tap Done breaking down.' : 'Finish packaging when it’s done.') + '</p><button class="btn" id="sbfin">' +
      (weighOwedD(d) ? 'Done breaking down: meat is in lugs' : 'Finish packaging') + '</button></div>';   // v176: the next step by its name
    return '<div class="card" id="startedby" data-mine="0" style="border-left:5px solid var(--brown)"><b style="font-size:18px">' + esc(who) + ' started this' + esc(at) + '.</b>' +
      '<p class="status" style="margin:4px 0 8px">It is already being processed. It cannot be started again, and ' + esc(who) + ' stays its processor.</p>' +
      '<button class="btn" id="sbjoin">Add me to the crew</button> <button class="btn ghost" id="sbback">Back</button></div>';
  }
  function startedWire(d, b) {
    const fin = document.getElementById('sbfin'), join = document.getElementById('sbjoin'), back = document.getElementById('sbback');
    if (fin) fin.onclick = () => { const c = $app.querySelector('[data-band]'), t = c && ((weighOwedD(d) && c.querySelector('[data-a="weigh"]')) || c.querySelector('[data-a="finish"]'));
      if (t) { t.click(); const f = c.querySelector('.form'); if (f && f.scrollIntoView) f.scrollIntoView({ block: 'center' }); } };
    if (back) back.onclick = () => showBoard();
    if (join) join.onclick = () => {
      join.disabled = true; join.textContent = 'Adding you…';
      queue('joincrew', { band: d.Band }, 'Join the crew of ' + b);
      (st.home.deer || []).forEach(x => { if (band(x.Band) !== b) return;
        const col = String(x['Packaging crew'] || '').trim() || String(x['First pack #'] || '').trim() ? 'Packaging crew' : 'Breakdown crew', cur = String(x[col] || '').trim() || String(x['Processor number'] || '');
        x[col] = (cur ? cur + ', ' : '') + st.staff.number; });
      st.floorDay = isoDate(new Date()); save();
      toast('You are on the crew of band ' + b + '.', true); showDeer(b, false, 'already');
    };
  }

  /* --- "when did you finish?" ---
     Before a clock-in, when the last shift was closed automatically. Asked once; whatever happens,
     the clock-in goes ahead. */
  function finishAsk(fa, say, go) {
    const t = clockPM(fa.out);
    const through = keep => { if (!keep && st.home) { delete st.home.finishAsk; save(); } go(); };
    say('<div class="form"><div class="card" id="finq" data-keep style="margin:10px 0 0;text-align:left"><b style="font-size:18px">Your last shift was closed automatically at ' + esc(t) + '.</b>' +
      '<p class="status">' + (fa.left ? 'This phone was seen away from Home Ground and nobody answered. ' : '') + 'Shift of ' + esc(fa.date || '') + '. Is that when you finished?</p>' +
      '<button class="btn" id="finyes">Yes</button> <button class="btn alt" id="finno">No, another time</button> <button class="btn ghost" id="finskip">Skip</button>' +
      '<div id="finform" hidden><label for="fint">When did you finish?</label><input id="fint" type="time" value="' + esc(hm2(fa.out || '0:00')) + '">' +
      '<p class="status">Earlier is saved straight away. Later needs a manager’s approval, and the shift stays at ' + esc(t) + ' until one gives it.</p>' +
      '<button class="btn" id="finsave">Save and clock in</button></div><div class="err" id="finerr"></div></div></div>');
    const send = async (answer, out, btn) => {
      if (btn) btn.disabled = true;
      try {
        const r = await call(Object.assign({ action: 'finishanswer', clockIn: fa.clockIn, answer: answer }, out ? { out: out } : {}));
        if (r.answer === 'earlier') toast('Saved: your last shift now ends at ' + clockPM(hhmm(r.clockOut)) + '.', true);
        else if (r.answer === 'later') toast('Sent to the managers. Your last shift stays at ' + t + ' until one of them approves the later time.', true);
        through(false);
      } catch (e) {
        // A time the server will not take is shown, to put right or skip. Anything else never holds up the clock-in.
        if (out && e.fatal) { if (btn) btn.disabled = false; const x = document.getElementById('finerr'); if (x) x.textContent = e.message; return; }
        through(!!e.offline || !!e.busy);
      }
    };
    elOr('finyes').onclick = e => send('yes', '', e.target);
    elOr('finskip').onclick = e => send('skip', '', e.target);
    elOr('finno').onclick = () => { document.getElementById('finform').hidden = false; document.getElementById('fint').focus(); };
    elOr('finsave').onclick = e => {
      const v = document.getElementById('fint').value;
      if (!/^\d{1,2}:\d{2}$/.test(v)) { document.getElementById('finerr').textContent = 'Give the time you finished.'; return; }
      send(v < hm2(fa.out || '0:00') ? 'earlier' : 'later', v, e.target);
    };
  }

  /* --- v177: Clock in and Clock out at a picked time ---
     Both open this first, set to now: an iOS-style wheel on a phone, a time field anywhere else.
     Tapping straight through sends no time, and the clock is the moment the request arrives, as
     before. A different time is the latest moment with that time of day that is not after now
     (9:00 PM picked at 8 in the morning is last night). More than 10 minutes from now asks why;
     the backend keeps the tap time beside it and flags the shift for a manager. The rules are
     the backend's, checked here first so a slip is put right while the picker is still open. */
  /* v182 (backend 159, Joe 8 December 2026): a text typed by staff may be 1,000 characters, and the
     count under the box says how many texts it goes out as, counted the way the backend's
     smsParts_ counts it: one text holds 160 characters of the plain texting alphabet, or 70 once
     it has an emoji or any other character outside it; a longer message is split, and each part
     then carries 153 (or 67). It is counted on the message as it is sent, signed "Home Ground: ". */
  const GSM7 = '@£$¥èéùìòÇØøÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !"#¤%&\'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà' + String.fromCharCode(10, 13);
  const GSM7X = '^{}[~]|€' + String.fromCharCode(92);   // these take two places each
  function smsParts(text) {
    const t = String(text || '');
    let units = 0, plain = true;
    for (const ch of t) { if (GSM7.indexOf(ch) >= 0) units += 1; else if (GSM7X.indexOf(ch) >= 0) units += 2; else { plain = false; break; } }
    if (!plain) units = t.length;   // 16-bit units, so an emoji is two
    const one = plain ? 160 : 70, each = plain ? 153 : 67;
    return { plain: plain, parts: !units ? 0 : units <= one ? 1 : Math.ceil(units / each) };
  }
  const textAsSent = body => { const b = String(body || '').trim(); return !b ? '' : /^home ground(?![a-z0-9_])/i.test(b) ? b : 'Home Ground: ' + b; };
  const textCount = (body, max) => { const p = smsParts(textAsSent(body)), n = v => Number(v).toLocaleString('en-US');
    return { parts: p.parts, plain: p.plain, say: n(String(body || '').length) + ' of ' + n(max) + ' characters' +
      (p.parts ? ' · ' + p.parts + (p.parts === 1 ? ' text' : ' texts') + (p.plain ? '' : ' (emoji or special characters: 70 a text)') : '') }; };
  window.__hgSmsParts = smsParts;   // for the suites
  const ENTER_BACK_H = 12, ENTER_NEAR_MIN = 10, TW_ROW = 44;
  const phoneSized = () => { try { return !!window.matchMedia && window.matchMedia('(pointer: coarse)').matches && Math.min(window.innerWidth, window.innerHeight) <= 600; } catch (e) { return false; } };
  const pickSay = ms => { const d = new Date(ms), now = new Date(), y = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
    const t = clockPM(d.getHours() + ':' + pad(d.getMinutes()));
    return isoDate(d) === isoDate(now) ? t : isoDate(d) === isoDate(y) ? 'yesterday, ' + t : (d.getMonth() + 1) + '/' + d.getDate() + ', ' + t; };
  const agoSay = min => { const hh = Math.floor(min / 60), mm = min % 60; return (hh ? hh + ' h ' : '') + (mm || !hh ? mm + ' min ' : '') + 'ago'; };
  function wheelHtml(hm) {
    const p = String(hm).split(':').map(Number), sel = { h: (p[0] % 12 || 12) - 1, m: p[1], ap: p[0] >= 12 ? 1 : 0 };
    const col = (k, label, items) => '<div class="twcol" data-tw="' + k + '" role="listbox" aria-label="' + label + '" tabindex="0">' +
      items.map((x, i) => '<div class="twi' + (i === sel[k] ? ' on' : '') + '" role="option" data-i="' + i + '">' + x + '</div>').join('') + '</div>';
    const hrs = [], mins = [];
    for (let i = 1; i <= 12; i++) hrs.push(i);
    for (let i = 0; i < 60; i++) mins.push(pad(i));
    return '<div class="twheel" id="tpw" data-hm="' + esc(hm2(hm)) + '">' + col('h', 'Hour', hrs) + col('m', 'Minute', mins) + col('ap', 'AM or PM', ['AM', 'PM']) + '</div>';
  }
  /* Three columns that snap; whatever sits in the middle row is the time. */
  function wheelWire(onChange) {
    const w = document.getElementById('tpw'); if (!w) return null;
    const cols = {}; w.querySelectorAll('.twcol').forEach(c => { cols[c.dataset.tw] = c; });
    const idx = c => Math.max(0, Math.min(c.children.length - 1, Math.round(c.scrollTop / TW_ROW)));
    const read = () => pad(((idx(cols.h) + 1) % 12) + (idx(cols.ap) ? 12 : 0)) + ':' + pad(idx(cols.m));
    const paint = () => Object.keys(cols).forEach(k => { const i = idx(cols[k]); Array.prototype.forEach.call(cols[k].children, (x, j) => x.classList.toggle('on', j === i)); });
    const place = hm => { const p = String(hm).split(':').map(Number);
      cols.h.scrollTop = ((p[0] % 12 || 12) - 1) * TW_ROW; cols.m.scrollTop = p[1] * TW_ROW; cols.ap.scrollTop = (p[0] >= 12 ? 1 : 0) * TW_ROW;
      w.dataset.hm = hm2(hm); paint(); };
    let timer = 0, armed = false;
    Object.keys(cols).forEach(k => {
      cols[k].addEventListener('scroll', () => { if (!armed) return; clearTimeout(timer);
        timer = setTimeout(() => { const v = read(); paint(); if (v !== w.dataset.hm) { w.dataset.hm = v; onChange(); } }, 90); });
      cols[k].addEventListener('click', e => { const it = e.target.closest('.twi'); if (it) cols[k].scrollTo({ top: Number(it.dataset.i) * TW_ROW, behavior: 'smooth' }); });
      cols[k].addEventListener('keydown', e => { if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return; e.preventDefault(); cols[k].scrollTop = (idx(cols[k]) + (e.key === 'ArrowDown' ? 1 : -1)) * TW_ROW; });
    });
    place(w.dataset.hm);
    setTimeout(() => { armed = true; }, 150);   // the scroll into place is ours, not a pick
    return { get: () => w.dataset.hm, set: hm => { place(hm); onChange(); } };
  }
  function clockTimeAsk(dir, h, say, go) {
    if (CFG.CLOCK_TIME_PICK === false) return go({}, null);   // the suites written before the picker (tests/serve-ui.py), as LUG_TAG_TICK is
    const inn = dir === 'in', d0 = new Date(), hm0 = pad(d0.getHours()) + ':' + pad(d0.getMinutes()), wheel = phoneSized();
    let touched = false, ctl = null;
    /* v178 (Joe, 6 December 2026): a manager says what the time is as he clocks in, Processing or
       Management. What he chose last time is offered first. */
    const asks = inn && isMgr();
    let as = 'Processing'; try { if (asks && localStorage.getItem('hg-clock-as') === 'Management') as = 'Management'; } catch (e) { /* no storage: Processing */ }
    const asX = o => (asks && as === 'Management' ? Object.assign(o, { as: 'Management' }) : o);
    /* v182 (backend 159): a manager on "Clock in at any start" says which day he started, today or
       yesterday, so any start on either day can be entered. Everybody else keeps the one rule:
       the latest moment with that time of day that is not after now. */
    const days = inn && !!h.anyStart;
    let day = 'today';
    say('<div class="form"><div class="card" id="tpq" data-keep data-tpdir="' + dir + '" style="margin:10px 0 0;text-align:left;color:var(--ink)"><b style="font-size:18px">' + (inn ? 'Clock in at' : 'Clock out at') + '</b>' +
      (wheel ? wheelHtml(hm0) : '<input id="tpt" type="time" value="' + hm0 + '" aria-label="' + (inn ? 'Clock-in time' : 'Clock-out time') + '">') +
      (days ? '<div class="kindsw" id="tpday" style="margin:8px 0"><span class="status">Started:</span>' +
        [['today', 'Today'], ['yesterday', 'Yesterday']].map(k => '<button type="button" data-tpday="' + k[0] + '"' + (k[0] === day ? ' class="on"' : '') + '>' + k[1] + '</button>').join('') + '</div>' : '') +
      '<p class="status" id="tpsay"></p>' +
      (asks ? '<div class="kindsw" id="tpas" style="margin:8px 0"><span class="status">Clock in as:</span>' +
        ['Processing', 'Management'].map(k => '<button type="button" data-tpas="' + k + '"' + (as === k ? ' class="on"' : '') + '>' + k + '</button>').join('') + '</div>' : '') +
      '<div id="tpwhybox" hidden><label for="tpwhy">Why is the time not now? <span class="hint">goes on your shift; a manager approves it before payday</span></label>' +
      chips(inn ? 'clockin' : 'clockout', 'tpwhy') + '<input id="tpwhy" type="text" maxlength="200" autocomplete="off" placeholder="or in your own words"></div>' +
      '<div class="err" id="tperr"></div><button class="btn" id="tpgo">' + (inn ? 'Clock in' : 'Clock out') + '</button> <button class="btn ghost" id="tpx">Cancel</button></div></div>');
    const g = id => document.getElementById(id), err = m => { const e = g('tperr'); if (e) e.textContent = m; };
    /* v182 (Joe, 8 December 2026): one button, not two. The card's own Clock in (or Clock out) is
       hidden while this form is open and comes back when the form goes; Cancel draws Home again. */
    { const cb = g('clock'), host = g('clock-err');
      if (cb && host && g('tpq')) { cb.hidden = true;
        try { const mo = new MutationObserver(() => { if (!document.getElementById('tpq')) { mo.disconnect(); cb.hidden = false; } }); mo.observe(host, { childList: true, subtree: true }); }
        catch (e) { /* no observer: the next draw of Home brings it back */ } } }
    const val = () => (wheel ? (ctl ? ctl.get() : hm0) : (g('tpt') || {}).value || '');
    const resolve = () => {
      if (!touched) return { now: true };
      const v = val();
      if (!/^\d{1,2}:\d{2}$/.test(v)) return { bad: 'Pick a time.' };
      const now = Date.now(), d = new Date(now), p = v.split(':').map(Number);
      let t = new Date(d.getFullYear(), d.getMonth(), d.getDate(), p[0], p[1], 0).getTime(), wrapped = false;
      if (days) {   // v182: the day is said, so nothing is guessed
        if (day === 'yesterday') t = new Date(d.getFullYear(), d.getMonth(), d.getDate() - 1, p[0], p[1], 0).getTime();
        if (t > now + 6e4) return { bad: 'That time is later than now. Tap Yesterday if you started yesterday.' };
      } else if (t > now + 6e4) { t = new Date(d.getFullYear(), d.getMonth(), d.getDate() - 1, p[0], p[1], 0).getTime(); wrapped = true; }   // later than now today: the same time yesterday
      const r = { hm: p[0] + ':' + pad(p[1]), ms: Math.min(t, now), wrapped: wrapped, far: Math.abs(now - t) > ENTER_NEAR_MIN * 6e4, day: days ? day : '' };
      const ci = !inn && h.clockedIn ? parse(h.clockedIn) : null, lo = inn && h.lastOut ? parse(h.lastOut) : null;
      /* v182 (backend 159): a clock-in more than 12 hours back is never refused. It is saved as
         entered, the managers are pushed, and it waits for one of them to approve it. */
      if (inn && now - r.ms > ENTER_BACK_H * 36e5) r.long = true;
      if (lo && r.ms < lo.getTime()) r.bad = 'That overlaps your last shift, which ended at ' + pickSay(lo.getTime()) + '. Pick a time after that.';
      else if (ci && r.ms < ci.getTime()) r.bad = wrapped ? 'That time is later than now. Pick the time you finished, up to now.' : 'That is before your clock-in at ' + pickSay(ci.getTime()) + '.';
      else if (ci && r.ms - ci.getTime() > ENTER_BACK_H * 36e5) r.bad = 'A clock-out can be at most ' + ENTER_BACK_H + ' hours after your clock-in at ' + pickSay(ci.getTime()) +
        '. Pick an earlier time, or clock out for now and ask a manager to correct it.';
      return r;
    };
    const show = () => {
      const r = resolve(), s = g('tpsay'), box = g('tpwhybox');
      if (!s) return;
      err(r.bad || '');
      s.textContent = r.now ? 'Now. Change it only if you ' + (inn ? 'started' : 'finished') + ' at another time.'
        : r.ms ? (inn ? 'Started ' : 'Finished ') + pickSay(r.ms) + (r.far ? ': ' + agoSay(Math.round((Date.now() - r.ms) / 6e4)) + '.' : '.') +
          (r.long ? ' That is more than ' + ENTER_BACK_H + ' hours back: it is saved as you give it, and it waits for a manager to approve it.' : '') : '';
      box.hidden = !(r.ms && r.far && !r.bad);
    };
    const touch = () => { touched = true; show(); };
    if (wheel) ctl = wheelWire(touch); else { const t = g('tpt'); t.addEventListener('input', touch); t.addEventListener('change', touch); }
    if (asks) Array.prototype.forEach.call(document.querySelectorAll('#tpas [data-tpas]'), x => { x.onclick = () => { as = x.dataset.tpas;
      try { localStorage.setItem('hg-clock-as', as); } catch (e) { /* not remembered, that is all */ }
      Array.prototype.forEach.call(document.querySelectorAll('#tpas [data-tpas]'), y => y.classList.toggle('on', y === x)); }; });
    if (days) Array.prototype.forEach.call(document.querySelectorAll('#tpday [data-tpday]'), x => { x.onclick = () => { day = x.dataset.tpday;
      Array.prototype.forEach.call(document.querySelectorAll('#tpday [data-tpday]'), y => y.classList.toggle('on', y === x)); touch(); }; });
    window.__hgTimePick = { get: val, set: hm => { if (wheel && ctl) ctl.set(hm2(hm)); else { g('tpt').value = hm2(hm); touch(); } }, wheel: wheel };   // for the suites
    show();
    try { g('tpq').scrollIntoView({ block: 'nearest' }); } catch (e) { /* the button is under the wheel: bring the card onto a phone's screen */ }
    elOr('tpx').onclick = () => showHome();
    elOr('tpgo').onclick = () => {
      const r = resolve();
      if (r.bad) return err(r.bad);
      if (r.now) return go(asX({}), null);
      let why = '';
      if (r.far) { g('tpwhybox').hidden = false; why = (g('tpwhy').value || '').trim(); if (!why) return err('Say why the time is not now. The reason is the record.'); }
      go(asX(Object.assign({ at: r.hm }, r.far ? { atReason: why } : {}, r.day ? { atDay: r.day } : {})), r);
    };
  }

  /* --- v179: the management duties log, and a manager's processing hours ---
     A manager who had management time says what it was as he clocks out: specific enough that
     somebody reading it later knows what was done. A day that asked nothing (an automatic
     clock-out, an older app) is asked about at the next clock-in. Neither can stop the clock. */
  const DUTIES_MIN = 40, DUTIES_MORE = 'Add more detail: who, what and which';
  const DUTIES_FILLER = ['admin', 'administration', 'administrative', 'management', 'managing', 'managed', 'manager', 'manage', 'office', 'misc', 'miscellaneous',
    'stuff', 'things', 'thing', 'work', 'worked', 'working', 'general', 'various', 'duties', 'duty', 'tasks', 'task', 'etc', 'other', 'usual', 'normal', 'same',
    'lots', 'more', 'some', 'did', 'done', 'doing', 'today', 'day', 'all', 'and', 'the', 'for', 'with', 'from', 'was', 'were', 'that', 'this', 'just', 'very', 'bit', 'of', 'to', 'in', 'on', 'it', 'at', 'as', 'an', 'my', 'me'];
  /* The backend's rule (dutiesBad_): forty characters, and at least four different words that are not filler. */
  function dutiesBad(text) {
    const t = String(text == null ? '' : text).replace(/\s+/g, ' ').trim();
    if (t.length < DUTIES_MIN) return DUTIES_MORE;
    const seen = {};
    t.toLowerCase().replace(/[^a-z0-9$#' ]+/g, ' ').split(' ').forEach(w => { if (w.length >= 2 && DUTIES_FILLER.indexOf(w) < 0) seen[w] = 1; });
    return Object.keys(seen).length < 4 ? DUTIES_MORE : '';
  }
  const hrsTxt = h => String(Math.round((Number(h) || 0) * 10) / 10);
  /* The card. `o` is { day: '' for today or "12/9/2026", hours, go: the button's words, later: true to offer Not now }.
     done(text) when it is good; later() when it is put off. */
  function mgmtAsk(o, say, done, later) {
    const today = !o.day, when = today ? 'today' : 'on ' + String(o.day).replace(/\/\d{4}$/, '');
    say('<div class="form"><div class="card" id="mgq" data-keep data-mgday="' + esc(o.day || '') + '" style="margin:10px 0 0;text-align:left;color:var(--ink)">' +
      '<b style="font-size:18px">What management work did you do ' + esc(when) + '?</b>' +
      '<p class="status" id="mghours" style="margin:6px 0"><b>Management ' + esc(today ? 'today' : when) + ': ' + esc(hrsTxt(o.hours)) + ' h</b></p>' +
      '<p class="status" id="mghelp">Be specific, so anyone reading it later knows what was done. Name who you spoke to, what you ordered or fixed, which deer or records you handled, and any problem and how you solved it.<br>' +
      'Example: ‘Called Friesla about the MHU-2 compressor, tech coming Tue 9 AM. Ordered 500 bands and 2 cases of vacuum bags (Uline, $212). Corrected 3 auto-closed shifts. Checked in 6 deer with Patrick. Pre-op and close-out signed.’</p>' +
      '<textarea id="mgtext" rows="5" maxlength="1500" style="width:100%" aria-label="Management work"></textarea>' +
      '<div class="err" id="mgerr"></div><button class="btn" id="mggo">' + esc(o.go) + '</button> ' +
      (o.later ? '<button class="btn ghost" id="mglater">Not now</button>' : '<button class="btn ghost" id="mgx">Cancel</button>') + '</div></div>');
    const g = id => document.getElementById(id), err = m => { const e = g('mgerr'); if (e) e.textContent = m; };
    try { g('mgq').scrollIntoView({ block: 'nearest' }); } catch (e) { /* nothing to bring into view */ }
    elOr('mgx').onclick = () => showHome();
    elOr('mglater').onclick = () => { if (later) later(); };
    elOr('mgtext').oninput = () => { if (!dutiesBad((g('mgtext') || {}).value)) err(''); };
    elOr('mggo').onclick = () => {
      const t = String((g('mgtext') || {}).value || '').replace(/\s+/g, ' ').trim(), bad = dutiesBad(t);
      if (bad) return err(bad);
      done(t, g('mggo'), err);
    };
  }
  /* Clocking out: is there management time on this shift's day with nothing written? Asked of the
     backend there and then, because Home may be a minute old; what Home said if it cannot be reached. */
  async function mgmtOutAsk(h, say, go) {
    if (!isMgr()) return go(null);
    let m = h.mgmtNow || null;
    try { const out = await callRaw({ action: 'mgmtnow' }); if (out && out.mgmtNow !== undefined) m = out.mgmtNow; } catch (e) { /* what Home said will do */ }
    if (!m || !(m.owed > 0)) return go(null);
    mgmtAsk({ day: '', hours: m.hours, go: 'Clock out' }, say, t => go(t));
  }
  /* Clocking in: a day that is owed. Saved at once; "Not now", no signal or anything the backend
     cannot take a second time all go on to the clock-in. */
  function mgmtOwedAsk(owed, say, go) {
    mgmtAsk({ day: owed.date, hours: owed.hours, go: 'Save and clock in', later: true }, say, async (t, btn, err) => {
      if (btn) btn.disabled = true;
      try { const out = await call({ action: 'mgmtduties', date: owed.date, duties: t });
        if (st.home) { st.home.mgmtOwed = (out && out.mgmtOwed) || null; save(); }
        toast('Saved to the management log for ' + String(owed.date).replace(/\/\d{4}$/, '') + '.', true); go(); }
      catch (e) { if (e.fatal && /detail/i.test(e.message)) { if (btn) btn.disabled = false; return err(e.message); } go(); }
    }, () => go());
  }
  /* A manager on a weekly wage and the week's processing hours (home.mgrProc). */
  function procCapHtml() {
    const c = (st.home || {}).mgrProc;
    if (!c || !(c.hours >= c.warnAt)) return '';
    return '<div class="note warn" id="proccap"><b>' + esc(hrsTxt(c.hours)) + ' of ' + esc(c.cap) + ' processing hours this week.</b>' + (c.hours >= c.cap ? ' Management comes first.' : '') + '</div>';
  }
  /* At the cap, Start processing and Skin it ask first. true when the question is up (the caller stops);
     Continue is remembered for the day, tells the backend, and carries on. Never asked of anybody else. */
  let procSaid = '';   // the day Continue was tapped, kept here too in case the device keeps nothing
  function procCapStop(what, go) {
    const c = (st.home || {}).mgrProc, today = isoDate(new Date());
    let said = procSaid; try { said = said || localStorage.getItem('hg-proc-over') || ''; } catch (e) { /* what is kept here will do */ }
    if (!c || !(c.hours >= c.cap) || said === today) return false;
    const tell = (c.tell || []).length ? c.tell.join(' and ') : 'The managers';
    const w = openSheet('<h2 id="pctitle">You’ve reached your ' + esc(c.cap) + ' processing hours this week.</h2>' +
      '<p id="pctext" style="font-size:18px;margin:0 0 14px">Management comes first.</p>' +
      '<button class="btn" id="pcgo" style="width:100%;margin:0 0 8px">Continue (' + esc(tell) + ' will be told)</button><button class="btn ghost" id="pcno" style="width:100%">Cancel</button>');
    w.dataset.sheet = 'proccap';
    qsOr(w, '#pcno').onclick = () => closeSheet();
    qsOr(w, '#pcgo').onclick = () => { closeSheet(); procSaid = today;
      try { localStorage.setItem('hg-proc-over', today); } catch (e) { /* asked again next time, that is all */ }
      callRaw({ action: 'procover', at: what, clientId: 'procover-' + uid() }).catch(() => { /* no signal: the work goes on */ });
      go(); };
    return true;
  }
  /* Managers > Management log: newest first, by person and by week. */
  async function showMgmtLog() {
    if (!isMgr()) return showHome();
    frame('mgmtlog', 'Management log', '<div id="mlbox"><p class="status">Loading…</p></div>');
    const box = document.getElementById('mlbox');
    try {
      const out = await call({ action: 'mgmtlog' }), log = out.log || [], weeks = [];
      if (current !== 'mgmtlog' || !box) return;
      log.forEach(x => { if (x.week && weeks.indexOf(x.week) < 0) weeks.push(x.week); });
      const wk = w => 'Week of ' + usDate(w).replace(/\/\d{4}$/, '') + (w === out.thisWeek ? ' (this week)' : '');
      box.innerHTML = '<div class="card"><div class="grid2"><div><label for="mlwho">Who</label><select id="mlwho"><option value="">Every manager</option>' +
        (out.people || []).map(p => '<option value="' + esc(p.number) + '">' + esc(p.name) + '</option>').join('') + '</select></div>' +
        '<div><label for="mlweek">Week</label><select id="mlweek"><option value="">Every week</option>' + weeks.map(w => '<option value="' + esc(w) + '">' + esc(wk(w)) + '</option>').join('') + '</select></div></div></div>' +
        '<div id="mllist"></div>';
      const draw = () => {
        const who = (document.getElementById('mlwho') || {}).value || '', week = (document.getElementById('mlweek') || {}).value || '', host = document.getElementById('mllist');
        if (!host) return;
        const list = log.filter(x => (!who || x.number === who) && (!week || x.week === week));
        host.innerHTML = list.length ? list.map(x => '<div class="card" data-mlrow data-mlwho="' + esc(x.number) + '" data-mlweek="' + esc(x.week) + '"><b>' + esc(x.date) + '</b> · ' + esc(x.name) + ' · <b>' + esc(hrsTxt(x.hours)) + ' h</b> of management' +
          '<p style="margin:6px 0;white-space:pre-wrap">' + esc(x.duties) + '</p><div class="status">Entered ' + esc(when(x.at)) + '</div></div>').join('')
          : '<div class="card"><span class="status" id="mlnone">' + (log.length ? 'Nothing for that person and week.' : 'Nothing yet. A manager is asked what the management work was when he clocks out after management time.') + '</span></div>';
      };
      elOr('mlwho').onchange = draw; elOr('mlweek').onchange = draw;
      draw();
    } catch (e) { if (box) box.innerHTML = '<div class="note bad">' + esc(e.offline ? 'The management log needs signal.' : errSay(e, 'management log')) + '</div>'; }
  }

  /* --- clocking out ---
     Anybody who worked a deer today answers the close-out question and ticks the station box.
     Anybody else clocking out on a day a deer was processed is asked the question alone (Joe, 5
     December 2026: a helper with no deer shares the close-out pool, so he has to be able to say
     Yes); his "No" records nothing, since he was never due at the close-out. The last one off the
     floor on a processing day with no close-out signed is asked to sign it, or to say who still
     here will. None of it can stop a clock-out. */
  function clockOutAsk(b, h, sendClock, say, extra, pick) {
    /* v177: the questions are about the time picked. A clock-out picked before midnight asks about
       that day (home.closeYest), and nobody is "the last one on the floor" of a day that is over. */
    const me = st.staff.number, at = pick && pick.ms ? pick.ms : 0, past = !!at && isoDate(new Date(at)) !== isoDate(new Date());
    const yd = past ? (h.closeYest || {}) : null, dayWords = past ? 'the close-out on ' + String(yd.date || 'that day').replace(/\/\d{4}$/, '') : 'today’s close-out';
    const floor = past ? !!yd.floor : !!(h.floorToday || st.floorDay === isoDate(new Date()));
    const cd = past ? { processed: !!yd.processed } : (h.closeDay || {}), signed = past ? true : !!(h.closeoutToday && h.closeoutToday.done);
    const send = (btn, body) => sendClock(btn, Object.assign(body, extra || {}), at);
    const others = (h.onSite || []).filter(x => x.number !== me);
    const lastOff = !!cd.processed && !signed && h.clockKind !== 'Other' && !others.some(x => !x.other);
    const helper = !floor && !!cd.processed, ask = floor || helper;
    if (!ask && !lastOff) return send(b, { action: 'clock', dir: 'out' });
    // Inside .form with data-keep, so a background refresh of Home does not wipe the questions while they are being read.
    say('<div class="form"><div class="card" id="coq" data-keep style="margin:10px 0 0;text-align:left">' +
      (at ? '<p class="status" data-coat style="margin-top:0">Clocking out at <b>' + esc(pickSay(at)) + '</b>.</p>' : '') +
      (lastOff ? '<div class="note warn" id="colast" style="margin-top:0"><b>No close-out has been signed today.</b> You are the last one on the floor. Sign it now' +
          (others.length ? ', or say who still here will' : '') + '. You can clock out either way.</div>' +
        '<button class="btn" id="cosign">Sign the close-out now</button>' +
        (others.length ? '<label for="coleft">Or who still here will sign it?</label><select id="coleft"><option value="">Nobody named</option>' +
          others.map(x => '<option value="' + esc(x.number) + '">' + esc(x.name) + '</option>').join('') + '</select>' : '') : '') +
      (ask ? '<b style="font-size:18px;display:block;margin-top:' + (lastOff ? '14px' : '0') + '">Did you take part in ' + esc(dayWords) + '?</b><p class="status">MHU wash-down, grinder teardown, floors.</p>' +
        '<label class="choice"><input type="radio" name="coans" value="yes"> <span>Yes</span></label>' +
        (helper ? '<label class="choice"><input type="radio" name="coans" value=""> <span>No</span></label>'
          : '<label class="choice"><input type="radio" name="coans" value="left"> <span>No, I’m leaving before close-out</span></label>') +
        (!cd.processed && !past ? '<label class="choice"><input type="radio" name="coans" value="notoday"> <span>Close-out isn’t today</span></label>' : '') +
        (floor ? '<label class="choice" style="margin-top:12px"><input type="checkbox" id="coclean"> <span><b>My station and tools are clean.</b></span></label>' : '') : '') +
      '<div class="err" id="coerr"></div><button class="btn" id="cogo">Clock out</button> <button class="btn ghost" id="cox">Cancel</button>' +
      (floor ? '<button class="plain" id="codirty">My station is not clean: clock out anyway</button>' : '') + '</div></div>');
    const err = m => { const e = document.getElementById('coerr'); if (e) e.textContent = m; };
    const body = clean => { const a = document.querySelector('input[name="coans"]:checked'), l = document.getElementById('coleft');
      return Object.assign({ action: 'clock', dir: 'out' }, a && a.value ? { close: a.value } : {}, clean ? { clean: clean } : {}, l && l.value ? { leftTo: l.value } : {}); };
    elOr('cox').onclick = () => showHome();
    const sg = document.getElementById('cosign'); if (sg) sg.onclick = () => showCloseOut();
    elOr('cogo').onclick = e => {
      if (ask && !document.querySelector('input[name="coans"]:checked')) return err('Answer the close-out question first.');
      if (floor && !document.getElementById('coclean').checked) return err('Tick the box when your station and tools are clean. If they are not, use the line under the buttons.');
      send(e.target, body(floor ? 'Yes' : ''));
    };
    const dz = document.getElementById('codirty'); if (dz) dz.onclick = e => send(e.target, body('No'));
  }

  /* --- the close-out's crew ---
     Whoever answered Yes at clock-out and whoever is still clocked in, the person signing first,
     and nobody ticked: the signer ticks who actually helped (as at Start since v174). */
  function closeCrewHtml(forDate) {
    const h = st.home || {}, s = S(), me = st.staff.number, staff = (h.staff || []).slice();
    if (!staff.some(x => x.number === me)) staff.unshift({ number: me, name: st.staff.name });
    const miss = forDate ? ((h.closeMissing || []).find(x => x.iso === forDate) || {}) : null;
    const said = (forDate ? (miss.said || []) : ((h.closeDay || {}).said || [])).map(x => x.number);
    const here = forDate ? [] : (h.onSite || []).map(x => x.number);
    const list = [me].concat(said, here).filter((x, i, a) => a.indexOf(x) === i).map(k => staff.find(x => x.number === k)).filter(Boolean);
    const rest = staff.filter(x => list.indexOf(x) < 0);
    const packed = forDate ? (miss.deer || 0) : ((h.closeDay || {}).packed || 0);
    const pool = s.poolPerDeer === undefined ? 'They share the close-out fee evenly.'
      : 'The pool is $' + esc(s.poolPerDeer) + ' for every deer packaged ' + (forDate ? 'that day' : 'today') + ' (' + packed + (forDate ? '' : ' so far') + ') plus $' + esc(s.poolBase) +
        ', split evenly among everybody ticked.';   // Joe, 5 December: a helper who worked no deer shares it too
    return '<div class="part" id="ccrewbox"><h3>Who did the close-out?</h3><p class="why">Nobody is ticked for you. Tick who actually helped, yourself too if you did. Listed: ' +
      (said.length ? 'who answered Yes at clock-out' + (here.length ? ', and who is still clocked in' : '') : 'who is still clocked in') + '. ' + pool + '</p>' +
      '<div class="crew" data-crewbox="ccrew" data-keep style="margin:10px 0">' +
      list.map(x => { const row = crewRow('ccrew', x, false, false, {});
        return said.indexOf(x.number) >= 0 ? row.replace('</span></label>', ' <span class="hint" data-saidyes>said Yes at clock-out</span></span></label>') : row; }).join('') +
      (rest.length ? '<select data-crewadd="ccrew" aria-label="Add somebody else" style="margin-top:6px"><option value="">Add somebody else…</option>' +
        rest.map(x => '<option value="' + esc(x.number) + '">' + esc(x.name + ' (' + x.number + ')') + '</option>').join('') + '</select>' : '') + '</div></div>';
  }
  /* Home: every day with a deer packaged and no close-out signed, until somebody signs it. */
  function closeMissHtml() {
    const m = (st.home || {}).closeMissing || [];
    if (!m.length || isViewer()) return '';
    const today = isoDate(new Date());
    return m.map(x => '<div class="note bad" data-closemissrow style="display:flex;gap:10px;align-items:center;justify-content:space-between"><span><b>No close-out signed ' +
      (x.iso === today ? 'today' : 'for ' + esc(x.date)) + '.</b> ' + esc(x.deer) + ' deer packaged.</span><button class="btn" data-closemiss="' + esc(x.iso) + '" style="margin:0;white-space:nowrap">Sign it</button></div>').join('');
  }

  /* --- Flagged shifts and hours: what backend 152 adds --- */
  function hfMore(out) {
    const info = out.info || [], disp = out.disputes || [], le = out.leftEarly || {}, miss = out.closeMissing || [], site = out.site || null;
    const leRow = x => '<div class="trow" data-left="' + esc(x.number) + '" style="display:block"><b>' + esc(x.name) + '</b> · ' + esc((x.dates || []).join(', ')) + ' · ' + esc(x.count) + (x.count === 1 ? ' time' : ' times') + '</div>';
    return '<div class="card" id="hfinfo"><b>Managers past ' + esc(out.cap || 40) + ' hours</b> <span class="hint">information only: nothing to approve</span>' +
        (info.length ? info.map(x => '<div class="trow" style="display:block"><b>' + esc(x.name) + '</b> clocked in ' + esc(when(x.clockIn)) + ' · ' + esc(x.note) + '</div>').join('')
          : '<p class="status" style="margin:6px 0 0">None this week. A manager is not stopped at ' + esc(out.cap || 40) + ' hours; it is noted here.</p>') + '</div>' +
      '<div class="card" id="hfdisp"><b>Close-out answers not confirmed' + (disp.length ? ' (' + disp.length + ')' : '') + '</b>' +
        (disp.length ? disp.map((x, i) => '<div class="trow" data-disp="' + i + '" style="display:block"><b>' + esc(x.name) + '</b> answered <b>' + esc(x.said) + '</b> on ' + esc(x.date) + ' to “Did you take part in today’s close-out?”' +
          '<div class="status"><b>' + esc(x.signer) + '</b> signed that close-out and ticked: ' + esc((x.crew || []).join(', ') || 'nobody') + '.</div>' +
          '<label for="dpwhy' + i + '">Why <span class="hint">goes in the Log with your name</span></label><input id="dpwhy' + i + '" type="text" maxlength="200" autocomplete="off">' +
          '<div style="margin-top:8px"><button class="btn" data-dpadd="' + i + '">Add ' + esc(first(x.name)) + ' to the crew</button> <button class="btn ghost" data-dpoff="' + i + '">Leave ' + esc(first(x.name)) + ' off</button></div></div>').join('')
          : '<p class="status" style="margin:6px 0 0">None. A Yes at clock-out that the person signing the close-out did not tick comes here, with both sides.</p>') + '</div>' +
      '<div class="card" id="hfleft"><b>Left before close-out</b> <span class="hint">this week' + (le.since ? ', from ' + esc(usDate(le.since)) : '') + '</span>' +
        ((le.week || []).length ? le.week.map(leRow).join('') : '<p class="status" style="margin:6px 0 0">Nobody this week.</p>') +
        ((le.last || []).length ? '<div class="status" style="margin-top:8px"><b>Last week</b></div>' + le.last.map(leRow).join('') : '') + '</div>' +
      (miss.length ? '<div class="card" id="hfmiss"><b>No close-out signed</b>' + miss.map(x => '<div class="trow" style="display:block">' + esc(x.date) + ' · ' + esc(x.deer) +
        ' deer packaged <button class="btn ghost" data-hfsign="' + esc(x.iso) + '">Sign it</button></div>').join('') + '</div>' : '') +
      '<div class="card" id="hfsite"><b>Away from Home Ground check</b><p class="status" style="margin:6px 0 8px" id="hfsitesay">' +
        (site ? 'Home Ground is set. Anybody clocked in and more than ' + esc(feetTxt(site.radiusFt)) + ' ft from it is asked whether to clock out.' : 'Not set, so nothing is checked. Stand at the facility and set it.') +
        ' Only on site or away, the distance and the time are kept: never where somebody is.</p>' +
        '<button class="btn ghost" id="setsite">Use my current location as Home Ground</button><div class="status" id="setsitemsg"></div></div>';
  }
  function hfWire(out, box, draw, fail) {
    const disp = out.disputes || [];
    const settle = async (i, add) => {
      const x = disp[i], why = (document.getElementById('dpwhy' + i).value || '').trim();
      if (!why) return fail({ message: 'Say why. The reason is the record.' });
      try {
        await call({ action: 'closecrew', fields: add ? { date: x.date, crew: (x.crewNumbers || []).concat([x.number]), reason: why } : { date: x.date, setAside: [x.number], reason: why } });
        draw(await call({ action: 'hoursflags' }), add ? first(x.name) + ' is on the close-out crew of ' + x.date + '.' : first(x.name) + '’s answer is set aside.'); refresh(true);
      } catch (e) { fail(e); }
    };
    box.querySelectorAll('[data-dpadd]').forEach(b => b.onclick = () => settle(+b.dataset.dpadd, true));
    box.querySelectorAll('[data-dpoff]').forEach(b => b.onclick = () => settle(+b.dataset.dpoff, false));
    box.querySelectorAll('[data-hfsign]').forEach(b => b.onclick = () => showCloseOut(b.dataset.hfsign));
    const ss = document.getElementById('setsite');
    if (ss) ss.onclick = () => {
      const msg = m => { const e = document.getElementById('setsitemsg'); if (e) e.textContent = m; };
      if (!navigator.geolocation) return msg('This phone or browser has no location.');
      ss.disabled = true; msg('Finding this phone…');
      navigator.geolocation.getCurrentPosition(async pos => {
        const acc = Math.round(pos.coords.accuracy * 3.28084);
        if (!window.confirm('Set Home Ground to where this phone is now? It is accurate to about ' + acc + ' ft. Do this standing at the facility.')) { ss.disabled = false; return msg(''); }
        try {
          const r = await call({ action: 'setsite', lat: pos.coords.latitude, lng: pos.coords.longitude });
          if (st.home && st.home.settings) { st.home.settings.site = r.site; save(); }
          msg('Home Ground is set. The check starts with the next reading.');
        } catch (e) { msg(e.offline ? 'This needs signal.' : e.message); }
        ss.disabled = false;
      }, () => { ss.disabled = false; msg('Location is off or was refused for this app. Turn it on and try again.'); }, { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 });
    };
  }

  /* --- Correct the record: what moves with the type, said before it is saved --- */
  function typeHint(d) {
    const sel = document.getElementById('x_type'), p = document.getElementById('x_type_hint'); if (!sel || !p) return;
    const to = sel.value, s = S(), sent = String(d['Sent to Martin'] || '').trim();
    if (!to || to === d.Type) { p.innerHTML = ''; return; }
    if (to === 'Cold storage') p.innerHTML = (String(d['TFMV check sent'] || '').trim() ? '<b style="color:var(--bad)">Blocked: the TFMV check for this deer has been sent (' + esc(d['TFMV check sent']) + ').</b> ' : '') +
      'To cold storage: the TFMV payment, the check status and the donation type are cleared, and a storage charge is raised' + (sent ? '. MassWildlife’s row is flagged for correcting' : '') + '.';
    else p.innerHTML = 'To donated: the TFMV payment is set to $' + esc(/doe/i.test(String(d['Deer'] || '')) ? nz(s.payDoe, 150) : nz(s.payBuck, 100)) + ', the check status to ' +
      (String(d['Hunter mailing address'] || '').trim() ? 'Owed' : 'Needs address') + ' and the donation type to whole' + (sent ? '. MassWildlife’s row is flagged for correcting' : '') + '.' +
      (!String(d['MassWildlife confirmation'] || '').trim() && !isTribalDeer(d) ? ' <b>This deer has no confirmation number:</b> enter it above, or it will owe one.' : '');
  }

  /* --- away from Home Ground ---
     A web app cannot read the Wi-Fi network, so it asks the phone where it is, works out how far
     that is from the facility, and keeps only that: on site or away, how far, and when. Nothing is
     checked while the phone is locked or the app is closed; the 3 am rule still covers that. */
  const AWAY = { busy: false, out: false, timer: null };
  const awaySite = () => { const x = S().site; return x && isFinite(Number(x.lat)) && isFinite(Number(x.lng)) && Number(x.radiusFt) > 0 ? x : null; };
  const feetBetween = (la1, lo1, la2, lo2) => { const R = 20902231, r = Math.PI / 180, dLa = (la2 - la1) * r, dLo = (lo2 - lo1) * r;
    const a = Math.sin(dLa / 2) * Math.sin(dLa / 2) + Math.cos(la1 * r) * Math.cos(la2 * r) * Math.sin(dLo / 2) * Math.sin(dLo / 2);
    return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)); };
  const awayTold = () => { try { return localStorage.getItem('hg-away-told') === '1'; } catch (e) { return true; } };
  function awayClose() { const q = document.getElementById('awayq'); if (q) q.remove(); if (AWAY.timer) { clearTimeout(AWAY.timer); AWAY.timer = null; } }
  function awayReset() { awayClose(); if (st.away) { delete st.away; save(); } }
  const awaySheet = id => { const el = document.createElement('div'); el.id = id;
    el.setAttribute('style', 'position:fixed;left:0;right:0;bottom:0;z-index:60;background:var(--paper,#F9F6EE);box-shadow:0 -2px 14px #0006;padding:14px 16px calc(14px + env(safe-area-inset-bottom));max-height:80vh;overflow:auto');
    return el; };
  function awayTell(then) {
    if (document.getElementById('awaytold')) return;
    const el = awaySheet('awaytold');
    el.innerHTML = '<p style="margin:0 0 10px">While you are clocked in, the app checks every five minutes whether this phone is at Home Ground, so a forgotten clock-out can be put right. ' +
      'It keeps only on site or away, the distance and the time, never where you are.</p><button class="btn" id="awaytoldok">OK</button>';
    document.body.appendChild(el);
    elOr('awaytoldok').onclick = () => { try { localStorage.setItem('hg-away-told', '1'); } catch (e) {} el.remove(); then(); };
  }
  const awayRead = site => new Promise(res => {
    if (!navigator.geolocation) return res({ off: true });
    navigator.geolocation.getCurrentPosition(
      pos => res({ dist: feetBetween(pos.coords.latitude, pos.coords.longitude, Number(site.lat), Number(site.lng)), acc: Number(pos.coords.accuracy) * 3.28084 }),
      err => res(err && err.code === 1 ? { off: true } : { fail: true }), { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 });   // never a remembered position: where the phone is now
  });
  async function awayCheck(why) {
    const site = awaySite();
    if (!st.home || !st.home.clockedIn) { if (st.away || document.getElementById('awayq')) awayReset(); return; }
    if (!site || !st.pin || !st.staff || isViewer() || document.hidden || AWAY.busy || AWAY.out || clockPending) return;
    const now = Date.now();
    if (!st.away || st.away.shift !== st.home.clockedIn) st.away = { shift: st.home.clockedIn };
    const a = st.away;
    if (a.quietUntil && now < a.quietUntil) return;
    if (a.last && now - a.last < 60000 && why !== 'force') return;
    if (!awayTold()) return awayTell(() => awayCheck('force'));
    AWAY.busy = true;
    let r;
    try { r = await awayRead(site); } finally { AWAY.busy = false; }
    if (st.away !== a || !st.home.clockedIn) return;            // clocked out while the phone was thinking
    a.last = now;
    if (r.off) { if (!a.off) { a.off = true; call({ action: 'awaynote', state: 'off' }).catch(() => { a.off = false; }); } save(); return; }
    if (r.fail || !(r.acc < Number(site.radiusFt))) { save(); return; }     // a reading only counts when it is surer than the radius is wide
    if (r.dist <= Number(site.radiusFt)) {
      if (a.asked) call({ action: 'awaynote', state: 'back' }).catch(() => {});
      a.first = null; a.asked = 0; awayClose(); save(); return;
    }
    if (!a.first) { a.first = { at: now, dist: Math.round(r.dist) }; save(); return; }
    if (now - a.first.at < Number(nz(S().awayGapMin, 5)) * 60000) { save(); return; }
    if (!a.asked) { a.asked = now; save(); call({ action: 'awaynote', state: 'away', dist: Math.round(r.dist) }).catch(() => {}); return awayAsk(); }
    if (now - a.asked >= Number(nz(S().awayAutoMin, 15)) * 60000) return awayOut(true);
    save(); awayAsk();
  }
  function awayAsk() {
    const a = st.away; if (!a || !a.first) return;
    const auto = Number(nz(S().awayAutoMin, 15)) * 60000;
    if (!AWAY.timer) AWAY.timer = setTimeout(() => { AWAY.timer = null; awayCheck('force'); }, Math.max(5000, a.asked + auto - Date.now() + 2000));
    if (document.getElementById('awayq')) return;
    const t = clockPM(hhmm(stamp(new Date(a.first.at)))), el = awaySheet('awayq');
    el.innerHTML = '<b style="font-size:19px">You’re away from Home Ground. Clock out at ' + esc(t) + '?</b>' +
      '<p class="status" style="margin:4px 0 10px">This phone was first seen about ' + esc(feetTxt(a.first.dist)) + ' ft away at ' + esc(t) + '. With no answer for ' + esc(nz(S().awayAutoMin, 15)) +
      ' minutes you are clocked out at that time.</p>' +
      '<button class="btn" id="awayout">Clock out</button> <button class="btn ghost" id="awaystay">I’m still working</button>' +
      '<div id="awaywhybox" hidden><label for="awaywhy">What are you doing? <span class="hint">goes on your shift</span></label><input id="awaywhy" type="text" maxlength="200" autocomplete="off">' +
      '<button class="btn" id="awaysave" style="margin-top:8px">Stay clocked in</button></div><div class="err" id="awayerr"></div>';
    document.body.appendChild(el);
    const err = m => { const e = document.getElementById('awayerr'); if (e) e.textContent = m; };
    elOr('awayout').onclick = () => awayOut(false);
    elOr('awaystay').onclick = () => { document.getElementById('awaywhybox').hidden = false; document.getElementById('awaywhy').focus(); };
    elOr('awaysave').onclick = async e => {
      const why = (document.getElementById('awaywhy').value || '').trim();
      if (!why) return err('Say what you are doing. The reason goes on your shift.');
      e.target.disabled = true;
      try {
        const r = await call({ action: 'awaynote', state: 'stay', dist: a.dist || a.first.dist, reason: why });
        a.quietUntil = Date.now() + Number(r.quietHours || nz(S().awayStayHours, 2)) * 36e5; a.first = null; a.asked = 0; save();
        awayClose(); toast('Noted. You stay clocked in, and the app will not ask again for two hours.', true);
      } catch (x) { e.target.disabled = false; err(x.offline ? 'This needs signal. Try again in a moment.' : x.message); }
    };
  }
  async function awayOut(auto) {
    const a = st.away; if (!a || !a.first || AWAY.out) return;
    AWAY.out = true;
    try {
      const out = await call({ action: 'clock', dir: 'out', away: { at: a.first.at, dist: a.first.dist, auto: !!auto } });
      const t = clockPM(hhmm(stamp(new Date(a.first.at))));
      st.home.clockedIn = out.clockedIn; st.home.week = out.week; st.home.expectedOut = out.expectedOut || ''; st.home.clockKind = out.kind || ''; st.home.clockReason = out.reason || '';
      if (out.onSite) st.home.onSite = out.onSite;
      st.home.floorToday = false; delete st.floorDay;
      awayReset();
      const msg = auto ? 'You were clocked out at ' + t + ', when this phone was first seen away from Home Ground: nobody answered for ' + nz(S().awayAutoMin, 15) + ' minutes. A manager will check the shift.'
        : 'Clocked out at ' + t + ', the time this phone was first seen away from Home Ground.';
      toast(msg, !auto); homeNote = { text: esc(msg), until: Date.now() + 60000 };
      if (current === 'home') showHome();
    } catch (e) { const x = document.getElementById('awayerr'); if (x) x.textContent = e.offline ? 'Clocking out needs signal. It will be tried again.' : e.message; }
    finally { AWAY.out = false; }
  }
  setInterval(() => awayCheck(), 5 * 60000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) awayCheck(); });
  setTimeout(() => awayCheck(), 5000);
  window.__hgAway = { check: w => awayCheck(w), state: () => st.away || null };   // so a suite can take a reading without waiting five minutes

  const GO = { startmany: () => { if (redrawing && current === 'startmany') return; showStartMany(); }, stops: () => { if (redrawing && current === 'stops') return; showStop(); },   // v174
    places: () => showPlaces(), tally: () => tallyGo(), skulls: () => skullsGo(), lugs: () => showLugs(), quick: () => showQuick(), quickowed: () => showQuickOwed(), groups: () => showGroups(), issues: () => showIssues(), confowed: () => showConfOwed(), printstation: () => showPrintStation(), printqueue: () => showPrintQueue(), privpause: showPrivPause, supplies: () => showSupplies(), status: showStatus, board: showBoard, intake: () => showIntake(), hunterinbox: () => showHunterInbox(), shifts: () => showShifts(), messages: showMessages, help: showHelp,
    numbers: showNumbers, daily: showDaily, team: showTeam, scan: () => showScan(), bandcolors: showBandColors,
    preop: showPreop, opssop: showOpSsop, corrective: () => showCorrective(), records: showRecords,
    closeout: () => showCloseOut(),
    day: () => showDay(), hoursflags: () => showHoursFlags(),   // v171
    mgmtlog: () => showMgmtLog(),   // v179
    weightreviews: () => showWeightReviews(),   // v180
    nolug: () => showNoLug(),   // v181
    sensors: showSensors, temprecord: () => showTempRecord(),
    raisedrop: showRaiseDrop, oncall: showOnCall, fees: () => showColdFees(), coldfees: () => showColdFees(), desk: showDesk };


  /* ---------- the three sanitation records ----------
   * Friesla's SSOP (Chris DePalma, 28 Oct; Martin signed off on the language 29 Oct), mirrored from Forms.xlsx
   * line for line and box for box:
   *   Pre-Op SSOP   "Pre-Operational Sanitation Record"              — A / U, then Recleaned, Resanitized,
   *                                                                     Reinspected, Released for anything U.
   *                 Friesla's master is headed "MVTF Slaughter Pre-Op Sanitation Record". Home Ground
   *                 takes in deer that were killed and field dressed in the woods, so nothing is
   *                 slaughtered here and the word is dropped. Every line of the check still applies:
   *                 pre-operational sanitation is a food-establishment requirement, not a slaughter one.
   *   Op SSOP       "MVTF Processing Operational Sanitation Record"  — C / N / N-A
   *   Corrective    "MVTF Sanitation Corrective Action Form"         — Parts I, II and III
   * The lines come from Settings, so a line can be added or reworded without a new app version.
   */
  const PREOP_FALLBACK = ['Trolleys', 'Splitting saw', 'Sinks', 'S-hooks', 'Knives', 'Hand saw', 'Utensils',
    'Switches and controls', 'Knife sanitizer', 'Aprons', 'Boots', 'Employee clothing', 'Walls', 'Floor and ceiling',
    'Cooler', 'Sanitizer temp'];
  const OP_FALLBACK = ['Employee clothing', 'Hand soap and towels', 'Hand washing procedures', 'Equipment',
    'Condensation', 'Floors', 'Walls', 'Ceilings', 'Knife sanitizer temp', 'Saw sanitizer temp',
    'Knives', 'Aprons', 'Boots', 'Garbage bins', 'Water pooling', 'Bleeding area', 'Insect control'];
  /* The close-out list is a Settings value, so Joe can change it without a deploy. This is only the
     fallback for a phone that has never had a payload. */
  const CLOSE_FALLBACK = ['Waste bins emptied and taken to the dumpster', 'Nothing left in the trash cooler overnight',
    'Floor drain grates lifted and scrubbed', 'Drain strainers emptied and scrubbed', 'Sink strainers emptied and scrubbed',
    'Sinks and hand sinks cleaned and restocked', 'Equipment broken down and left disassembled',
    'Knives and saws cleaned and sanitized', 'Meat lugs washed and racked', 'Floors squeegeed with no standing water',
    'Cooler and MHU doors shut'];
  /* Pre-op is three lists now: what both units share, then MHU #1 (the rail, skinning and sanitary
     dressing) and MHU #2 (band saw, grinder, stuffer, sealer). Keyed "unit|item" because the same
     name can sit in both rooms, and a flat list meant signing for a band saw that is not in the
     room you are standing in. */
  const preopKeys = () => {
    const s = S(), both = (s.preopItems && s.preopItems.length) ? s.preopItems : PREOP_FALLBACK;
    const keys = both.map(i => '|' + i);
    (s.preopMhu1 || []).forEach(i => keys.push('MHU #1|' + i));
    (s.preopMhu2 || []).forEach(i => keys.push('MHU #2|' + i));
    return keys;
  };
  const preopLabel = k => String(k).split('|').slice(1).join('|');
  const preopGroup = k => String(k).split('|')[0] || 'Both units';
  const opItems = () => { const x = S().opItems; return x && x.length ? x : OP_FALLBACK; };
  const closeItems = () => { const x = S().closeItems; return x && x.length ? x : CLOSE_FALLBACK; };
  const nowHM = () => { const d = new Date(); return d.getHours() + ':' + pad(d.getMinutes()); };
  const myInitials = () => String((st.staff && st.staff.name) || '').trim().split(/\s+/)
    .map(w => (w[0] || '').toUpperCase()).join('').slice(0, 4);
  const FIXES = [['recleaned', 'Recleaned'], ['resanitized', 'Resanitized'], ['reinspected', 'Reinspected'], ['released', 'Released']];
  /* Home Ground operates the establishment and keeps these records, so they carry the Home Ground
     mark and the form's own title. The symbol alone, not the tagline lockup: a sanitation record an
     inspector reads is not the place for "Change starts with YES". */
  const masthead = title => '<div class="mast"><img src="icon-192.png" alt=""><div>' +
    '<div class="co">Home Ground Inc.</div><div class="ft">' + esc(title) + '</div>' +
    '<div class="pl">MV Agricultural Society, West Tisbury</div></div></div>';

  function ssopCss() {
    if (document.getElementById('ssop-css')) return;
    const c = document.createElement('style'); c.id = 'ssop-css';
    c.textContent =
      '.mast{display:flex;align-items:center;gap:12px;padding:0 0 12px;border-bottom:2px solid var(--green);margin-bottom:4px}' +
      '.mast img{width:46px;height:46px;flex:none}' +
      '.mast .co{font-size:15px;font-weight:800;letter-spacing:.06em;text-transform:uppercase;color:var(--green-dark);line-height:1.2}' +
      '.mast .ft{font-size:16px;font-weight:700;line-height:1.25;margin-top:1px}' +
      '.mast .pl{font-size:13px;color:var(--muted);margin-top:1px}' +
      '.line{display:flex;align-items:center;gap:10px;padding:9px 0;border-top:1px solid var(--line)}' +
      '.line .nm{flex:1;font-weight:600;font-size:16px;line-height:1.25}' +
      '.seg{display:flex;gap:5px;flex:none}' +
      '.seg button{border:1px solid var(--line);background:#fff;border-radius:9px;min-width:44px;height:42px;' +
      'font-size:15px;font-weight:800;color:var(--muted);cursor:pointer;padding:0 6px}' +
      '.seg button.on.good{background:var(--green);color:var(--on-green);border-color:var(--green)}' +
      '.seg button.on.bad{background:var(--bad);color:#fff;border-color:var(--bad)}' +
      '.seg button.on.na{background:#8A8372;color:#fff;border-color:#8A8372}' +
      '.fix{background:var(--bad-bg);border-radius:10px;padding:6px 12px 12px;margin:0 0 8px}' +
      '.fix .fl{display:flex;flex-wrap:wrap;gap:4px 14px;margin-top:6px}' +
      '.fix .fl label{display:flex;align-items:center;gap:6px;margin:4px 0;font-weight:600;font-size:15px}' +
      '.fix .fl input{width:22px;height:22px;margin:0}' +
      '.fix input[type=text]{margin-top:6px}' +
      '.sign{display:grid;grid-template-columns:1fr 1fr;gap:10px}' +
      '.tally{font-size:15px;color:var(--muted);margin:10px 0 2px}' +
      '.part{border:1px solid var(--line);border-radius:12px;padding:0 14px 12px;margin:12px 0;background:#fff}' +
      '.part>h3{font-size:17px;margin:14px 0 2px}.part>p.why{font-size:14px;color:var(--muted);margin:2px 0 0}' +
      '.yn{display:flex;gap:8px;margin:8px 0 0}' +
      '.yn button{border:1px solid var(--line);background:#fff;border-radius:9px;min-width:64px;height:42px;font-size:16px;font-weight:700;color:var(--muted);cursor:pointer}' +
      '.yn button.on{background:var(--green);color:var(--on-green);border-color:var(--green)}' +
      '.rec{border-top:1px solid var(--line);padding:10px 0}.rec b{font-size:16px}' +
      '.rec .ln{font-size:15px;color:var(--muted)}.rec .ln.n{color:var(--bad);font-weight:700}';
    document.head.appendChild(c);
  }

  /* One builder for both per-line records: the only differences are the buttons and the follow-up boxes. */
  function lineRecord(cfg) {
    ssopCss();
    const items = cfg.items(), state = {};
    /* Items stay a flat array of unique keys, so state, selectors and the tally are untouched.
       A record that wants sections supplies label() and group(): the pre-op one does, because the
       two units hold different equipment; the operational one does not and renders exactly as
       before. */
    const label = cfg.label || (it => it);
    const groupOf = cfg.group || (() => '');
    items.forEach(it => { state[it] = { status: '', note: '' }; FIXES.forEach(f => { state[it][f[0]] = false; }); });
    const row = (it, i) => (groupOf(it) && groupOf(it) !== (i ? groupOf(items[i - 1]) : null)
        ? '<div class="grp" style="margin-top:' + (i ? '18px' : '2px') + '">' + esc(groupOf(it)) + '</div>' : '') +
      '<div class="line" data-it="' + esc(it) + '"><div class="nm">' + esc(label(it)) + '</div>' +
      '<div class="seg">' + cfg.choices.map(ch => '<button type="button" data-set="' + ch[0] + '" class="' + ch[2] + '">' + esc(ch[1]) + '</button>').join('') + '</div></div>' +
      '<div class="fix" data-fix="' + esc(it) + '" hidden>' + cfg.fixHtml(it) + '</div>';
    frame(cfg.name, '',
      '<div class="card">' + masthead(cfg.formTitle) + '<div class="sign"><div><label for="sd">Date</label><input id="sd" type="text" value="' + esc(cfg.forDate ? usDate(cfg.forDate) : stamp().split(' ')[0]) + '" readonly></div>' +
      '<div><label for="stm">Time</label><input id="stm" type="time" value="' + esc(nowHM().replace(/^(\d):/, '0$1:')) + '"></div></div>' +
      '<label for="sin">Your initials</label><input id="sin" type="text" maxlength="4" autocapitalize="characters" value="' + esc(myInitials()) + '" autocorrect="off" autocomplete="off" spellcheck="false">' +
      '<p class="status">' + cfg.intro + '</p></div>' +
      '<div class="card"><button class="btn ghost" id="allgood" style="width:100%">' + esc(cfg.allLabel) + '</button>' +
      '<p class="status" style="margin-top:8px">Walk the room first. Your initials go on this record: ' + esc(cfg.allWhy) + '</p>' +
      '<div style="margin-top:10px">' + items.map(row).join('') + '</div>' +
      // v171 (backend 148): who did the close-out. v175: nobody ticked; whoever said Yes at clock-out and whoever is still here are listed.
      (cfg.crew ? closeCrewHtml(cfg.forDate) : '') +
      '<div class="tally" id="tally"></div><div class="err" id="serr"></div>' +
      '<button class="submit" id="ssave">' + esc(cfg.saveLabel) + '</button></div>');
    wireCrew($app);
    const box = $app;
    const tally = () => {
      const done = items.filter(it => state[it].status).length;
      const bad = items.filter(it => state[it].status === cfg.badValue);
      const held = bad.filter(it => cfg.heldTest(state[it]));
      document.getElementById('tally').innerHTML = done + ' of ' + items.length + ' marked' +
        (bad.length ? ' · <b style="color:var(--bad)">' + bad.length + ' ' + esc(cfg.badWord) + '</b>' : '') +
        (held.length ? ' · <b style="color:var(--bad)">' + held.length + ' ' + esc(cfg.heldWord) + '</b>' : '');
    };
    const paint = it => {
      const line = box.querySelector('[data-it="' + CSS.escape(it) + '"]');
      line.querySelectorAll('[data-set]').forEach(b => b.classList.toggle('on', b.dataset.set === state[it].status));
      const fx = box.querySelector('[data-fix="' + CSS.escape(it) + '"]');
      if (fx) fx.hidden = state[it].status !== cfg.badValue;
      tally();
    };
    items.forEach(it => {
      box.querySelector('[data-it="' + CSS.escape(it) + '"]').querySelectorAll('[data-set]').forEach(b => {
        b.onclick = () => { state[it].status = state[it].status === b.dataset.set ? '' : b.dataset.set; paint(it); };
      });
      const fx = box.querySelector('[data-fix="' + CSS.escape(it) + '"]');
      if (!fx) return;
      fx.querySelectorAll('[data-f]').forEach(cb => { cb.onchange = () => { state[it][cb.dataset.f] = cb.checked; tally(); }; });
      const nt = fx.querySelector('[data-note]');
      if (nt) nt.oninput = () => { state[it].note = nt.value; };
    });
    elOr('allgood').onclick = () => {
      items.forEach(it => { if (!state[it].status) { state[it].status = cfg.goodValue; paint(it); } });
    };
    items.forEach(paint);
    elOr('ssave').onclick = () => {
      const err = m => { document.getElementById('serr').textContent = m; };
      const initials = document.getElementById('sin').value.trim().toUpperCase();
      if (!initials) return err('Put your initials on the record.');
      const blank = items.filter(it => !state[it].status);
      // Names, not keys — the key carries the unit prefix and nobody should ever see it.
      if (blank.length) return err('Still to mark: ' + blank.slice(0, 4).map(label).join(', ') + (blank.length > 4 ? ' and ' + (blank.length - 4) + ' more' : '') + '.');
      const bad = items.filter(it => state[it].status === cfg.badValue);
      const held = bad.filter(it => cfg.heldTest(state[it]));
      // A record can want more than "every line marked" — the close-out wants a reason on any line
      // that was not done. Caught here as well as on the server, so the answer is instant.
      const extra = cfg.extraCheck ? cfg.extraCheck(items, state, label) : '';
      if (extra) return err(extra);
      if (cfg.crew && !crewRead('ccrew').length) return err('Tick who did the close-out.');
      queue(cfg.action, Object.assign({ initials, time: document.getElementById('stm').value, items: state }, cfg.crew ? { crew: crewRead('ccrew') } : {}, cfg.forDate ? { forDate: cfg.forDate } : {}), cfg.title);
      // v175: signed, so that day is no longer flagged on Home.
      if (cfg.crew && st.home) { const day = cfg.forDate || isoDate(new Date()); st.home.closeMissing = (st.home.closeMissing || []).filter(x => x.iso !== day); save(); }
      // The callback writes a message a person reads, so it gets names rather than keys.
      cfg.done(bad.map(label), held.map(label));
    };
  }

  function showPreop() {
    lineRecord({
      name: 'preop', title: 'Pre-op sanitation', formTitle: 'Pre-Operational Sanitation Record', action: 'preop',
      items: preopKeys, label: preopLabel, group: preopGroup,
      choices: [['A', 'A', 'good'], ['U', 'U', 'bad']],
      goodValue: 'A', badValue: 'U', badWord: 'unacceptable', heldWord: 'not released',
      heldTest: x => !x.released,
      intro: 'Before any deer is touched. A = acceptable, U = unacceptable. Anything marked U has to be recleaned, resanitized, reinspected and released before it is used.',
      allLabel: 'Mark every line A', allWhy: 'change any line you found a problem with.',
      saveLabel: 'Sign and save the record',
      fixHtml: () => '<b>Actions for rejected equipment</b><div class="fl">' +
        FIXES.map(f => '<label><input type="checkbox" data-f="' + f[0] + '"> ' + f[1] + '</label>').join('') + '</div>' +
        '<input type="text" data-note placeholder="What was wrong?" maxlength="200">',
      done: (bad, held) => showHome(!bad.length ? 'Pre-op record signed. Nothing unacceptable.'
        : held.length ? 'Record saved. <b>' + held.length + ' line' + (held.length === 1 ? '' : 's') + ' not released yet: ' + esc(held.join(', ')) +
          '.</b> Do not use it until it is recleaned, resanitized, reinspected and released, and fill in a corrective action record.' + corrBtn('Pre-op: ' + held.join(', '))
        : 'Record saved. ' + bad.length + ' line' + (bad.length === 1 ? '' : 's') + ' recleaned and released. Fill in a corrective action record for it.' + corrBtn('Pre-op: ' + bad.join(', '))),
    });
  }

  function showOpSsop() {
    lineRecord({
      name: 'opssop', title: 'Operational sanitation', formTitle: 'Processing Operational Sanitation Record', action: 'opssop',
      items: opItems,
      choices: [['C', 'C', 'good'], ['N', 'N', 'bad'], ['N/A', 'N/A', 'na']],
      goodValue: 'C', badValue: 'N', badWord: 'noncompliant', heldWord: 'to write up',
      heldTest: () => true,
      intro: 'At least once every day the facility runs, and as often after that as you walk it. C = compliant, N = noncompliant, N/A = does not apply. Each walk is its own record.',
      allLabel: 'Mark every line C', allWhy: 'change any line you found a problem with.',
      saveLabel: 'Sign and save the record',
      fixHtml: () => '<b>Noncompliant</b><p class="status" style="margin:2px 0 0">Say what you found, then fill in a corrective action record.</p>' +
        '<input type="text" data-note placeholder="What did you find?" maxlength="200">',
      done: bad => showHome(!bad.length ? 'Operational sanitation record signed. All compliant.'
        : 'Record saved. <b>' + bad.length + ' noncompliant: ' + esc(bad.join(', ')) + '.</b> Fill in a corrective action record now.' + corrBtn('Operational: ' + bad.join(', '))),
    });
  }

  /* End-of-shift close-out. The third use of lineRecord. Done / No / N/A rather than C / N / N/A,
     because this is a list of jobs rather than a judgement of conditions, and a line marked No has
     to say why: waste or a drain left overnight is the thing the pest control program exists to
     prevent, so "no" on its own is not a record of anything. */
  function showCloseOut(forDate) {
    forDate = /^\d{4}-\d{2}-\d{2}$/.test(String(forDate || '')) ? forDate : '';   // v175: a day that had a deer packaged and no close-out signed
    lineRecord({
      name: 'closeout', title: forDate ? 'Close-out for ' + usDate(forDate) : 'Close-out', formTitle: 'End-of-Shift Close-Out Record' + (forDate ? ', signed late for ' + usDate(forDate) : ''), action: 'closeout', crew: true, forDate: forDate,
      items: closeItems,
      choices: [['Done', 'Done', 'good'], ['No', 'No', 'bad'], ['N/A', 'N/A', 'na']],
      goodValue: 'Done', badValue: 'No', badWord: 'not done', heldWord: 'to write up',
      heldTest: () => true,
      intro: 'Last thing before you lock up. Walk it, do it, then mark it. Anything marked No needs a reason, and the managers are told straight away.',
      allLabel: 'Mark every line Done', allWhy: 'change any line you did not get to.',
      saveLabel: 'Sign and close out',
      fixHtml: () => '<b>Not done</b><p class="status" style="margin:2px 0 0">Say why. Waste or a drain left overnight needs a corrective action record too.</p>' +
        '<input type="text" data-note placeholder="Why not?" maxlength="200">',
      extraCheck: (items, state, label) => {
        const why = items.filter(it => state[it].status === 'No' && !String(state[it].note || '').trim());
        return why.length ? 'Say why it was not done: ' + why.map(label).join(', ') + '.' : '';
      },
      done: bad => showHome(!bad.length ? 'Closed out. Everything done \u2014 thank you.'
        : 'Close-out saved. <b>' + bad.length + ' not done: ' + esc(bad.join(', ')) + '.</b> The managers have been told. Fill in a corrective action record if waste or a drain was left.'),
    });
  }

  /* Corrective Action. It was the Sanitation Corrective Action Form, Parts I, II and III as on the
     paper. v158 (Joe, 28 November): any kind of issue. Sanitation keeps its three parts and its
     link to the sanitation record line, which may be needed for the Board of Health. */
  const CA_KINDS = ['Sanitation', 'Food safety or temperature', 'Equipment', 'Facility (water, power, septic)', 'Safety or injury', 'Hunter or intake', 'Other'];
  const CA_PARTIES = ['TFMV', 'MVAS', 'Board of Health', 'MassWildlife'];
  /* Who is suggested for each kind. The person can change it; nobody is told who was not ticked. */
  const caSuggest = k => k === 'Sanitation' || k === 'Food safety or temperature' ? ['foodlead', 'managers']
    : k === 'Equipment' || k === 'Facility (water, power, septic)' ? ['facility', 'owner']
    : k === 'Safety or injury' ? ['managers', 'owner'] : k === 'Hunter or intake' ? ['managers'] : [];
  const caRoleLabel = k => { const r = (S().roles || {}), nm = r[k];
    return k === 'managers' ? 'The managers' : (k === 'foodlead' ? 'Food safety lead' : k === 'facility' ? 'Facility manager' : 'Owner') + (nm ? ': ' + nm : k === 'owner' ? '' : ' (nobody named: the managers)'); };
  /* A sanitation record that failed a line offers the form with the line already on it. */
  const corrBtn = line => ' <button class="btn alt" data-corr="' + esc(line) + '" style="display:block;margin-top:8px">Fill in the corrective action</button>';
  document.addEventListener('click', e => { const b = e.target && e.target.closest && e.target.closest('[data-corr]'); if (b) { homeNote = null; showCorrective(b.dataset.corr); } });

  function showCorrective(linked, issue) {
    ssopCss();
    const ta = (id, ph) => '<textarea id="' + id + '" maxlength="1000" placeholder="' + esc(ph || '') + '"></textarea>';
    const yn = id => '<div class="yn" data-yn="' + id + '"><button type="button" data-v="Yes">Yes</button><button type="button" data-v="No">No</button></div>';
    const kind0 = linked ? 'Sanitation' : issue ? 'Food safety or temperature' : '';
    frame('corrective', '',
      '<div class="card">' + masthead('Corrective Action') + '<div class="sign"><div><label for="cd">Date</label><input id="cd" type="text" value="' + esc(stamp().split(' ')[0]) + '" readonly></div>' +
      '<div><label for="ct">Time</label><input id="ct" type="time" value="' + esc(nowHM().replace(/^(\d):/, '0$1:')) + '"></div></div>' +
      '<label for="ci">Your initials</label><input id="ci" type="text" maxlength="4" autocapitalize="characters" value="' + esc(myInitials()) + '" autocorrect="off" autocomplete="off" spellcheck="false">' +
      '<label for="ck">What kind of issue?</label><select id="ck"><option value="">Choose…</option>' + CA_KINDS.map(k => '<option' + (k === kind0 ? ' selected' : '') + '>' + esc(k) + '</option>').join('') + '</select>' +
      '<div class="note warn" id="cinj" hidden><b>An injury may need a workers\' comp report.</b> Tell a manager now, whatever else you write here.</div>' +
      '<label for="cf">What was found?</label><p class="why">The problem itself, in your words. Where it was and what you saw.</p>' +
      '<textarea id="cf" maxlength="1000" placeholder="Mouse droppings behind the hand sink">' + esc(issue && issue.found ? issue.found : '') + '</textarea>' +
      '<label for="cdone">What was done or is being done to correct it?</label>' + ta('cdone', 'Cleaned and sanitized the area, set two traps') +
      '<label>Where does it stand?</label><div class="seg" id="cst" style="display:flex;gap:6px;flex-wrap:wrap">' + ['Fixed', 'In progress', 'Needs follow-up'].map(x => '<button type="button" data-st="' + x + '">' + x + '</button>').join('') + '</div>' +
      /* Sanitation only: the three parts of the paper form, and the record line it came from. */
      '<div id="csan" hidden><label>Which part of the form is this?</label>' +
      '<label class="choice"><input type="checkbox" id="pI"> <span><b>Part I</b> — the building and the site<div class="hint">Walls, floors, ceilings and other surfaces food does not touch</div></span></label>' +
      '<label class="choice"><input type="checkbox" id="pII"> <span><b>Part II</b> — pre-op sanitation, no product involved<div class="hint">Found before any deer was on the table</div></span></label>' +
      '<label class="choice"><input type="checkbox" id="pIII"> <span><b>Part III</b> — operational sanitation, or pre-op with product involved<div class="hint">Meat may have been affected</div></span></label>' +
      (linked ? '<p class="status" id="clinked">Sanitation record line: <b>' + esc(linked) + '</b></p>' : '') + '</div></div>' +
      '<div class="part" id="bI" hidden><h3>Part I — building and site</h3>' +
      '<label>Further planned actions</label><p class="why">How do you prevent it happening again?</p>' + ta('i2') + '</div>' +
      '<div class="part" id="bII" hidden><h3>Part II — pre-op, no product involved</h3>' +
      '<label>Further planned actions</label><p class="why">How do you prevent it happening again?</p>' + ta('ii2') + '</div>' +
      '<div class="part" id="bIII" hidden><h3>Part III — product may be involved</h3>' +
      '<label>1. What is the final disposition of the product?</label>' + ta('iii1', 'Held, re-worked, condemned, released…') +
      '<label>2. Were sanitary conditions restored?</label>' + yn('iii2') +
      '<label>How?</label>' + ta('iii3') +
      '<label>3. Were measures taken to prevent recurrence?</label>' + yn('iii4') +
      '<label>What were the measures?</label>' + ta('iii5') +
      '<label>4. Was the SSOP re-evaluated and modified?</label>' + yn('iii6') +
      '<label>Explain</label>' + ta('iii7') + '</div>' +
      '<div class="card" id="cnot"><b>Does anyone need to be notified?</b><p class="status">Suggested from the kind of issue. Change it if that is wrong. Whoever is ticked gets a notification on their phone.</p>' +
      ['managers', 'foodlead', 'facility', 'owner'].map(k => '<label class="choice"><input type="checkbox" data-nt="' + k + '"> <span>' + esc(caRoleLabel(k)) + '</span></label>').join('') +
      '<p class="status" style="margin-top:12px"><b>Outside Home Ground.</b> The app never contacts these. Ticking one puts a task in front of the managers: "A manager needs to notify …", until one of them marks it done.</p>' +
      CA_PARTIES.map(p => '<label class="choice"><input type="checkbox" data-pt="' + esc(p) + '"> <span>' + esc(p) + '</span></label>').join('') + '</div>' +
      '<div class="err" id="cerr"></div><button class="submit" id="csave">Sign and save the record</button>' +
      '<div id="copen"></div>');
    const ynv = {}; let status = '', touched = false;
    $app.querySelectorAll('[data-yn]').forEach(g => g.querySelectorAll('[data-v]').forEach(b => {
      b.onclick = () => { const k = g.dataset.yn; ynv[k] = ynv[k] === b.dataset.v ? '' : b.dataset.v;
        g.querySelectorAll('[data-v]').forEach(x => x.classList.toggle('on', x.dataset.v === ynv[k])); };
    }));
    $app.querySelectorAll('[data-st]').forEach(b => b.onclick = () => { status = b.dataset.st; $app.querySelectorAll('[data-st]').forEach(x => { x.classList.toggle('on', x === b); x.classList.toggle('good', x === b); }); });
    $app.querySelectorAll('[data-nt]').forEach(c => c.onchange = () => { touched = true; });
    const kindEl = document.getElementById('ck');
    const show = () => {
      const k = kindEl.value, san = k === 'Sanitation';
      document.getElementById('csan').hidden = !san;
      ['I', 'II', 'III'].forEach(p => { document.getElementById('b' + p).hidden = !(san && document.getElementById('p' + p).checked); });
      document.getElementById('cinj').hidden = k !== 'Safety or injury';
      if (!touched) { const sug = caSuggest(k); $app.querySelectorAll('[data-nt]').forEach(c => { c.checked = sug.indexOf(c.dataset.nt) >= 0; }); }
    };
    kindEl.onchange = show;
    ['I', 'II', 'III'].forEach(k => { document.getElementById('p' + k).onchange = show; });
    show();
    elOr('csave').onclick = () => {
      const err = m => { document.getElementById('cerr').textContent = m; };
      const v = id => (document.getElementById(id).value || '').trim();
      const initials = v('ci').toUpperCase(), kind = kindEl.value;
      if (!initials) return err('Put your initials on the record.');
      if (!kind) return err('Choose what kind of issue this is.');
      if (!v('cf')) return err('Say what was found. The record has to state the problem, not only the fix.');
      if (!v('cdone')) return err('Say what was done, or is being done, to correct it.');
      if (!status) return err('Say where it stands: Fixed, In progress or Needs follow-up.');
      const parts = kind === 'Sanitation' ? ['I', 'II', 'III'].filter(k => document.getElementById('p' + k).checked) : [];
      if (kind === 'Sanitation' && !parts.length) return err('Choose which part of the form this is.');
      if (parts.indexOf('III') >= 0) {
        if (!v('iii1')) return err('Part III: give the final disposition of the product.');
        if (!ynv.iii2) return err('Part III: were sanitary conditions restored?');
        if (ynv.iii2 === 'Yes' && !v('iii3')) return err('Part III: say how sanitary conditions were restored.');
        if (!ynv.iii4) return err('Part III: were measures taken to prevent recurrence?');
        if (ynv.iii4 === 'Yes' && !v('iii5')) return err('Part III: say what the measures were.');
        if (!ynv.iii6) return err('Part III: was the SSOP re-evaluated and modified?');
      }
      const notify = Array.prototype.map.call($app.querySelectorAll('[data-nt]:checked'), c => c.dataset.nt);
      const parties = Array.prototype.map.call($app.querySelectorAll('[data-pt]:checked'), c => c.dataset.pt);
      queue('corrective', { initials, time: v('ct'), kind, found: v('cf'), done: v('cdone'), status, notify, parties,
        parts, linked: kind === 'Sanitation' ? (linked || '') : '', issue: issue && issue.id ? issue.id : '',
        i2: v('i2'), ii2: v('ii2'),
        iii1: v('iii1'), iii2: ynv.iii2 || '', iii3: v('iii3'), iii4: ynv.iii4 || '', iii5: v('iii5'),
        iii6: ynv.iii6 || '', iii7: v('iii7') }, 'Corrective action');
      showHome('Corrective action saved' + (notify.length ? ', and the people you ticked are being told' : '') + '.' +
        (parties.length ? ' A manager has a task to notify ' + esc(parties.join(' and ')) + '.' : '') +
        (status !== 'Fixed' ? ' It stays open on the Corrective action screen until it is closed.' : ''));
    };
    correctiveOpenList();
  }
  /* The records still open, under the form: update one, or close it. */
  async function correctiveOpenList(said) {
    const box = document.getElementById('copen'); if (!box) return;
    let out;
    try { out = await call({ action: 'correctiveopen' }); } catch (e) { return; }
    if (document.getElementById('copen') !== box || current !== 'corrective') return;
    const list = out.open || [];
    box.innerHTML = '<div class="card" id="copencard"><b>Still open (' + list.length + ')</b>' + (said ? '<div class="note ok">' + esc(said) + '</div>' : '') +
      (list.length ? list.map(x => '<div class="trow" data-co="' + esc(x.id) + '"><div><b>' + esc(x.kind) + '</b> <span class="pill wait">' + esc(x.status) + '</span>' +
          '<div class="status">' + esc(x.date) + ' · ' + esc(String(x.staff || '').replace(/^\S+\s/, '')) + (x.parties ? ' · to notify: ' + esc(x.parties) : '') + '</div>' +
          '<div>' + esc(x.found) + '</div><div class="status">Done so far: ' + esc(x.done) + (x.updates ? ' · ' + esc(x.updates.split('\n').pop()) : '') + '</div>' +
          (x.canUpdate ? '<button class="btn ghost" data-coup="' + esc(x.id) + '" style="margin-top:6px">Update or close</button>' : '') + '</div></div>').join('')
        : '<p class="status">Nothing is waiting on a follow-up.</p>') + '<div class="form" id="coform"></div></div>';
    box.querySelectorAll('[data-coup]').forEach(b => b.onclick = () => {
      const f = document.getElementById('coform'); let st2 = '';
      f.innerHTML = '<div data-keep><label for="conote">What was done since?</label><textarea id="conote" maxlength="600"></textarea>' +
        '<div class="seg" style="display:flex;gap:6px;flex-wrap:wrap;margin-top:8px">' + ['Fixed', 'In progress', 'Needs follow-up'].map(x => '<button type="button" data-cos="' + x + '">' + (x === 'Fixed' ? 'Fixed: close it' : x) + '</button>').join('') + '</div>' +
        '<div class="err" id="coerr"></div><button class="btn" id="cosave" style="margin-top:8px">Save the update</button> <button class="btn ghost" id="cox">Cancel</button></div>';
      f.scrollIntoView({ block: 'center' });
      f.querySelectorAll('[data-cos]').forEach(x => x.onclick = () => { st2 = x.dataset.cos; f.querySelectorAll('[data-cos]').forEach(y => { y.classList.toggle('on', y === x); y.classList.toggle('good', y === x); }); });
      elOr('cox').onclick = () => { f.innerHTML = ''; };
      elOr('cosave').onclick = async () => {
        const note = document.getElementById('conote').value.trim(), er = m => { document.getElementById('coerr').textContent = m; };
        if (!note) return er('Say what was done since.');
        if (!st2) return er('Say where it stands now.');
        try { await call({ action: 'correctiveupdate', fields: { id: b.dataset.coup, status: st2, note: note } }); correctiveOpenList(st2 === 'Fixed' ? 'Closed.' : 'Updated.'); }
        catch (e) { er(e.offline ? 'This needs signal. Try again in a moment.' : e.message); }
      };
    });
  }

  /* ---------- v158 (backend 139): equipment and facility issues ---------- */
  const ISSUE_AFFECTED = ['Water', 'Power', 'Cooler or refrigeration', 'Mobile harvest unit', 'Septic or tight tank', 'Grinder', 'Band printer', 'Other'];
  const ISSUE_IMPACT = ['Processing stopped', 'Processing slowed', 'No impact'];
  const stopIssue = () => ((st.home || {}).issues || []).filter(x => x.stop)[0] || null;
  const stopText = () => { const x = stopIssue(); return x ? 'Processing is stopped until this is fixed: ' + x.affected + '. Mark the issue fixed in the Log book, or a manager can clear the stop.' : ''; };
  /* Home: one banner an open issue, until it is fixed. */
  function issuesHtml() {
    const l = (st.home || {}).issues || [];
    return l.map(x => '<button class="note ' + (x.stop || x.risk ? 'bad' : 'warn') + '" data-issue="' + esc(x.id) + '" style="display:block;width:100%;text-align:left;border:0;font:inherit;cursor:pointer">' +
      '<b>' + esc(x.affected) + ': ' + esc(String(x.impact || '').toLowerCase()) + '</b>' + (x.stop ? ' · <b>no deer can be started</b>' : '') + (x.risk ? ' · product at risk' : '') +
      '<div style="font-size:14px">Since ' + esc(x.started) + (x.by ? ' · logged by ' + esc(x.by) : '') + ' · tap to see it or mark it fixed</div></button>').join('');
  }
  /* Home, managers: the outside parties somebody has to tell. The app tells nobody outside. */
  function tasksHtml() {
    const l = isMgr() ? ((st.home || {}).tasks || []) : [];
    return l.map(x => '<div class="card alert amber" data-task="' + esc(x.id) + '"><b>' + esc(x.task) + '</b><div class="status">' + esc(x.about) + (x.by ? ' · raised by ' + esc(x.by) : '') + '</div>' +
      '<button class="btn" data-taskdone="' + esc(x.id) + '" style="margin-top:8px">Done: ' + esc(x.party) + ' has been told</button></div>').join('');
  }
  function wireHomeExtras() {
    $app.querySelectorAll('[data-issue]').forEach(b => b.onclick = () => showIssues());
    $app.querySelectorAll('[data-taskdone]').forEach(b => b.onclick = async () => {
      try { const out = await call({ action: 'taskdone', id: b.dataset.taskdone }); st.home.tasks = out.tasks || []; save(); showHome('Marked done.'); }
      catch (e) { toast(e.offline ? 'This needs signal. Try again in a moment.' : e.message); }
    });
  }
  async function showIssues(openForm, said) {
    let photo = '';
    const opts = l => l.map(x => '<option>' + esc(x) + '</option>').join('');
    frame('issues', 'Equipment and facility issues',
      (said ? '<div class="note ok" id="iqsaid">' + said + '</div>' : '') +
      '<button class="btn" id="iqnew" style="width:100%"' + (openForm ? ' hidden' : '') + '>Log an equipment or facility issue</button>' +
      '<div class="card" id="iqform"' + (openForm ? '' : ' hidden') + '><b>Equipment or facility issue</b>' +
      '<label for="iqa">What is affected?</label><select id="iqa"><option value="">Choose…</option>' + opts(ISSUE_AFFECTED) + '</select>' +
      '<label for="iqs">When did it start?</label><input id="iqs" type="text" value="' + esc(stamp()) + '">' +
      '<label for="iqi">What has it done to processing?</label><select id="iqi"><option value="">Choose…</option>' + opts(ISSUE_IMPACT) + '</select>' +
      '<label>Is product at risk?</label><div class="yn" id="iqr"><button type="button" data-v="Yes">Yes</button><button type="button" data-v="No">No</button></div>' +
      '<label for="iqt">Cooler temperature (°F) <span class="hint">if it matters here</span></label><input id="iqt" type="text" inputmode="decimal">' +
      '<label for="iqc">Who was called? <span class="hint">the plumber, the electrician, the vendor</span></label><input id="iqc" type="text" maxlength="120">' +
      '<label for="iqca">When were they called?</label><input id="iqca" type="text" maxlength="40" placeholder="' + esc(stamp()) + '">' +
      '<label>Photo <span class="hint">optional</span></label>' + camBtn('iqcam') + '<div id="iqprev"></div>' +
      '<label for="iqn">Notes</label><textarea id="iqn" maxlength="1000"></textarea>' +
      '<label for="iqcost">Cost or invoice note <span class="hint">optional; can be added later</span></label><input id="iqcost" type="text" maxlength="300">' +
      '<label class="choice"><input type="checkbox" id="iqstop"> <span><b>Stop processing until fixed</b><div class="hint">No deer can be started while this is open. A manager can clear it.</div></span></label>' +
      '<div class="err" id="iqerr"></div><button class="submit" id="iqsave">Log the issue</button></div>' +
      '<div id="iqlist"><p class="status">Loading…</p></div>');
    elOr('iqnew').onclick = e => { e.target.hidden = true; document.getElementById('iqform').hidden = false; };
    let risk = '';
    $app.querySelectorAll('#iqr [data-v]').forEach(b => b.onclick = () => { risk = b.dataset.v; $app.querySelectorAll('#iqr [data-v]').forEach(x => x.classList.toggle('on', x === b)); });
    onCam('iqcam', async file => {
      try { photo = await shrinkPhoto(file); document.getElementById('iqprev').innerHTML = '<img class="tagpic" alt="The photo to be saved" src="' + photo + '">'; }
      catch (x) { document.getElementById('iqerr').textContent = x.message; }
    });
    const cid = 'iss-' + uid();
    elOr('iqsave').onclick = async () => {
      const v = id => (document.getElementById(id).value || '').trim(), er = m => { document.getElementById('iqerr').textContent = m; };
      if (!v('iqa')) return er('Say what is affected.');
      if (!v('iqi')) return er('Say what it has done to processing.');
      if (!risk) return er('Say whether product is at risk.');
      if (v('iqt') && !isFinite(Number(v('iqt')))) return er('Enter the cooler temperature as a number.');
      try {
        const out = await call({ action: 'issuelog', clientId: cid, data: photo, fields: { affected: v('iqa'), started: v('iqs'), impact: v('iqi'), risk: risk, temp: v('iqt'),
          called: v('iqc'), calledAt: v('iqca'), notes: v('iqn'), cost: v('iqcost'), stop: document.getElementById('iqstop').checked } });
        st.home.issues = out.open || []; save();
        const found = v('iqa') + ': ' + v('iqi').toLowerCase() + (v('iqn') ? '. ' + v('iqn') : '');
        showIssues(false, 'Logged. The facility manager and the owner are being told.' +
          (out.offerCorrective ? ' <b>Product is at risk:</b> <button class="btn alt" id="iqcorr" style="display:block;margin-top:8px">Open a corrective action for it</button>' : ''));
        const cb = document.getElementById('iqcorr'); if (cb) cb.onclick = () => showCorrective('', { id: out.id, found: found });
      } catch (e) { er(e.offline ? 'This needs signal. Try again in a moment.' : e.message); }
    };
    let data;
    try { data = await call({ action: 'issues' }); } catch (e) { const b = document.getElementById('iqlist'); if (b) b.innerHTML = '<div class="note bad">' + esc(e.offline ? 'The list needs signal.' : e.message) + '</div>'; return; }
    const draw = d2 => {
      const box = document.getElementById('iqlist'); if (!box || current !== 'issues') return;
      st.home.issues = d2.open || []; save();
      const row = (x, open) => '<div class="card' + (open ? (x.stop || x.risk ? ' alert red' : ' alert amber') : '') + '" data-iq="' + esc(x.id) + '"><b>' + esc(x.affected) + '</b> <span class="pill' + (open ? ' wait' : '') + '">' + (open ? 'Open' : 'Fixed') + '</span>' +
        '<div class="status">' + esc(x.impact) + (x.risk ? ' · product at risk' : '') + (x.temp ? ' · cooler ' + esc(x.temp) + '°F' : '') + ' · since ' + esc(x.started) + (x.by ? ' · logged by ' + esc(x.by) : '') + '</div>' +
        (x.called ? '<div class="status">Called: ' + esc(x.called) + (x.calledAt ? ' at ' + esc(x.calledAt) : '') + '</div>' : '') +
        (x.notes ? '<div>' + esc(x.notes) + '</div>' : '') + (x.photo ? '<div class="status">A photo is saved with it.</div>' : '') +
        (x.cost ? '<div class="status">Cost or invoice: ' + esc(x.cost) + '</div>' : '') +
        (open && x.stop ? '<div class="note bad" data-iqstop><b>Processing is stopped until this is fixed.</b>' + (isMgr() ? ' <button class="btn ghost" data-iqclear="' + esc(x.id) + '" style="display:block;margin-top:6px">Clear the stop (processing can go on)</button>' : ' A manager can clear it.') + '</div>' : '') +
        (open && x.stopCleared ? '<div class="status">Stop cleared by ' + esc(x.stopCleared) + '</div>' : '') +
        (open ? '<button class="btn" data-iqfix="' + esc(x.id) + '" style="margin-top:8px">Mark it fixed</button> <button class="btn ghost" data-iqcost="' + esc(x.id) + '" style="margin-top:8px">Add a cost or invoice note</button>'
          : '<div class="status">Fixed ' + esc(x.fixedAt) + (x.fixedBy ? ' by ' + esc(x.fixedBy) : '') + ': ' + esc(x.done) + '</div>' +
            '<button class="btn ghost" data-iqcost="' + esc(x.id) + '" style="margin-top:8px">Add a cost or invoice note</button>') +
        '<div class="form" data-iqf="' + esc(x.id) + '"></div></div>';
      box.innerHTML = '<h2>Open (' + d2.open.length + ')</h2>' + (d2.open.length ? d2.open.map(x => row(x, true)).join('') : '<p class="status" id="iqnone">Nothing is open.</p>') +
        (d2.fixed.length ? '<h2>Fixed lately</h2>' + d2.fixed.map(x => row(x, false)).join('') : '');
      const send = async (fields, er) => { try { draw(await call({ action: 'issueupdate', fields: fields })); refresh(true); } catch (e) { (er || toast)(e.offline ? 'This needs signal. Try again in a moment.' : e.message); } };
      box.querySelectorAll('[data-iqclear]').forEach(b => b.onclick = () => send({ id: b.dataset.iqclear, unblock: true }));
      box.querySelectorAll('[data-iqfix]').forEach(b => b.onclick = () => {
        const f = box.querySelector('[data-iqf="' + b.dataset.iqfix + '"]');
        f.innerHTML = '<div data-keep><label>What was done to fix it?</label><textarea id="iqdone" maxlength="1000"></textarea>' +
          '<label>Fixed at</label><input id="iqfat" type="text" value="' + esc(stamp()) + '"><label>Cost or invoice note <span class="hint">optional</span></label><input id="iqfcost" type="text" maxlength="300">' +
          '<div class="err" id="iqferr"></div><button class="btn" id="iqfsave" style="margin-top:8px">It is fixed</button> <button class="btn ghost" id="iqfx">Cancel</button></div>';
        elOr('iqfx').onclick = () => { f.innerHTML = ''; };
        elOr('iqfsave').onclick = () => { const done = document.getElementById('iqdone').value.trim(), er = m => { document.getElementById('iqferr').textContent = m; };
          if (!done) return er('Say what was done to fix it.');
          send({ id: b.dataset.iqfix, fix: true, done: done, fixedAt: document.getElementById('iqfat').value.trim(), cost: document.getElementById('iqfcost').value.trim() }, er); };
      });
      box.querySelectorAll('[data-iqcost]').forEach(b => b.onclick = () => {
        const f = box.querySelector('[data-iqf="' + b.dataset.iqcost + '"]');
        f.innerHTML = '<div data-keep><label>Cost or invoice note</label><input id="iqcnote" type="text" maxlength="300"><div class="err" id="iqcerr"></div>' +
          '<button class="btn" id="iqcsave" style="margin-top:8px">Save the note</button> <button class="btn ghost" id="iqcx">Cancel</button></div>';
        elOr('iqcx').onclick = () => { f.innerHTML = ''; };
        elOr('iqcsave').onclick = () => { const c = document.getElementById('iqcnote').value.trim(), er = m => { document.getElementById('iqcerr').textContent = m; };
          if (!c) return er('Type the cost or the invoice number.');
          send({ id: b.dataset.iqcost, cost: c }, er); };
      });
    };
    draw(data);
  }

  /* Read the day's records back: what an inspector asks to see. */
  async function showRecords() {
    ssopCss();
    frame('records', 'Sanitation records', '<div id="rc"><p class="status">Loading…</p></div>');
    let out;
    try { out = await call({ action: 'ssop' }); }
    catch (e) { document.getElementById('rc').innerHTML = '<div class="note bad">' + esc(e.offline ? 'Needs signal.' : e.message) + '</div>'; return; }
    const lines = (f, showFix) => f.lines.map(l => '<div class="ln' + (/^(U|N|No)$/.test(l.status) ? ' n' : '') + '">' +
      esc(l.status) + ' · ' + esc(l.item) + (l.note ? ' — ' + esc(l.note) : '') +
      (showFix && /^U$/.test(l.status) ? ' [' + FIXES.filter(x => l[x[0]]).map(x => x[1]).join(', ') + (l.released ? '' : ' — NOT RELEASED') + ']' : '') + '</div>').join('');
    const form = (f, showFix) => '<div class="rec"><b>' + esc(f.time || '') + ' · ' + esc(f.initials) + '</b>' +
      '<div class="status">' + esc(f.staff) + '</div>' + lines(f, showFix) + '</div>';
    const corr = c => '<div class="rec"><b>' + esc(c.time) + ' · Part ' + esc(c.parts) + ' · ' + esc(c.initials) + '</b>' +
      (c.found ? '<div class="ln n">Found: ' + esc(c.found) + '</div>' : '') +
      ['i1', 'i2', 'ii1', 'ii2', 'iii1', 'iii3', 'iii5', 'iii7'].filter(k => c[k]).map(k => '<div class="ln">' + esc(c[k]) + '</div>').join('') +
      (c.iii2 ? '<div class="ln">Sanitary conditions restored: ' + esc(c.iii2) + ' · Prevent recurrence: ' + esc(c.iii4) + ' · SSOP re-evaluated: ' + esc(c.iii6) + '</div>' : '') + '</div>';
    document.getElementById('rc').innerHTML =
      '<p class="status">' + esc(out.date) + '</p>' +
      '<div class="card">' + masthead('Pre-Operational Sanitation Record') +
      (out.preop.length ? out.preop.map(f => form(f, true)).join('') : '<div class="note bad">No pre-op record today. Nothing should be on the table until there is one.</div>') + '</div>' +
      '<div class="card">' + masthead('Processing Operational Sanitation Record') +
      (out.op.length ? out.op.map(f => form(f, false)).join('') : '<p class="status">No record yet today.</p>') + '</div>' +
      '<div class="card">' + masthead('End-of-Shift Close-Out Record') +
      ((out.closeout && out.closeout.length) ? out.closeout.map(f => form(f, false)).join('') : '<p class="status">Not closed out yet today.</p>') + '</div>' +
      '<div class="card">' + masthead('Sanitation Corrective Action Form') +
      (out.corrective.length ? out.corrective.map(corr).join('') : '<p class="status">None today.</p>') + '</div>';
  }


  /* ---------- Temp Stick sensors ----------
   * Three Temp Stick Pro units with external probes (Joe ordered them 1 Nov 2026): one in cold
   * storage and one in each MHU. No freezer sensors — the freezers are not sited yet, so freezer
   * temperatures stay hand-logged in the Log book until they are.
   *
   * The sensors send their own texts and emails, and those stay on: they are the fast path. This
   * screen exists for the three things the sensors cannot do for themselves — say which physical
   * space each one is in, show whether each is actually still talking, and prove it was cold.
   */
  async function showSensors() {
    frame('sensors', 'Sensors', '<div id="sn"><p class="status">Loading…</p></div>');
    let out;
    try { out = await call({ action: 'sensors' }); }
    catch (e) { document.getElementById('sn').innerHTML = '<div class="note bad">' + esc(e.offline ? 'Needs signal.' : e.message) + '</div>'; return; }
    const box = document.getElementById('sn');
    const chip = (s) => s.offline ? '<span class="tag prv">OFFLINE</span>' : s.silent ? '<span class="tag prv">QUIET</span>'
      : s.over ? '<span class="tag prv">OVER LIMIT</span>' : '<span class="tag don">OK</span>';
    const mins = m => m === null ? 'never' : m < 2 ? 'just now' : m < 90 ? m + ' min ago' : Math.round(m / 60) + ' h ago';
    const one = s => '<div class="card' + (s.over || s.offline || s.silent ? ' red' : '') + '">' +
      '<b>' + esc(s.space || s.name) + '</b> ' + chip(s) +
      '<div class="status">' + esc(s.name) + ' · ' + esc(s.id) + (s.space ? '' : ' · <b>not placed yet</b>') + '</div>' +
      '<div class="tiles">' + tile(s.f === null ? '—' : s.f + '°', 'Now' + (s.limit !== null ? ' (max ' + s.limit + '°)' : '')) +
      tile(s.humidity === null ? '—' : s.humidity + '%', 'Humidity') +
      tile(s.battery === null ? '—' : s.battery + '%', 'Battery') +
      tile(mins(s.minsAgo), 'Last heard') + '</div>' +
      (s.reads === 'Body' ? '<div class="note warn"><b>No probe reading.</b> This is reporting the air around the sensor body, not inside the unit. Check the probe is plugged in and switched on in the Temp Stick app.</div>' : '') +
      (s.lowBattery ? '<div class="note warn">Battery at ' + s.battery + '%. Change it before the sensor stops reporting.</div>' : '') +
      (s.silent && !s.offline ? '<div class="note bad">Nothing heard for ' + mins(s.minsAgo) + '. Log temperatures by hand until it is back.</div>' : '') +
      (out.manager ? '<div style="margin-top:8px"><label>Where is it?</label>' +
        '<select data-sid="' + esc(s.id) + '"><option value="">— not placed —</option>' +
        out.spaces.map(sp => '<option value="' + esc(sp.space) + '"' + (sp.space === s.space ? ' selected' : '') + (sp.covered && sp.space !== s.space ? ' disabled' : '') + '>' +
          esc(sp.space) + ' (never above ' + sp.limit + '°F)' + (sp.covered && sp.space !== s.space ? ' — taken' : '') + '</option>').join('') +
        '</select></div>' : (s.space ? '' : '<div class="status">A manager needs to say where this one is.</div>'));
    const waiting = out.spaces.filter(sp => !sp.covered);
    box.innerHTML =
      (!out.keySet ? '<div class="note bad"><b>No API key set.</b> Put the Temp Stick key in the script\'s properties as TEMPSTICK_KEY. Until then nothing is read automatically and temperatures have to be logged by hand.</div>'
        : !out.on ? '<div class="note warn"><b>Monitoring is switched off</b> in Settings (Temp Stick monitoring). Nothing is being recorded.</div>' : '') +
      (out.sensors.length ? out.sensors.map(one).join('')
        : '<div class="card"><p class="status">No sensor has reported yet. A new Temp Stick shows up here within about 15 minutes of being set up on WiFi — there is nothing to type in, it finds itself.</p></div>') +
      (waiting.length ? '<div class="card"><b>No sensor yet</b><div class="status">' + esc(waiting.map(sp => sp.space).join(', ')) +
        '. These still need a temperature written down in the Log book.</div></div>' : '') +
      '<div class="card"><b>The record</b><div class="status">Every reading is summarised into one row a day for each space — low, high, average, and how long it was above the limit. That is the record an inspector asks for, and it lives in the Facility Log, not in the Temp Stick account.</div>' +
      '<button class="btn" id="sn-rec">The temperature record</button></div>';
    box.querySelectorAll('select[data-sid]').forEach(sel => sel.onchange = async () => {
      const id = sel.dataset.sid, space = sel.value;
      sel.disabled = true;
      try { await call({ action: 'assignsensor', id: id, space: space }); showSensors(); }
      catch (e) { sel.disabled = false; toast(e.message, false); }
    });
    const rb = document.getElementById('sn-rec'); if (rb) rb.onclick = () => showTempRecord();
  }

  /** The permanent temperature record: one row a day per space. Printable, and it is the answer to
      "show me it was cold", which a live dashboard cannot give. */
  async function showTempRecord(days) {
    const n = days || 30;
    frame('temprecord', 'Temperature record', '<div id="tr"><p class="status">Loading…</p></div>');
    let out;
    try { out = await call({ action: 'temprecord', days: n }); }
    catch (e) { document.getElementById('tr').innerHTML = '<div class="note bad">' + esc(e.offline ? 'Needs signal.' : e.message) + '</div>'; return; }
    const byDate = {};
    (out.rows || []).forEach(r => { (byDate[r.date] = byDate[r.date] || []).push(r); });
    const dates = Object.keys(byDate).sort().reverse();
    const row = r => '<div class="trow' + (r.runOver >= 240 ? ' bad' : r.minsOver ? ' warnrow' : '') + '">' +
      '<div><b>' + esc(r.space) + '</b><div class="status">' +
      r.readings + ' readings · low ' + r.low + '° · average ' + r.avg + '°' +
      (r.minsOver ? ' · <b>' + r.minsOver + ' min above ' + r.limit + '°</b>' + (r.runOver ? ' (longest run ' + (r.runOver >= 60 ? Math.round(r.runOver / 60 * 10) / 10 + ' h' : r.runOver + ' min') + ')' : '') : ' · never above ' + r.limit + '°') +
      (r.offline ? ' · ' + r.offline + ' uploaded late' : '') + '</div></div>' +
      '<div class="tval">' + r.high + '°</div></div>';
    document.getElementById('tr').innerHTML =
      '<div class="card">' + masthead('Temperature Record') +
      '<div class="status">The high of each day is the number on the right. A day is flagged when any reading went above the space\'s limit, and flagged red when it stayed above it for four hours or more, which is the point the procedure says a manager decides what is kept.</div></div>' +
      (dates.length ? dates.map(d => '<div class="card"><b>' + esc(d) + '</b>' + byDate[d].map(row).join('') + '</div>').join('')
        : '<div class="card"><p class="status">Nothing recorded yet. A day appears here once a sensor has been placed and has reported for it.</p></div>') +
      (dates.length >= 1 ? '<div class="card"><button class="btn alt" id="tr-more">Show the last ' + (n >= 365 ? 400 : n >= 90 ? 365 : 90) + ' days</button></div>' : '');
    const mb = document.getElementById('tr-more');
    if (mb) mb.onclick = () => showTempRecord(n >= 365 ? 400 : n >= 90 ? 365 : 90);
  }

  /* ---------- start ---------- */
  /* Register, and say so when a newer copy has taken over.

     An update used to arrive silently, which meant nobody could tell whether a phone was running
     the fix or yesterday's app — on 6 November that cost two rounds of "it still does it" against
     a version that no longer existed. The reload is offered rather than taken: a processor may be
     halfway through a check-in, and throwing that away to be a few minutes more current is the
     wrong trade. Checked again whenever the app is brought back to the front, which on an iPad at
     a bench is many times a day. */
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').then(reg => {
      if (!reg) return;
      const check = () => { try { reg.update(); } catch (e) {} };
      document.addEventListener('visibilitychange', () => { if (!document.hidden) check(); });
      setInterval(check, 15 * 60000);
    }).catch(() => {});
    let reloading = false;
    /* Was a service worker already running this page when it loaded? On a first-ever open (a new
       phone, or after the site data is cleared) there is none. sw.js then installs, calls
       skipWaiting() and clients.claim(), and the browser fires `controllerchange` — which is the
       first copy arriving, not a newer one. The bar came up anyway, saying "a newer version is
       ready" on a brand-new install and sitting over the bottom 136 px of the screen, Save
       buttons included, until somebody dismissed it (found 11 November; it was also why eighteen
       browser suites failed on a clean machine). That one takeover is ignored. Every takeover
       after it is a real update and shows the bar as before. */
    let hadController = !!navigator.serviceWorker.controller;
    /* This used to write the notice into #msg at the top of the screen and then scrollTo(0, 0) to
       be sure it was seen — which threw whoever was reading down the board straight back to the
       first card, every single time a version shipped. Six shipped in one evening and Joe met it
       six times (9 Nov): "the glitch that sends me to the top of the screen is back."

       Nothing now moves the page. The notice comes up as a bar across the bottom, where it can be
       read without going anywhere, and it waits: a reload mid-form would lose what is typed, so
       the decision stays the person's. Not now dismisses it; the new version is already waiting
       and arrives on the next ordinary reload either way. */
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadController) { hadController = true; return; }   // the first install taking over: nothing is newer
      if (reloading || document.getElementById('swbar')) return;
      const bar = document.createElement('div');
      bar.id = 'swbar';
      bar.innerHTML = '<div><b>A newer version of the app is ready.</b> Nothing is lost by ' +
        'reloading — anything waiting to send goes with it.</div>' +
        '<div class="swrow"><button class="btn" id="swgo">Reload now</button>' +
        '<button class="btn ghost" id="swno">Not now</button></div>';
      document.body.appendChild(bar);
      // Lift the toast clear so a message and this bar never sit on top of each other.
      const t = document.getElementById('toast');
      if (t) t.style.bottom = '150px';
      const close = () => { bar.remove(); if (t) t.style.bottom = ''; };
      elOr('swgo').onclick = () => { reloading = true; location.reload(); };
      elOr('swno').onclick = close;
    });
  }
  /* Square may have just reopened us with a payment result. Read it before anything draws, so a
     cold start after the jump still finishes the job rather than losing it. */
  const sqBack = (() => { try { return squareReturn(); } catch (e) { return null; } })();
  if (st.pin && st.staff) {
    if (sqBack) { showDesk(); refresh(true); setTimeout(() => squareFinish(sqBack), 400); }
    else if (pendingBand) { const b = pendingBand; pendingBand = null; showDeer(b); refresh(true); }
    else { showHome(); refresh(true); if (pendingTap) { const t = pendingTap; pendingTap = null; openFromTag(t); } }
    flush();
  } else showLogin(pendingBand ? 'Sign in to see band ' + pendingBand + '.' : '');
  window.addEventListener('hashchange', () => { const m = location.hash.match(/[#&]d=([^&]+)/); if (m && st.staff) { rackView = /[#&]r=1/.test(location.hash) ? band(decodeURIComponent(m[1])) : null; history.replaceState(null, '', location.pathname); showDeer(decodeURIComponent(m[1])); } });
})();
