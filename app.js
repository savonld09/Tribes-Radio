// Tribes Radio listener app
const C = window.RADIO_CONFIG;
const $ = s => document.querySelector(s);
const audio = $('#audio');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ---------------------------------------------------------------- state
const PAYWALL = !!(C.supabaseUrl && C.supabaseAnonKey);
let supabase = null;
let user = null;           // signed-in Supabase user
let subscribed = false;    // has an active subscription
let cur = null;            // current station object
let wantPlaying = false;   // user pressed play (used for auto-reconnect)
let retries = 0;
let npTimer = null;
let switching = false;     // true while changing the stream source
let hbTimer = null;        // one-stream limit: 30-sec heartbeat
let lastToken = null;      // last login token, used to release the slot on page close
let sponsor = null;        // KAN-26: sponsor shown in the banner right now
const SID = (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(36).slice(2)); // this tab's session id
const PLAYING_ELSEWHERE = 'Playing on another device. Press play here to switch it to this device.';

// ---------------------------------------------------------------- helpers
function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), 2200);
}
const canPlay = st => !PAYWALL || st.free || subscribed;
const setAccent = col => document.documentElement.style.setProperty('--accent', col || C.color);

// ---------------------------------------------------------------- branding
document.title = C.name;
$('#radioName').textContent = C.name;
$('#tagline').textContent = C.tagline;
$('#logoTxt').textContent = C.logo;
$('#miniSub').textContent = C.name;
setAccent(C.color);

// ---------------------------------------------------------------- stations
function renderStations() {
  // this line turns each station into a chuck of button html and inner html = puts all of those buttons onto the page inside the stations element
  $(`#stations`).innerHTML = C.stations.map((st, i) => {
    // this compares the stations id with cur to see if it is currently playing
    const on = cur && cur.id === st.id;
    // this line creates an empty tag for each station
    let tag = '';
    //this line creates a condition that if it is on it gets tagged as LIVE
    if (on && wantPlaying) tag = '<span class="badge">LIVE</span>';
    // this line  creates a condition that if there is a pay wall on a locked channel it receives a lock tag and the user is not subscribed
    else if (PAYWALL && !st.free && !subscribed) tag = '<span class="lock">🔒 Subscribers</span>';
    // this line creates a condition that if theres a paywall and its a free channel it creates a FREE tag
    else if (PAYWALL && st.free && !subscribed) tag = '<span class="free">FREE</span>';
    // this line starts the button, adds the class on so the button is highlighted, sets the stations color and stores the stations position for line 62
    return `<button class="station ${on ? 'on' : ''}" style="--c:${esc(st.color)}" data-i="${i}">
    <!-- this line creates a space to hold the above labels -->
  ${tag}   
      <!-- this line labels a frequency for each station that is just for display -->
      <div class="freq">${(88.1 + i * 1.6).toFixed(1)} FM</div>
      <!-- this tag makes the name safe to put into HTML so that it doesnt break the page -->
     <div class="nm">${esc(st.name)}</div>
      <!-- this tag creates different status labels for each station -->
     <div class="ct">${on ? 'Now listening' : 'Tap to tune in'}</div>
        <!-- this line generates the button -->
</button>`;
    // this line takes the list of HTML strings from .map() and glues them into one string so innerHTML can use it
  }).join('');
  // this line  finds each station button and gives them a 1 click option. when tapped it reads the data.i number, + turns text into a number, gets the matching station from C.stations and calls tune() to play it
  document.querySelectorAll('.station').forEach(b => b.onclick = () => tune(C.stations[+b.dataset.i]));
}

// ---------------------------------------------------------------- playback
async function streamUrl(st) {
  // Subscriber stations go through the stream lock with a fresh login token.
  if (C.streamGateUrl && !st.free) {
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    if (!token) return null;
    return `${C.streamGateUrl.replace(/\/$/, '')}/stream/${encodeURIComponent(st.id)}?token=${encodeURIComponent(token)}&sid=${encodeURIComponent(SID)}`;
  }
  if (!st.stream) return null;
  return st.stream + (st.stream.includes('?') ? '&' : '?') + 't=' + Date.now(); // jump to the live point
}

