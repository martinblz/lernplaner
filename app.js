"use strict";

const STORAGE_KEY = "lernplaner_v1";
const THEME_KEY = "lernplaner_theme";
const STOFF_DEADLINE = "2027-02-01";
const STATUS_ORDER = ["offen", "unsicher", "sicher"];
const STATUS_LABEL = {
  offen: "noch nicht angeschaut",
  unsicher: "unsicher",
  sicher: "sicher",
};

let state = null;
let openTbIds = new Set();
let expandedFachIds = new Set();
let notizOpenIds = new Set();
let statusFilter = "alle";

function todayMidnight() {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d;
}

function dateToISO(d) {
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${m}-${day}`;
}

function todayISO() {
  return dateToISO(todayMidnight());
}

function daysUntil(dateStr) {
  if (!dateStr) return null;
  const target = new Date(dateStr + "T00:00:00");
  const diffMs = target - todayMidnight();
  return Math.round(diffMs / 86400000);
}

function daysBetween(dateStrA, dateStrB) {
  const a = new Date(dateStrA + "T00:00:00");
  const b = new Date(dateStrB + "T00:00:00");
  return Math.round((b - a) / 86400000);
}

function formatDateDE(dateStr) {
  const d = new Date(dateStr + "T00:00:00");
  return d.toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit", year: "numeric" });
}

function nextStatus(s) {
  const i = STATUS_ORDER.indexOf(s);
  return STATUS_ORDER[(i + 1) % STATUS_ORDER.length];
}

function isDurchgenommen(status) {
  return status === "unsicher" || status === "sicher";
}

function logFortschritt(delta) {
  if (!state.fortschrittLog) state.fortschrittLog = {};
  const tag = todayISO();
  state.fortschrittLog[tag] = (state.fortschrittLog[tag] || 0) + delta;
}

function wochenRueckblick() {
  const heute = todayMidnight();
  const log = state.fortschrittLog || {};
  const summe = (vonTag, bisTag) => {
    let s = 0;
    for (let i = vonTag; i <= bisTag; i++) {
      const d = new Date(heute);
      d.setDate(d.getDate() - i);
      s += log[dateToISO(d)] || 0;
    }
    return s;
  };
  const dieseWoche = summe(0, 6);
  const letzteWoche = summe(7, 13);

  const faecher = faecherMitCheckliste();
  const gesamtPunkte = faecher.reduce((sum, f) => sum + fachProgress(f).total, 0);
  const geplantTage = Math.max(1, daysBetween(state.planStart, STOFF_DEADLINE));
  const proTagUrsprung = gesamtPunkte / geplantTage;
  const wochenziel = Math.max(1, Math.round(proTagUrsprung * 7));

  const pctDieseWoche = Math.round((dieseWoche / wochenziel) * 100);
  const pctLetzteWoche = Math.round((letzteWoche / wochenziel) * 100);

  return { dieseWoche, letzteWoche, wochenziel, pctDieseWoche, pctLetzteWoche };
}

function markVerlauf(punkt) {
  const idx = state.verlauf.indexOf(punkt.id);
  if (idx !== -1) state.verlauf.splice(idx, 1);
  if (punkt.status !== "offen") {
    state.verlauf.unshift(punkt.id);
    if (state.verlauf.length > 20) state.verlauf.length = 20;
  }
}

function buildPunktIndex() {
  const idx = new Map();
  for (const fach of state.faecher) {
    for (const tb of fach.themenbereiche) {
      for (const p of tb.punkte) {
        idx.set(p.id, { fach, tb, punkt: p });
      }
    }
  }
  return idx;
}

async function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) return JSON.parse(raw);
  } catch (e) {
    console.warn("localStorage nicht lesbar, lade Startdaten neu.", e);
  }
  const res = await fetch("data/lernstoff.json");
  const data = await res.json();
  return data;
}

function saveState() {
  const json = JSON.stringify(state);
  try {
    localStorage.setItem(STORAGE_KEY, json);
  } catch (e) {
    console.error("Konnte nicht speichern (localStorage voll oder blockiert).", e);
    alert("Achtung: Dein Fortschritt konnte gerade nicht gespeichert werden. Mach am besten ein Backup.");
  }
  // Zusätzlich direkt auf die Festplatte schreiben (data/lernstoff.json), falls der
  // lokale Server das unterstützt. Scheitert das (z. B. file://), bleibt localStorage die Quelle.
  fetch("/api/save", { method: "POST", body: json }).catch(() => {});
}

function fachProgress(fach) {
  let total = 0;
  let done = 0;
  for (const tb of fach.themenbereiche) {
    for (const p of tb.punkte) {
      total++;
      if (isDurchgenommen(p.status)) done++;
    }
  }
  return { done, total };
}

function tbProgress(tb) {
  let total = tb.punkte.length;
  let done = tb.punkte.filter((p) => isDurchgenommen(p.status)).length;
  return { done, total };
}

function gesamtProgress() {
  let total = 0;
  let done = 0;
  for (const fach of state.faecher) {
    const p = fachProgress(fach);
    total += p.total;
    done += p.done;
  }
  return { done, total };
}

function faecherMitCheckliste() {
  return state.faecher.filter((f) => f.themenbereiche && f.themenbereiche.length > 0);
}

function offenePunkteFach(fach) {
  const liste = [];
  for (const tb of fach.themenbereiche) {
    for (const p of tb.punkte) {
      if (p.status === "offen") liste.push(p);
    }
  }
  return liste;
}

function renderCountdowns() {
  const el = document.getElementById("countdowns");
  el.innerHTML = "";

  const cards = [];
  const tageStoff = daysUntil(STOFF_DEADLINE);
  cards.push({ num: tageStoff, label: `Tage bis Stoff durch (${formatDateDE(STOFF_DEADLINE)})` });

  for (const fach of state.faecher) {
    if (fach.pruefungsart === "schriftlich" && fach.pruefungsdatum) {
      const t = daysUntil(fach.pruefungsdatum);
      cards.push({ num: t, label: `${fach.name} (${formatDateDE(fach.pruefungsdatum)})` });
    }
  }

  for (const c of cards) {
    const div = document.createElement("div");
    div.className = "countdown-card";
    div.innerHTML = `<div class="num">${c.num}</div><div class="label">${c.label}</div>`;
    el.appendChild(div);
  }
}

function renderOverall() {
  const { done, total } = gesamtProgress();
  const pct = total ? Math.round((done / total) * 100) : 0;
  document.getElementById("overall-pct").textContent = `${pct}%`;
  document.getElementById("overall-bar").style.width = pct + "%";
  document.getElementById("overall-text").textContent = `${done} von ${total} Punkten durchgenommen`;
}

function aktuellerThemenbereich(fach) {
  for (const tb of fach.themenbereiche) {
    const total = tb.punkte.length;
    const done = tb.punkte.filter((p) => isDurchgenommen(p.status)).length;
    if (done < total) return { tb, done, total };
  }
  return null;
}

function berechneLernplan() {
  const faecher = faecherMitCheckliste();
  const gesamtPunkte = faecher.reduce((sum, f) => sum + fachProgress(f).total, 0);
  const offenePunkteGesamt = faecher.reduce((sum, f) => sum + offenePunkteFach(f).length, 0);
  const erledigtGesamt = gesamtPunkte - offenePunkteGesamt;

  const restTage = Math.max(1, daysUntil(STOFF_DEADLINE));
  const proTagAktuell = offenePunkteGesamt / restTage;

  const geplantTage = Math.max(1, daysBetween(state.planStart, STOFF_DEADLINE));
  const vergangeneTage = Math.max(0, daysBetween(state.planStart, todayISO()));
  const proTagUrsprung = gesamtPunkte / geplantTage;
  const sollBisHeute = Math.min(gesamtPunkte, proTagUrsprung * vergangeneTage);
  const diff = erledigtGesamt - sollBisHeute;
  const toleranz = Math.max(1, proTagUrsprung);

  let lage = "im-plan";
  if (diff > toleranz) lage = "vorn";
  else if (diff < -toleranz) lage = "hinten";

  // "Diese Woche": pro Fach genau der aktuelle (erste noch nicht fertige) Themenblock,
  // damit immer zusammenhängend ein Block nach dem anderen durchgearbeitet wird.
  const woche = [];
  for (const fach of faecher) {
    const block = aktuellerThemenbereich(fach);
    if (block) woche.push({ fach, tb: block.tb, done: block.done, total: block.total });
  }
  woche.sort((a, b) => (b.fach.gewicht || 3) - (a.fach.gewicht || 3));

  return { offenePunkteGesamt, restTage, proTagAktuell, lage, diff, woche };
}

function renderPunktMitFachLabel(fach, tb, punkt) {
  const li = renderPunkt(fach, tb, punkt);
  const textSpan = li.querySelector(".punkt-text");
  const matDiv = textSpan.querySelector(".punkt-material");
  const notizDiv = textSpan.querySelector(".notiz-block");
  const tag = document.createElement("span");
  tag.className = "punkt-unterthema";
  tag.textContent = fach.name + (punkt.unterthema ? " · " + punkt.unterthema : "");
  textSpan.innerHTML = "";
  textSpan.appendChild(tag);
  textSpan.appendChild(document.createElement("br"));
  textSpan.appendChild(document.createTextNode(punkt.text));
  if (matDiv) textSpan.appendChild(matDiv);
  if (notizDiv) textSpan.appendChild(notizDiv);
  return li;
}

function renderVerlauf() {
  const listeEl = document.getElementById("lernplan-verlauf");
  const leerEl = document.getElementById("lernplan-verlauf-leer");
  listeEl.innerHTML = "";
  if (!state.verlauf || state.verlauf.length === 0) {
    leerEl.style.display = "";
    return;
  }
  leerEl.style.display = "none";
  const idx = buildPunktIndex();
  for (const id of state.verlauf) {
    const entry = idx.get(id);
    if (!entry) continue;
    listeEl.appendChild(renderPunktMitFachLabel(entry.fach, entry.tb, entry.punkt));
  }
}

function renderWocheItem(w) {
  const li = document.createElement("li");
  li.className = "woche-item";
  li.setAttribute("role", "button");
  li.tabIndex = 0;

  const left = document.createElement("div");
  const fachSpan = document.createElement("div");
  fachSpan.className = "woche-fach";
  fachSpan.textContent = w.fach.name;
  const tbSpan = document.createElement("div");
  tbSpan.className = "woche-tb";
  tbSpan.textContent = w.tb.titel;
  left.appendChild(fachSpan);
  left.appendChild(tbSpan);

  const count = document.createElement("div");
  count.className = "woche-count";
  count.textContent = `${w.done}/${w.total}`;

  li.appendChild(left);
  li.appendChild(count);

  const open = () => {
    expandedFachIds.clear();
    expandedFachIds.add(w.fach.id);
    openTbIds.add(w.tb.id);
    renderAll();
    const el = document.querySelector(".fach-tile.expanded");
    if (el) el.scrollIntoView({ behavior: "smooth", block: "start" });
  };
  li.addEventListener("click", open);
  li.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      open();
    }
  });

  return li;
}

function renderRing(pct) {
  document.getElementById("ring-pct").textContent = pct + "%";
  const circumference = 301.6;
  const fg = document.getElementById("ring-fg");
  fg.style.strokeDashoffset = circumference * (1 - pct / 100);
}

function renderRueckblick() {
  const el = document.getElementById("lernplan-rueckblick");
  const r = wochenRueckblick();
  const trendClass = r.pctDieseWoche >= r.pctLetzteWoche ? "trend-up" : "trend-down";
  const pfeil = r.pctDieseWoche >= r.pctLetzteWoche ? "↑" : "↓";
  el.innerHTML =
    `📊 Wochenrückblick: <span class="big">${r.pctDieseWoche}%</span> deines Wochenziels geschafft ` +
    `(${r.dieseWoche} von ${r.wochenziel} Punkten) · ` +
    `letzte Woche: <span class="${trendClass}">${r.pctLetzteWoche}% ${pfeil}</span>`;
}

function renderLernplan() {
  if (!state.planStart) return;
  const plan = berechneLernplan();
  const statusEl = document.getElementById("lernplan-status");
  const pensumEl = document.getElementById("lernplan-pensum");
  const listeEl = document.getElementById("lernplan-woche");

  renderRueckblick();

  const lageText = {
    vorn: "Du liegst vorn 🎉",
    "im-plan": "Du liegst im Plan 👍",
    hinten: "Du liegst hinten – Pensum etwas anziehen",
  };
  statusEl.textContent = lageText[plan.lage];
  statusEl.className = "plan-status " + plan.lage;

  if (plan.offenePunkteGesamt === 0) {
    pensumEl.textContent = "Du hast alle Punkte einmal durchgenommen. 🎉";
  } else {
    pensumEl.textContent =
      `${plan.offenePunkteGesamt} offene Punkte, noch ${plan.restTage} Tage → ` +
      `ca. ${plan.proTagAktuell.toFixed(1)} Punkte/Tag (${Math.ceil(plan.proTagAktuell * 7)} pro Woche)`;
  }

  listeEl.innerHTML = "";
  if (!plan.woche.length) {
    const li = document.createElement("li");
    li.className = "fach-meta";
    li.textContent = "Alles durchgenommen. 🎉";
    listeEl.appendChild(li);
  } else {
    for (const w of plan.woche) {
      listeEl.appendChild(renderWocheItem(w));
    }
  }

  const { done, total } = gesamtProgress();
  renderRing(total ? Math.round((done / total) * 100) : 0);
}

function renderHeute() {
  const d = todayMidnight();
  document.getElementById("heute-anzeige").textContent =
    "Heute: " + d.toLocaleDateString("de-DE", { weekday: "long", day: "2-digit", month: "2-digit", year: "numeric" });
}

function statusTitle(status) {
  return `Status: ${STATUS_LABEL[status]} – klicken zum Ändern`;
}

function renderPunkt(fach, tb, punkt) {
  const li = document.createElement("li");
  li.className = "punkt";

  const btn = document.createElement("button");
  btn.className = "status-dot";
  btn.dataset.status = punkt.status;
  btn.title = statusTitle(punkt.status);
  btn.setAttribute("aria-label", statusTitle(punkt.status));
  btn.addEventListener("click", () => {
    const warDurchgenommen = isDurchgenommen(punkt.status);
    punkt.status = nextStatus(punkt.status);
    const istDurchgenommen = isDurchgenommen(punkt.status);
    if (istDurchgenommen && !warDurchgenommen) logFortschritt(1);
    else if (!istDurchgenommen && warDurchgenommen) logFortschritt(-1);
    markVerlauf(punkt);
    saveState();
    renderAll();
  });

  const textSpan = document.createElement("span");
  textSpan.className = "punkt-text" + (punkt.status === "sicher" ? " sicher" : "");
  let html = "";
  if (punkt.unterthema) {
    html += `<span class="punkt-unterthema">${escapeHtml(punkt.unterthema)}</span>`;
  }
  html += escapeHtml(punkt.text);
  if (punkt.seitenangabe) {
    html += ` <span class="punkt-unterthema">(${escapeHtml(punkt.seitenangabe)})</span>`;
  }
  textSpan.innerHTML = html;

  if (punkt.material && punkt.material.length) {
    const matList = document.createElement("div");
    matList.className = "punkt-material";
    for (const m of punkt.material) {
      const a = document.createElement("a");
      a.href = "file://" + encodeURI(m.pfad).replace(/#/g, "%23");
      a.target = "_blank";
      a.rel = "noopener";
      a.textContent = "📎 " + (m.beschreibung || m.pfad.split("/").pop());
      matList.appendChild(a);
    }
    textSpan.appendChild(matList);
  }

  textSpan.appendChild(renderNotizBlock(punkt));

  const videoLink = document.createElement("a");
  videoLink.className = "punkt-video-link";
  const query = encodeURIComponent(`${fach.name} ${punkt.text} einfach erklärt`);
  videoLink.href = `https://www.youtube.com/results?search_query=${query}`;
  videoLink.target = "_blank";
  videoLink.rel = "noopener";
  videoLink.title = "Video zu diesem Punkt suchen";
  videoLink.setAttribute("aria-label", "Video zu diesem Punkt suchen");
  videoLink.textContent = "🎥";

  li.appendChild(btn);
  li.appendChild(textSpan);
  li.appendChild(videoLink);
  return li;
}

