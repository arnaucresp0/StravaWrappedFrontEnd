"use strict";

const API = window.APP_CONFIG.API;
const SESSION_KEY = "wwc_session";        // {token, expiresAt} in localStorage
const STATE_KEY = "wwc_oauth_state";      // CSRF state for the OAuth round trip
const AUTOSTART_KEY = "wwc_autostart";    // generate right after coming back from Strava
const REQUEST_TIMEOUT_MS = 120000;        // Render free tier can take ~1 min to wake up

const ERROR_MESSAGES = {
  access_denied: "Has cancel·lat la connexió amb Strava. Torna-ho a provar quan vulguis.",
  missing_scope: "Cal que permetis l'accés a les teves activitats a la pantalla de Strava.",
  invalid_state: "La sessió d'inici no és vàlida. Torna-ho a provar.",
  invalid_code: "No s'ha pogut completar la connexió amb Strava. Torna-ho a provar.",
  session_expired: "La sessió ha caducat. Torna a connectar amb Strava.",
  strava_unauthorized: "Strava ha retirat l'accés. Torna a connectar amb Strava.",
  strava_rate_limited: "Hi ha molta gent generant el seu Wrapped ara mateix. Prova-ho d'aquí a 15 minuts.",
  strava_unavailable: "Strava no respon ara mateix. Torna-ho a provar d'aquí a una estona.",
  timeout: "El servidor està trigant massa. Torna-ho a provar.",
  network: "No hi ha connexió amb el servidor. Revisa la connexió i torna-ho a provar.",
  default: "Hi ha hagut un error generant el teu Wrapped. Torna-ho a provar.",
};

const $ = (id) => document.getElementById(id);
const els = {
  start: $("start"), mainBtn: $("mainBtn"), status: $("status"), wrapped: $("wrapped"),
  image: $("carouselImage"), prev: $("prevBtn"), next: $("nextBtn"), dots: $("dots"),
  share: $("shareBtn"), download: $("downloadBtn"), logout: $("logoutBtn"),
  infoBtn: $("infoBtn"), infoModal: $("infoModal"),
};

let slides = [];   // [{name, blob, url}]
let current = 0;
let year = null;

// ------------------------------------------------------------------ storage --
// Storage can be unavailable (private mode, blocked cookies): never crash on it.
const store = {
  get(s, k) { try { return s.getItem(k); } catch { return null; } },
  set(s, k, v) { try { s.setItem(k, v); } catch { /* ignore */ } },
  del(s, k) { try { s.removeItem(k); } catch { /* ignore */ } },
};

function getSession() {
  try {
    const s = JSON.parse(store.get(localStorage, SESSION_KEY));
    if (s && s.token && s.expiresAt * 1000 > Date.now() + 60000) return s;
  } catch { /* ignore */ }
  store.del(localStorage, SESSION_KEY);
  return null;
}

function clearSession() {
  store.del(localStorage, SESSION_KEY);
  els.logout.hidden = true;
}

// --------------------------------------------------------------------- UI ----
function showStatus(text, kind = "info") {
  els.status.textContent = text;
  els.status.dataset.kind = kind;
  els.status.hidden = !text;
}

function setBusy(busy, label) {
  els.mainBtn.disabled = busy;
  els.mainBtn.textContent = label || "Genera el meu Workout Wrapped";
  els.mainBtn.setAttribute("aria-busy", String(busy));
}

function errorMessage(code) {
  return ERROR_MESSAGES[code] || ERROR_MESSAGES.default;
}

// ------------------------------------------------------------------- OAuth ---
function randomState() {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function startLogin() {
  const state = randomState();
  store.set(sessionStorage, STATE_KEY, state);
  store.set(sessionStorage, AUTOSTART_KEY, "1");
  setBusy(true, "Connectant amb Strava...");
  window.location.href = `${API}/auth?state=${encodeURIComponent(state)}`;
}

/** Handles the redirect back from the backend: #token=...&expires_at=...&state=... or #error=... */
function handleOAuthReturn() {
  if (!window.location.hash || window.location.hash.length < 2) return;
  const params = new URLSearchParams(window.location.hash.slice(1));
  // Remove the token from the address bar / history straight away.
  window.history.replaceState(null, "", window.location.pathname + window.location.search);

  const expected = store.get(sessionStorage, STATE_KEY);
  store.del(sessionStorage, STATE_KEY);
  if (!params.has("token") && !params.has("error")) return;

  if (!expected || params.get("state") !== expected) {
    store.del(sessionStorage, AUTOSTART_KEY);
    showStatus(errorMessage("invalid_state"), "error");
    return;
  }
  if (params.has("error")) {
    store.del(sessionStorage, AUTOSTART_KEY);
    showStatus(errorMessage(params.get("error")), "error");
    return;
  }
  store.set(localStorage, SESSION_KEY, JSON.stringify({
    token: params.get("token"),
    expiresAt: Number(params.get("expires_at")),
  }));
}

// ----------------------------------------------------------------- Wrapped ---
async function apiFetch(path, options = {}) {
  const session = getSession();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(`${API}${path}`, {
      ...options,
      headers: session ? { Authorization: `Bearer ${session.token}` } : {},
      signal: controller.signal,
    });
    let body = null;
    try { body = await res.json(); } catch { /* empty body */ }
    if (!res.ok) {
      const err = new Error((body && body.detail) || `http_${res.status}`);
      err.status = res.status;
      throw err;
    }
    return body;
  } catch (e) {
    if (e.name === "AbortError") throw Object.assign(new Error("timeout"), { status: 0 });
    if (e instanceof TypeError) throw Object.assign(new Error("network"), { status: 0 });
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

function base64ToBlob(b64, type = "image/jpeg") {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type });
}