// ---------------------------------------------------------------- one-stream limit (TC-33 to TC-38)
// One paid stream per account. Pressing play takes over from the other device;
// automatic reconnects don't, so two devices can't keep stealing it back.
const gate = () => C.streamGateUrl.replace(/\/$/, '');
const needsSlot = st => !!(C.streamGateUrl && PAYWALL && st && !st.free);

async function gateToken() {
  const { data } = await supabase.auth.getSession();
  lastToken = data.session?.access_token || null;
  return lastToken;
}

// true = this device may play. false = another device is playing.
async function claimStream(st, takeover) {
  if (!needsSlot(st)) return true;
  const token = await gateToken();
  if (!token) return true; // signed out: start() already handles this
  try {
    const r = await fetch(`${gate()}/claim/${encodeURIComponent(st.id)}?token=${encodeURIComponent(token)}&sid=${encodeURIComponent(SID)}${takeover ? '&takeover=1' : ''}`, { cache: 'no-store' });
    return r.status !== 409;
  } catch (e) { return true; } // the Worker still checks on /stream
}

function startHeartbeat() {
  stopHeartbeat();
  if (!needsSlot(cur)) return;
  hbTimer = setInterval(async () => {
    if (!wantPlaying || !needsSlot(cur)) return stopHeartbeat();
    const token = await gateToken();
    if (!token) return;
    try {
      const r = await fetch(`${gate()}/heartbeat?token=${encodeURIComponent(token)}&sid=${encodeURIComponent(SID)}`, { cache: 'no-store' });
      if (r.status === 409) playingElsewhere();
    } catch (e) { /* offline: the stream's own reconnect handles it */ }
  }, 30000);
}
function stopHeartbeat() { clearInterval(hbTimer); hbTimer = null; }

// Frees the slot right away so another device can play (stop, pause, close tab)
function releaseStream() {
  stopHeartbeat();
  if (!C.streamGateUrl || !lastToken) return;
  try {
    fetch(`${gate()}/release?token=${encodeURIComponent(lastToken)}&sid=${encodeURIComponent(SID)}`, { keepalive: true, cache: 'no-store' }).catch(() => { });
  } catch (e) { }
}

function playingElsewhere() {
  stopHeartbeat();
  wantPlaying = false; clearTimeout(waitTimer); setLoading(false);
  if (audio.getAttribute('src')) { audio.pause(); audio.removeAttribute('src'); audio.load(); }
  $('#err').textContent = PLAYING_ELSEWHERE;
  updateIcons(); renderStations();
}

// KAN-15: one place for the offline message
function offlineNotice() {
  $('#err').textContent = wantPlaying
    ? "You're offline. We'll reconnect when you're back."
    : "You're offline. Connect to the internet to listen.";
  updateIcons();
}

// KAN-14: AzuraCast plays fallback static when a station is offline, so check before playing.
// Fails open: if the check itself fails, we still try to play.
async function isOnline(st) {
  const url = npUrl(st);
  if (!url) return true;
  try {
    const r = await fetch(url, { cache: 'no-store' });
    if (!r.ok) return true;
    const d = await r.json();
    return d.is_online !== false;
  } catch (e) { return true; }
}

function offAir() {
  wantPlaying = false; setLoading(false); releaseStream();
  if (audio.getAttribute('src')) { audio.pause(); audio.removeAttribute('src'); audio.load(); }
  $('#npTitle').textContent = 'Off air';
  $('#npArtist').textContent = 'This station is offline right now. Try another station.';
  updateIcons(); renderStations();
}

async function tune(st) {
  if (!navigator.onLine) return offlineNotice();
  if (!canPlay(st)) return openSubscribe(st);
  cur = st; retries = 0;
  loadSponsor(); // KAN-26: sponsor for this station
  try { localStorage.setItem('tr_station', st.id); } catch (e) { } // TC-43: remember the last station
  showStation(st, 'Live on ' + st.name, 'Tuning in…');
  await start();
}