function renderNotizBlock(punkt) {
  const wrap = document.createElement("div");
  wrap.className = "notiz-block";
  const offen = notizOpenIds.has(punkt.id);

  if (offen) {
    const textarea = document.createElement("textarea");
    textarea.className = "notiz-textarea";
    textarea.placeholder = "Notiz (z. B. Seite im Buch, Merksatz) …";
    textarea.value = punkt.notiz || "";
    let timer = null;
    textarea.addEventListener("input", () => {
      punkt.notiz = textarea.value;
      clearTimeout(timer);
      timer = setTimeout(saveState, 400);
    });
    textarea.addEventListener("blur", () => {
      clearTimeout(timer);
      punkt.notiz = textarea.value;
      saveState();
    });
    wrap.appendChild(textarea);

    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "notiz-toggle";
    closeBtn.textContent = "Notiz schließen";
    closeBtn.addEventListener("click", () => {
      notizOpenIds.delete(punkt.id);
      renderAll();
    });
    wrap.appendChild(closeBtn);
  } else if (punkt.notiz) {
    const preview = document.createElement("div");
    preview.className = "notiz-preview";
    preview.textContent = "📝 " + punkt.notiz;
    preview.title = "Klicken zum Bearbeiten";
    preview.addEventListener("click", () => {
      notizOpenIds.add(punkt.id);
      renderAll();
    });
    wrap.appendChild(preview);
  } else {
    const addBtn = document.createElement("button");
    addBtn.type = "button";
    addBtn.className = "notiz-toggle";
    addBtn.textContent = "📝 Notiz hinzufügen";
    addBtn.addEventListener("click", () => {
      notizOpenIds.add(punkt.id);
      renderAll();
    });
    wrap.appendChild(addBtn);
  }

  return wrap;
}