async function generateWrapped() {
  if (!getSession()) return startLogin();

  setBusy(true, "Generant el teu Wrapped...");
  showStatus("Estem llegint les teves activitats de Strava...");
  // Render's free tier sleeps: tell people why the first request is slow.
  const slowHint = setTimeout(() => showStatus(
    "El servidor s'està despertant. La primera vegada pot trigar fins a un minut, no tanquis la pàgina."
  ), 6000);

  try {
    const data = await apiFetch("/wrapped/image");
    year = data.year;
    if (!data.activities_count) {
      showStatus(`No hem trobat cap activitat a Strava durant el ${data.year}.`, "error");
      setBusy(false);
      return;
    }
    slides.forEach((s) => URL.revokeObjectURL(s.url));
    slides = data.images.map((img) => {
      const blob = base64ToBlob(img.data);
      return { name: img.name, blob, url: URL.createObjectURL(blob) };
    });
    buildDots();
    showSlide(0);
    els.start.hidden = true;
    els.wrapped.hidden = false;
    showStatus("");
    els.next.focus({ preventScroll: true });
  } catch (e) {
    if (e.status === 401 || e.message === "strava_unauthorized") clearSession();
    showStatus(errorMessage(e.message), "error");
    setBusy(false);
  } finally {
    clearTimeout(slowHint);
    els.logout.hidden = !getSession();
  }
}

// ---------------------------------------------------------------- carousel ---
function buildDots() {
  els.dots.replaceChildren(...slides.map(() => document.createElement("span")));
}

function showSlide(index) {
  if (!slides.length) return;
  current = (index + slides.length) % slides.length;
  els.image.src = slides[current].url;
  els.image.alt = `Imatge ${current + 1} de ${slides.length} del teu Wrapped`;
  [...els.dots.children].forEach((d, i) => d.classList.toggle("active", i === current));
}

function fileName(slide) {
  return `workout_wrapped_${year || ""}_${slide.name}`.replace(/__+/g, "_");
}

function download() {
  const slide = slides[current];
  if (!slide) return;
  const a = document.createElement("a");
  a.href = slide.url;
  a.download = fileName(slide);
  document.body.appendChild(a);
  a.click();
  a.remove();
}

async function share() {
  const slide = slides[current];
  if (!slide) return;
  const file = new File([slide.blob], fileName(slide), { type: "image/jpeg" });
  try {
    await navigator.share({ files: [file], title: "El meu Workout Wrapped" });
  } catch (e) {
    if (e.name !== "AbortError") download();
  }
}

function canShareFiles() {
  try {
    const probe = new File([new Blob()], "probe.jpg", { type: "image/jpeg" });
    return !!(navigator.canShare && navigator.canShare({ files: [probe] }));
  } catch {
    return false;
  }
}

function enableSwipe(target) {
  let x0 = null, y0 = null;
  target.addEventListener("touchstart", (e) => {
    x0 = e.touches[0].clientX; y0 = e.touches[0].clientY;
  }, { passive: true });
  target.addEventListener("touchend", (e) => {
    if (x0 === null) return;
    const dx = e.changedTouches[0].clientX - x0;
    const dy = e.changedTouches[0].clientY - y0;
    if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy)) showSlide(current + (dx < 0 ? 1 : -1));
    x0 = y0 = null;
  });
}

async function logout() {
  els.logout.disabled = true;
  try { await apiFetch("/logout", { method: "POST" }); } catch { /* clear locally anyway */ }
  clearSession();
  slides.forEach((s) => URL.revokeObjectURL(s.url));
  slides = [];
  els.wrapped.hidden = true;
  els.start.hidden = false;
  els.logout.disabled = false;
  setBusy(false);
  showStatus("T'has desconnectat de Strava. No tenim cap accés al teu compte.");
}

// ------------------------------------------------------------------- init ----
els.mainBtn.addEventListener("click", generateWrapped);
els.prev.addEventListener("click", () => showSlide(current - 1));
els.next.addEventListener("click", () => showSlide(current + 1));
els.download.addEventListener("click", download);
els.share.addEventListener("click", share);
els.logout.addEventListener("click", logout);
els.infoBtn.addEventListener("click", () => els.infoModal.showModal());
els.infoModal.addEventListener("click", (e) => {
  if (e.target === els.infoModal) els.infoModal.close(); // click on the backdrop
});
document.addEventListener("keydown", (e) => {
  if (els.wrapped.hidden || els.infoModal.open) return;
  if (e.key === "ArrowLeft") showSlide(current - 1);
  if (e.key === "ArrowRight") showSlide(current + 1);
});
enableSwipe(els.image);
els.share.hidden = !canShareFiles();

handleOAuthReturn();
els.logout.hidden = !getSession();
if (getSession() && store.get(sessionStorage, AUTOSTART_KEY)) {
  store.del(sessionStorage, AUTOSTART_KEY);
  generateWrapped();
}