// Fills in the now-playing card for a station (used by tune and by restoring the last station)
function showStation(st, label, title, keepArt) {
  setAccent(st.color);
  $('#artName').textContent = st.name;
  $('#npLabel').textContent = label;
  $('#npStation').innerHTML = `<b>${esc(st.name)}</b> · ${esc(C.name)}`;
  $('#npTitle').textContent = title;
  $('#npArtist').textContent = '';
  $('#miniTitle').textContent = st.name;
  $('#miniSub').textContent = C.name;
  if (!keepArt) setArt(null);
  renderStations();
  startNowPlaying();
}

// TC-43: on reopen, show the last station ready to play (no autoplay) after ? station=<id> is checked first
function restoreStation() {
  // The deep link
  const linkId = (new URLSearchParams(location.search).get('station'));
  const linkSt = C.stations.find(s => s.id === linkId);
  if (linkSt) {
    cur = linkSt;
    showStation(linkSt, 'Ready: ' + linkSt.name, 'Press play');
    return;
  }

  // Last played
  let id = null;
  try { id = localStorage.getItem('tr_station'); } catch (e) { }
  const st = id && C.stations.find(s => s.id === id);
  if (!st) return;
  cur = st;
  showStation(st, 'Last played: ' + st.name, 'Press play', true); // keep the art index.html started loading
}

async function start(auto) {
  if (!cur) return;
  if (!navigator.onLine) { setLoading(false); return offlineNotice(); }
  $('#err').textContent = '';
  const url = await streamUrl(cur);
  if (!url) {
    wantPlaying = false; updateIcons();
    $('#npTitle').textContent = 'Off air';
    $('#npArtist').textContent = PAYWALL && !cur.free && !user
      ? 'Sign in to listen.'
      : 'This station has no stream address yet. Add it in config.js.';
    return;
  }
  if (!(await isOnline(cur))) return offAir();
  if (needsSlot(cur)) { if (!(await claimStream(cur, !auto))) return playingElsewhere(); }
  else releaseStream(); // switched to a free station
  wantPlaying = true;
  setLoading(true);
  switching = true;
  audio.src = url;
  try { await audio.play(); } catch (e) { switching = false; setLoading(false); wantPlaying = false; }
  updateIcons(); renderStations();
}

// KAN-27: mute before tearing the stream down so the browser
// can't play the broken last chunk as a burst of static
function silence() {
  audio.muted = true;
  audio.pause();
}

function stop() {
  wantPlaying = false;
  releaseStream();
  silence();
  audio.removeAttribute('src'); audio.load(); // drop the connection; live radio resumes at "now"
  setLoading(false); updateIcons(); renderStations();
}

// KAN-11: pause from the lock screen without ending the media session
function softPause() {
  wantPlaying = false;
  releaseStream();
  clearTimeout(waitTimer);
  silence();
  setLoading(false); updateIcons(); renderStations();
}

function togglePlay() {
  if (wantPlaying) return stop();
  if (cur && !canPlay(cur)) return openSubscribe(cur);
  if (!cur) {
    const first = C.stations.find(canPlay) || C.stations[0];
    return tune(first);
  }
  start();
}

function step(dir) {
  const list = C.stations.filter(canPlay);
  if (!list.length) return;
  const i = cur ? list.findIndex(s => s.id === cur.id) : -1;
  tune(list[(i + dir + list.length) % list.length]);
}