function escapeHtml(str) {
  const d = document.createElement("div");
  d.textContent = str == null ? "" : str;
  return d.innerHTML;
}

function tbSummaryText(tb) {
  const { done, total } = tbProgress(tb);
  return `${done}/${total}`;
}

function updateTbSummary(tb) {
  const el = tb._summaryCountEl;
  if (el) el.textContent = tbSummaryText(tb);
}

function updateFachHeader(fach) {
  const { done, total } = fachProgress(fach);
  const pct = total ? Math.round((done / total) * 100) : 0;
  if (fach._pctEl) fach._pctEl.textContent = `${pct}%`;
  if (fach._barEl) fach._barEl.style.width = pct + "%";
  if (fach._countEl) fach._countEl.textContent = `${done} von ${total} Punkten durchgenommen`;
}

function renderThemenbereich(fach, tb) {
  const details = document.createElement("details");
  details.className = "themenbereich";
  details.open = openTbIds.has(tb.id);
  details.addEventListener("toggle", () => {
    if (details.open) openTbIds.add(tb.id);
    else openTbIds.delete(tb.id);
  });

  const summary = document.createElement("summary");
  const titleSpan = document.createElement("span");
  titleSpan.textContent = tb.titel;

  const countSpan = document.createElement("span");
  countSpan.className = "tb-count";
  countSpan.textContent = tbSummaryText(tb);
  tb._summaryCountEl = countSpan;

  summary.appendChild(titleSpan);
  summary.appendChild(countSpan);
  details.appendChild(summary);

  const ul = document.createElement("ul");
  ul.className = "punkte";
  const sichtbar = statusFilter === "alle" ? tb.punkte : tb.punkte.filter((p) => p.status === statusFilter);
  if (!sichtbar.length) {
    const hinweis = document.createElement("li");
    hinweis.className = "fach-meta";
    hinweis.style.padding = "7px 0";
    hinweis.textContent = `Keine Punkte mit Status „${STATUS_LABEL[statusFilter]}" in diesem Block.`;
    ul.appendChild(hinweis);
  } else {
    for (const punkt of sichtbar) {
      ul.appendChild(renderPunkt(fach, tb, punkt));
    }
  }
  details.appendChild(ul);
  return details;
}

function pruefungLabel(fach) {
  const art = fach.pruefungsart === "schriftlich" ? "schriftliche Prüfung" : "mündliche Prüfung";
  return fach.pruefungsart === "schriftlich" && fach.pruefungsdatum
    ? `${art} am ${formatDateDE(fach.pruefungsdatum)}`
    : art;
}

function renderFachKachel(fach) {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "fach-tile collapsed";
  btn.addEventListener("click", () => {
    expandedFachIds.clear();
    expandedFachIds.add(fach.id);
    renderAll();
  });

  const { done, total } = fachProgress(fach);
  const pct = total ? Math.round((done / total) * 100) : 0;

  const name = document.createElement("div");
  name.className = "tile-name";
  name.textContent = fach.name;
  btn.appendChild(name);

  const pctEl = document.createElement("div");
  pctEl.className = "tile-pct";
  pctEl.textContent = total ? pct + "%" : "–";
  btn.appendChild(pctEl);

  const bottom = document.createElement("div");
  const metaEl = document.createElement("div");
  metaEl.className = "tile-meta";
  metaEl.textContent =
    fach.pruefungsart === "schriftlich" && fach.pruefungsdatum
      ? formatDateDE(fach.pruefungsdatum)
      : fach.pruefungsart === "schriftlich"
      ? "schriftlich"
      : "mündlich";
  bottom.appendChild(metaEl);

  const miniBar = document.createElement("div");
  miniBar.className = "tile-mini-bar";
  const miniInner = document.createElement("div");
  miniInner.style.width = pct + "%";
  miniBar.appendChild(miniInner);
  bottom.appendChild(miniBar);

  btn.appendChild(bottom);
  return btn;
}