audio.addEventListener('playing', () => { clearTimeout(waitTimer); setLoading(false); retries = 0; $('#err').textContent = ''; updateIcons(); if (wantPlaying) startHeartbeat(); });
// KAN-13: if the browser pauses on its own (headphones unplugged), update our state
audio.addEventListener('pause', () => {
  if (wantPlaying && !switching && navigator.onLine) {
    wantPlaying = false; clearTimeout(waitTimer); setLoading(false);
  }
  updateIcons(); renderStations();
});
audio.addEventListener('error', reconnect);
audio.addEventListener('ended', reconnect);
audio.addEventListener('stalled', () => { if (wantPlaying) setTimeout(() => { if (audio.paused && wantPlaying) reconnect(); }, 8000); });
// KAN-7: tell the listener when the connection drops, and resume when it's back
window.addEventListener('offline', () => {
  if (wantPlaying) $('#err').textContent = "You're offline. We'll reconnect when you're back.";
});
window.addEventListener('online', () => {
  if (wantPlaying) { retries = 0; $('#err').textContent = 'Reconnecting…'; start(true); }
});
// If the stream is stuck buffering for 8 seconds, treat it as a drop
let waitTimer = null;
audio.addEventListener('waiting', () => {
  clearTimeout(waitTimer);
  waitTimer = setTimeout(() => { if (wantPlaying) reconnect(); }, 8000);
});

function reconnect() {
  if (!wantPlaying || !audio.getAttribute('src')) return;
  // Offline: don't use up retries. The 'online' handler reconnects when the connection is back.
  if (!navigator.onLine) { clearTimeout(waitTimer); return offlineNotice(); }
  if (retries >= 5) {
    wantPlaying = false; setLoading(false); updateIcons();
    $('#err').textContent = PAYWALL && !cur.free && !subscribed
      ? 'Your subscription is not active. Subscribe to keep listening.'
      : "Can't reach this station right now. Try again in a minute.";
    return;
  }
  retries++;
  $('#err').textContent = 'Reconnecting…';
  setTimeout(() => start(true), 1500 * retries);
}

function setLoading(on) { $('#playBtn').classList.toggle('loading', on && wantPlaying); }

function updateIcons() {
  const playing = wantPlaying;
  const path = playing ? '<path d="M6 4h4v16H6zM14 4h4v16h-4z"/>' : '<path d="M7 4v16l13-8z"/>';
  $('#playIco').innerHTML = path; $('#miniIco').innerHTML = path;
  $('#playBtn').setAttribute('aria-label', playing ? 'Stop' : 'Play');
  $('#hero').classList.toggle('playing', playing && !audio.paused);
  $('#liveBadge').classList.toggle('on', playing);
  if ('mediaSession' in navigator) navigator.mediaSession.playbackState = playing ? 'playing' : 'paused';
}

$('#playBtn').onclick = togglePlay;
$('#miniPlay').onclick = togglePlay;
$('#nextBtn').onclick = () => step(1);
$('#miniNext').onclick = () => step(1);
$('#prevBtn').onclick = () => step(-1);
$('#vol').oninput = e => { audio.volume = +e.target.value; };

if ('mediaSession' in navigator) {
  const ms = navigator.mediaSession;
  const h = (a, f) => { try { ms.setActionHandler(a, f); } catch (e) { } };
  h('play', () => { if (!wantPlaying) { if (cur) start(); else togglePlay(); } });
  h('pause', () => { if (wantPlaying) softPause(); });
  h('stop', stop);
  h('nexttrack', () => step(1));
  h('previoustrack', () => step(-1));
}

// ---------------------------------------------------------------- now playing (AzuraCast)
function npUrl(st) {
  if (C.streamGateUrl) return `${C.streamGateUrl.replace(/\/$/, '')}/nowplaying/${encodeURIComponent(st.id)}`;
  return st.nowPlaying || null;
}

function startNowPlaying() {
  clearInterval(npTimer);
  fetchNowPlaying();
  npTimer = setInterval(fetchNowPlaying, 15000);
}

async function fetchNowPlaying() {
  if (!cur) return;
  const st = cur, url = npUrl(st);
  if (!url) { showSong(null); return; }
  try {
    const r = await fetch(url, { cache: 'no-store' });
    if (!r.ok) throw 0;
    const d = await r.json();
    if (cur !== st) return;
    if (d.is_online === false) { if (wantPlaying || $('#npTitle').textContent !== 'Off air') offAir(); return; }
    showSong(d.now_playing?.song, d.playing_next?.song, d.song_history || []);
  } catch (e) { /* keep last info */ }
}