function renderFachExpanded(fach) {
  const section = document.createElement("section");
  section.className = "fach-tile expanded";

  const head = document.createElement("div");
  head.className = "fach-head";

  const row = document.createElement("div");
  row.className = "fach-head-row";

  const left = document.createElement("div");
  const h2 = document.createElement("h2");
  h2.textContent = fach.name;
  left.appendChild(h2);

  const meta = document.createElement("div");
  meta.className = "fach-meta";
  meta.textContent = pruefungLabel(fach);
  left.appendChild(meta);
  row.appendChild(left);

  const weightWrap = document.createElement("div");
  weightWrap.className = "fach-weight";
  const weightLabel = document.createElement("label");
  weightLabel.textContent = "Gewicht";
  const weightInput = document.createElement("input");
  weightInput.type = "range";
  weightInput.min = "1";
  weightInput.max = "5";
  weightInput.value = fach.gewicht || 3;
  const weightVal = document.createElement("span");
  weightVal.textContent = weightInput.value;
  weightInput.addEventListener("input", () => {
    weightVal.textContent = weightInput.value;
  });
  weightInput.addEventListener("change", () => {
    fach.gewicht = parseInt(weightInput.value, 10);
    saveState();
  });
  weightWrap.appendChild(weightLabel);
  weightWrap.appendChild(weightInput);
  weightWrap.appendChild(weightVal);
  row.appendChild(weightWrap);

  const closeBtn = document.createElement("button");
  closeBtn.type = "button";
  closeBtn.className = "fach-close";
  closeBtn.textContent = "▲ Einklappen";
  closeBtn.addEventListener("click", () => {
    section.classList.add("closing");
    section.addEventListener(
      "transitionend",
      () => {
        expandedFachIds.delete(fach.id);
        renderAll();
      },
      { once: true }
    );
  });
  row.appendChild(closeBtn);

  head.appendChild(row);

  const progWrap = document.createElement("div");
  progWrap.style.marginTop = "8px";
  const progLabel = document.createElement("div");
  progLabel.className = "progress-label";
  const pctSpan = document.createElement("span");
  pctSpan.textContent = "";
  const titleSpan = document.createElement("span");
  titleSpan.textContent = "Fortschritt";
  progLabel.appendChild(titleSpan);
  progLabel.appendChild(pctSpan);
  const bar = document.createElement("div");
  bar.className = "progress-bar";
  const barInner = document.createElement("div");
  bar.appendChild(barInner);
  const countText = document.createElement("div");
  countText.className = "fach-meta";

  fach._pctEl = pctSpan;
  fach._barEl = barInner;
  fach._countEl = countText;

  progWrap.appendChild(progLabel);
  progWrap.appendChild(bar);
  progWrap.appendChild(countText);
  head.appendChild(progWrap);

  section.appendChild(head);

  if (fach.checklistePending || fach.themenbereiche.length === 0) {
    const pending = document.createElement("div");
    pending.className = "fach-pending";
    pending.textContent = "Noch keine Checkliste eingelesen.";
    section.appendChild(pending);
  } else {
    for (const tb of fach.themenbereiche) {
      section.appendChild(renderThemenbereich(fach, tb));
    }
  }

  updateFachHeader(fach);

  return section;
}

function renderFach(fach) {
  return expandedFachIds.has(fach.id) ? renderFachExpanded(fach) : renderFachKachel(fach);
}

function renderFaecher() {
  const el = document.getElementById("faecher-liste");
  el.innerHTML = "";
  for (const fach of state.faecher) {
    el.appendChild(renderFach(fach));
  }
}

function renderAll() {
  renderHeute();
  renderCountdowns();
  renderOverall();
  renderStempel();
  renderSessions();
  renderLernplan();
  renderFaecher();
  renderVerlauf();
}

function wochenStart() {
  const d = todayMidnight();
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); // Montag dieser Woche
  return d.getTime();
}

function lernzeitDieseWoche() {
  const ab = wochenStart();
  // shortcut: eine Sitzung zählt zur Woche ihres Starts (Sonntag→Montag über Mitternacht), reicht fürs Wochenziel
  let ms = (state.lernzeiten || []).filter((s) => s.start >= ab).reduce((sum, s) => sum + (s.ende - s.start), 0);
  if (state.laufendSeit) ms += Date.now() - Math.max(state.laufendSeit, ab);
  return ms;
}

function formatDauer(ms) {
  const min = Math.floor(ms / 60000);
  return `${Math.floor(min / 60)} h ${min % 60} min`;
}

function formatUhr(ms) {
  const s = Math.floor(ms / 1000);
  const zwei = (n) => String(n).padStart(2, "0");
  return `${zwei(Math.floor(s / 3600))}:${zwei(Math.floor(s / 60) % 60)}:${zwei(s % 60)}`;
}