function showSong(song, next, history) {
  if (!song) {
    if ($('#npTitle').textContent === 'Tuning in…') { $('#npTitle').textContent = cur.name; $('#npArtist').textContent = C.name; }
    return;
  }
  $('#npTitle').textContent = song.title || cur.name;
  $('#npArtist').textContent = song.artist || '';
  $('#miniTitle').textContent = song.title || cur.name;
  $('#miniSub').textContent = (song.artist ? song.artist + ' · ' : '') + cur.name;
  document.title = (song.title ? song.title + ' · ' : '') + C.name;
  setArt(song.art);
  if ('mediaSession' in navigator) {
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: song.title || cur.name, artist: song.artist || '', album: cur.name + ' · ' + C.name,
        artwork: song.art ? [{ src: song.art, sizes: '512x512' }] : [{ src: 'icon-512.png', sizes: '512x512', type: 'image/png' }],
      });
    } catch (e) { }
  }
  const row = s => `<div class="row">${s.art ? `<img src="${esc(s.art)}" alt="" loading="lazy">` : '<div class="ph"></div>'}
    <div class="t"><b>${esc(s.title)}</b><span>${esc(s.artist || '')}</span></div></div>`;
  $('#nextList').innerHTML = next ? row(next) : '<div class="empty">Coming up soon.</div>';
  $('#histList').innerHTML = history.length ? history.slice(0, 5).map(h => row(h.song || h)).join('') : '<div class="empty">Nothing yet.</div>';
}