function renderStempel() {
  const laeuft = !!state.laufendSeit;
  const btn = document.getElementById("btn-stempel");
  btn.textContent = laeuft ? "⏹ Lernen beenden" : "▶ Lernen starten";
  btn.classList.toggle("laeuft", laeuft);

  const uhr = document.getElementById("stempel-uhr");
  uhr.hidden = !laeuft;
  if (laeuft) uhr.textContent = "⏱ " + formatUhr(Date.now() - state.laufendSeit);

  const ziel = state.wochenzielStunden || 0;
  const ms = lernzeitDieseWoche();
  const pct = ziel ? Math.min(100, Math.round((ms / (ziel * 3600000)) * 100)) : 0;
  document.getElementById("stempel-status").textContent =
    `Diese Woche: ${formatUhr(ms)}` + (ziel ? ` von ${ziel} h (${pct} %)` : " – setz dir unten ein Wochenziel");
  document.getElementById("stempel-bar").style.width = pct + "%";

  const input = document.getElementById("wochenziel-input");
  if (document.activeElement !== input) input.value = ziel || "";
}

function renderSessions() {
  const liste = state.lernzeiten || [];
  document.getElementById("session-titel").textContent = `Lernsessions anzeigen (${liste.length})`;
  const ul = document.getElementById("session-liste");
  ul.innerHTML = "";
  if (!liste.length) {
    ul.innerHTML = '<li class="fach-meta">Noch keine Session – starte oben deine erste.</li>';
    return;
  }
  const zeit = (t) => new Date(t).toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" });
  for (const s of [...liste].reverse()) {
    const tag = new Date(s.start).toLocaleDateString("de-DE", { weekday: "short", day: "2-digit", month: "2-digit" });
    const li = document.createElement("li");
    li.innerHTML = `<span>${tag} · ${zeit(s.start)}–${zeit(s.ende)} Uhr</span><span class="session-dauer">${formatDauer(s.ende - s.start)}</span>`;
    ul.appendChild(li);
  }
}

function setupStempel() {
  document.getElementById("btn-stempel").addEventListener("click", () => {
    if (state.laufendSeit) {
      state.lernzeiten = state.lernzeiten || [];
      state.lernzeiten.push({ start: state.laufendSeit, ende: Date.now() });
      state.laufendSeit = null;
    } else {
      state.laufendSeit = Date.now();
    }
    saveState();
    renderStempel();
    renderSessions();
  });
  const input = document.getElementById("wochenziel-input");
  input.addEventListener("change", () => {
    state.wochenzielStunden = Math.max(0, parseFloat(input.value) || 0);
    saveState();
    renderStempel();
  });
  setInterval(() => state.laufendSeit && renderStempel(), 1000);
}

function setupFilterBar() {
  const bar = document.getElementById("filter-bar");
  bar.querySelectorAll(".filter-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      statusFilter = btn.dataset.filter;
      renderFilterBar();
      renderFaecher();
    });
  });
  renderFilterBar();
}

function renderFilterBar() {
  const bar = document.getElementById("filter-bar");
  bar.querySelectorAll(".filter-btn").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.filter === statusFilter);
  });
}

function setupTheme() {
  const saved = localStorage.getItem(THEME_KEY);
  if (saved) document.documentElement.setAttribute("data-theme", saved);
  document.getElementById("btn-theme").addEventListener("click", () => {
    const current = document.documentElement.getAttribute("data-theme");
    const prefersDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
    const effectiveDark = current ? current === "dark" : prefersDark;
    const next = effectiveDark ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", next);
    localStorage.setItem(THEME_KEY, next);
  });
}

function downloadBackup() {
  const blob = new Blob([JSON.stringify(state, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  const stamp = todayISO();
  a.href = url;
  a.download = `lernplaner-backup-${stamp}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function setupBackup() {
  document.getElementById("btn-backup").addEventListener("click", () => downloadBackup());

  const fileInput = document.getElementById("file-restore");
  document.getElementById("btn-restore").addEventListener("click", () => fileInput.click());
  fileInput.addEventListener("change", async () => {
    const file = fileInput.files[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      if (!parsed || !Array.isArray(parsed.faecher)) {
        throw new Error("Datei hat nicht das erwartete Format (faecher fehlt).");
      }
      if (!confirm("Backup laden und aktuellen Stand in der App überschreiben?")) return;
      state = parsed;
      if (!state.planStart) state.planStart = todayISO();
      if (!state.verlauf) state.verlauf = [];
      saveState();
      renderAll();
    } catch (e) {
      alert("Konnte die Datei nicht laden: " + e.message);
    } finally {
      fileInput.value = "";
    }
  });
}

async function init() {
  setupTheme();
  state = await loadState();
  if (!state.planStart) {
    state.planStart = todayISO();
  }
  if (!state.verlauf) {
    state.verlauf = [];
  }
  saveState();
  renderAll();
  setupBackup();
  setupFilterBar();
  setupStempel();
}

init();

// Offline-Speicher; im WLAN über http:// lässt das iPhone ihn nicht zu, dann einfach ohne.
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