function setArt(src) {
  const img = $('#artImg'), art = $('#art');
  if (!src) { img.hidden = true; art.classList.remove('has-img'); return; }
  img.onload = () => {
    img.hidden = false; art.classList.add('has-img');
    // Remember it so index.html can start loading it at once on the next visit (LCP)
    try { if (cur && /^https:\/\//.test(src)) localStorage.setItem('tr_art', JSON.stringify({ s: cur.id, u: src })); } catch (e) { }
  };
  img.onerror = () => { img.hidden = true; art.classList.remove('has-img'); };
  img.src = src;
}

// ---------------------------------------------------------------- dialogs
function openModal(html) {
  $('#sheet').innerHTML = `<button class="x" aria-label="Close">✕</button>` + html;
  $('#sheet .x').onclick = closeModal;
  $('#modal').classList.add('open');
}
function closeModal() { $('#modal').classList.remove('open'); }
$('#modal').addEventListener('click', e => { if (e.target.id === 'modal') closeModal(); });

// KAN-29: browsers accept "name@gma" as a valid email, so also require a full domain with an ending like .com.
const EMAIL_RE = /^[^\s@]+@(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+(?:[a-z]{2,}|xn--[a-z0-9-]+)$/i;
const isFullEmail = email => EMAIL_RE.test(email);
const FULL_EMAIL_MSG = 'Please enter your full email, like you@example.com.';

// Inline form errors in the app's own style, instead of the browser's pop-ups. Each field needs a matching
// <p class="field-error" id="{field id}-error">. errors = { fieldId: message }. Returns true when there are none.
function showFieldErrors(form, errors) {
  form.querySelectorAll('.field-error').forEach(box => {
    const field = $('#' + box.id.replace(/-error$/, ''));
    box.textContent = errors[field.id] || '';
    if (errors[field.id]) field.setAttribute('aria-invalid', 'true'); else field.removeAttribute('aria-invalid');
  });
  const first = form.querySelector('[aria-invalid="true"]');
  if (first) first.focus();
  return !first;
}
// Clears a field's error as soon as the person starts fixing it.
function clearErrorOnInput(form) {
  form.addEventListener('input', e => {
    const box = $('#' + e.target.id + '-error');
    if (box) { box.textContent = ''; e.target.removeAttribute('aria-invalid'); }
  });
}

function openSignIn(reason) {
  openModal(`<h3>Sign in</h3>
    <p>${esc(reason || 'Enter your email and we\'ll send you a sign-in link. No password needed.')}</p>
    <form class="stack" id="signinForm" novalidate>
      <input type="email" id="email" placeholder="you@example.com" aria-label="Email" required autocomplete="email" aria-describedby="email-error">
      <p class="field-error" id="email-error" aria-live="polite"></p>
      <button class="btn primary block" id="sendLink">Email me a sign-in link</button>
    </form>`);
  clearErrorOnInput($('#signinForm'));
  $('#signinForm').onsubmit = async e => {
    e.preventDefault();
    const email = $('#email').value.trim();
    const errors = {};
    if (!email) errors.email = 'Please enter your email.';
    else if (!isFullEmail(email)) errors.email = FULL_EMAIL_MSG;
    if (!showFieldErrors(e.target, errors)) return;
    $('#sendLink').disabled = true; $('#sendLink').textContent = 'Sending…';
    const { error } = await supabase.auth.signInWithOtp({ email, options: { emailRedirectTo: location.origin + location.pathname } });
    if (error) { $('#sendLink').disabled = false; $('#sendLink').textContent = 'Email me a sign-in link'; return toast(error.message); }
    openModal(`<h3>Check your email</h3><p>We sent a sign-in link to <b>${esc(email)}</b>. Open it on this phone and you'll come right back here, signed in.</p>
      <button class="btn block" onclick="document.getElementById('modal').classList.remove('open')">OK</button>`);
  };
}

function openSubscribe(st) {
  if (!user) return openSignIn(st ? `${st.name} is for subscribers. Sign in first, then subscribe for ${C.price}.` : null);
  openModal(`<h3>Subscribe</h3>
    <div class="price">${esc(C.price)}</div>
    <ul>
      <li>Every station: R&B, Rap, Women's Hour and more</li>
      <li>24/7 Hebrew Israelite music</li>
      <li>Supports the artists and the station</li>
      <li>No ad breaks on R&B, Rap, Sisters and Feast Days</li>
      <li>Cancel anytime</li>
    </ul>
    <button class="btn primary block" id="goPay">Continue to payment</button>
    <div class="small">Secure checkout by Stripe</div>`);
  $('#goPay').onclick = () => {
    if (!C.stripePaymentLink) return toast('Payment link not set up yet');
    const u = new URL(C.stripePaymentLink);
    u.searchParams.set('client_reference_id', user.id);
    if (user.email) u.searchParams.set('prefilled_email', user.email);
    location.href = u.toString();
  };
}

function openAccount() {
  openModal(`<h3>Your account</h3>
    <p>${esc(user.email || '')}<br>Status: <b style="color:var(--text)">${subscribed ? 'Subscribed ✓' : 'Free listener'}</b></p>
    <div class="stack">
      ${subscribed
      ? (C.stripePortalLink ? `<a class="btn block" href="${esc(C.stripePortalLink)}">Manage or cancel subscription</a>` : '')
      : `<button class="btn primary block" id="accSub">Subscribe – ${esc(C.price)}</button>`}
      <button class="btn block" id="signOut">Sign out</button>
    </div>`);
  const s = $('#accSub'); if (s) s.onclick = () => openSubscribe();
  $('#signOut').onclick = async () => { try { localStorage.removeItem('tr_sub'); } catch (e) { } await supabase.auth.signOut(); closeModal(); toast('Signed out'); };
}

// ---------------------------------------------------------------- feedback
function openFeedback() {
  openModal(`<h3>Send feedback</h3>
    <p>Found a bug or have an idea? Tell us. We read every message.</p>
    <form class="stack" id="fbForm" novalidate>
      <select id="fbType" aria-label="Feedback type">
        <option value="bug">Something isn't working</option>
        <option value="idea">Idea or request</option>
        <option value="music">Music or station</option>
        <option value="other">Other</option>
      </select>
      <textarea id="fbMsg" maxlength="1000" required aria-label="Your message" aria-describedby="fbMsg-error" placeholder="What happened, or what would you like to see?"></textarea>
      <p class="field-error" id="fbMsg-error" aria-live="polite"></p>
      <input type="email" id="fbEmail" placeholder="Email (optional, if you'd like a reply)" autocomplete="email" aria-label="Email (optional)" aria-describedby="fbEmail-error" value="${esc(user?.email || '')}">
      <p class="field-error" id="fbEmail-error" aria-live="polite"></p>
      <button class="btn primary block" id="fbSend">Send</button>
    </form>`);
  clearErrorOnInput($('#fbForm'));
  $('#fbForm').onsubmit = async e => {
    e.preventDefault();
    const message = $('#fbMsg').value.trim();
    const fbEmail = $('#fbEmail').value.trim();
    const errors = {};
    if (!message) errors.fbMsg = 'Please write a message.';
    if (fbEmail && !isFullEmail(fbEmail)) errors.fbEmail = FULL_EMAIL_MSG;
    if (!showFieldErrors(e.target, errors)) return;
    if (!navigator.onLine) return toast("You're offline. Try again when you're connected.");
    if (!supabase) return toast("Feedback isn't available right now.");
    $('#fbSend').disabled = true; $('#fbSend').textContent = 'Sending…';
    const { error } = await supabase.from('feedback').insert({
      user_id: user?.id || null,
      email: fbEmail || null,
      category: $('#fbType').value,
      message,
      station: cur?.id || null,
      user_agent: navigator.userAgent.slice(0, 300),
    });
    if (error) { console.error(error); $('#fbSend').disabled = false; $('#fbSend').textContent = 'Send'; return toast("Couldn't send. Please try again."); }
    closeModal(); toast('Thanks! Feedback sent.');
  };
}
$('#feedbackBtn').onclick = openFeedback;

// ---------------------------------------------------------------- accounts & subscription
async function checkSubscription() {
  subscribed = false;
  if (user) {
    const { data } = await supabase.from('subscriptions').select('status').eq('user_id', user.id).maybeSingle();
    subscribed = !!data && ['active', 'trialing'].includes(data.status);
  }
  renderAccount();
}

function renderAccount() {
  const btn = $('#accountBtn');
  btn.hidden = !PAYWALL;
  btn.textContent = user ? (subscribed ? 'Account ✓' : 'Account') : 'Sign in';
  btn.classList.toggle('primary', !user);
  const banner = $('#subBanner');
  banner.hidden = !PAYWALL || subscribed;
  // KAN-5: remember for next visit so the banner is right from the first paint
  if (user) { try { localStorage.setItem('tr_sub', subscribed ? '1' : '0'); } catch (e) { } }
  $('#bannerText').textContent = ` ${C.price} for all ${C.stations.length} stations. The 4 paid stations have no ad breaks. Cancel anytime.`;
  renderStations();
  loadSponsor(); // KAN-26
  // Stop a locked station if the subscription ended
  if (cur && !canPlay(cur) && wantPlaying) { stop(); $('#err').textContent = 'This station is for subscribers.'; }
}

// ---------------------------------------------------------------- sponsors (KAN-26)
// Every listener sees one sponsor banner. station = null means all stations.
// Audio spots are separate (AzuraCast, Gospel only).
async function loadSponsor() {
  const slot = $('#sponsorSlot');
  if (!slot) return;
  if (!supabase) { slot.hidden = true; sponsor = null; return; }
  const today = new Date().toISOString().slice(0, 10);
  const { data, error } = await supabase.from('sponsors')
    .select('id,name,tagline,image_url,link_url,station')
    .eq('active', true).lte('starts_on', today).gte('ends_on', today);
  if (error || !data?.length) { slot.hidden = true; sponsor = null; return; }
  const list = data.filter(s => !s.station || s.station === cur?.id);
  if (!list.length) { slot.hidden = true; sponsor = null; return; }
  const pick = list[Math.floor(Math.random() * list.length)];
  if (sponsor?.id === pick.id && !slot.hidden) return;
  sponsor = pick;
  slot.href = pick.link_url;
  $('#sponsorImg').src = pick.image_url || 'icon-192.png';
  $('#sponsorImg').alt = pick.name;
  $('#sponsorName').textContent = pick.name;
  $('#sponsorLine').textContent = pick.tagline || '';
  slot.hidden = false;
  logSponsor('view');
}

// Insert-only log of views and clicks, for sponsor reports.
function logSponsor(kind) {
  if (!supabase || !sponsor) return;
  supabase.from('sponsor_events').insert({ sponsor_id: sponsor.id, kind, station: cur?.id || null })
    .then(({ error }) => { if (error) console.warn('sponsor log', error.message); });
}
$('#sponsorSlot')?.addEventListener('click', () => logSponsor('click'));

$('#accountBtn').onclick = () => user ? openAccount() : openSignIn();
$('#bannerBtn').onclick = () => openSubscribe();

// KAN-10: Supabase sends expired or reused links back with an error in the URL
function readAuthError() {
  const p = new URLSearchParams(location.hash.slice(1) + '&' + location.search.slice(1));
  if (!p.get('error') && !p.get('error_code')) return null;
  history.replaceState(null, '', location.pathname); // clean the address bar
  return p.get('error_code') || p.get('error');
}

async function initAccounts() {
  if (!PAYWALL) { renderAccount(); return; }
  if (!navigator.onLine) {
    $('#subBanner').hidden = true;                                   // don't nag while offline
    window.addEventListener('online', initAccounts, { once: true }); // finish sign-in when back
    return;
  }
  const authErr = readAuthError();
  try {
    const mod = await import('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm');
    supabase = mod.createClient(C.supabaseUrl, C.supabaseAnonKey);
  } catch (e) { console.error(e); toast("Couldn't load sign-in"); return; }
  const { data } = await supabase.auth.getSession();
  user = data.session?.user || null;
  await checkSubscription();
  if (authErr && !user) openSignIn("That sign-in link has expired or was already used. Enter your email and we'll send you a new one.");
  supabase.auth.onAuthStateChange(async (_evt, session) => {
    const was = user?.id; user = session?.user || null;
    if (was !== user?.id) await checkSubscription();
  });
  // Back from Stripe checkout: Stripe tells our server a moment later, so check a few times.
  if (location.hash === '#subscribed' || new URLSearchParams(location.search).has('subscribed')) {
    history.replaceState(null, '', location.pathname);
    // KAN-16: if this browser has no session (e.g. checkout started on another site or browser), ask them to sign in
    if (!user) return openSignIn('Payment received, thank you! Sign in with the same email you used at checkout to unlock every station.');
    toast('Thank you! Activating your subscription…');
    for (let i = 0; i < 6 && !subscribed; i++) { await new Promise(r => setTimeout(r, 2500)); await checkSubscription(); }
    toast(subscribed ? 'Subscribed! Every station is unlocked.' : 'Payment received. Refresh in a minute if stations are still locked.');
  }
}

// ---------------------------------------------------------------- install button
let installEvt = null;
const isStandalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvt = e; $('#installBtn').hidden = false; });
if (isIOS && !isStandalone) $('#installBtn').hidden = false;
$('#installBtn').onclick = async () => {
  if (installEvt) { installEvt.prompt(); await installEvt.userChoice; installEvt = null; $('#installBtn').hidden = true; return; }
  openModal(`<h3>Install on iPhone</h3>
    <p>1. Tap the <b>Share</b> button (square with an arrow) at the bottom of Safari.<br>
    2. Scroll down and tap <b>Add to Home Screen</b>.<br>
    3. Tap <b>Add</b>. ${esc(C.name)} will appear on your home screen like any other app.</p>
    <button class="btn block" onclick="document.getElementById('modal').classList.remove('open')">Got it</button>`);
};
window.addEventListener('appinstalled', () => { $('#installBtn').hidden = true; toast('Installed!'); });

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => { });

window.addEventListener('pagehide', () => { silence(); releaseStream(); });
// KAN-27: un-mute whenever playback starts again (Play button, lock screen, headphones)
audio.addEventListener('play', () => { audio.muted = false; });

// ---------------------------------------------------------------- start
renderStations();
restoreStation();
initAccounts();
if (!navigator.onLine) offlineNotice();
