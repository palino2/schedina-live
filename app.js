const STORAGE_KEY = "schedina_live_v2";
const LEGACY_STORAGE_KEY = "schedina_live_v1";
const API_ROOT = "https://www.thesportsdb.com/api/v1/json/123";
const REFRESH_EVERY_MS = 60_000;

const state = {
  coupon: loadCoupon(),
  scanner: null,
  autoRefreshId: null,
};

const el = {
  matchForm: document.getElementById("match-form"),
  homeTeam: document.getElementById("home-team"),
  awayTeam: document.getElementById("away-team"),
  pick: document.getElementById("pick"),
  league: document.getElementById("league"),
  odd: document.getElementById("odd"),
  stake: document.getElementById("stake"),
  saveStakeBtn: document.getElementById("save-stake-btn"),
  totals: document.getElementById("totals"),
  matches: document.getElementById("matches"),
  summary: document.getElementById("summary"),
  status: document.getElementById("status"),
  refreshBtn: document.getElementById("refresh-btn"),
  clearBtn: document.getElementById("clear-btn"),
  startScanBtn: document.getElementById("start-scan-btn"),
  stopScanBtn: document.getElementById("stop-scan-btn"),
  importTextBtn: document.getElementById("import-text-btn"),
  scanText: document.getElementById("scan-text"),
};

init();

function init() {
  bindEvents();
  el.stake.value = formatNumber(state.coupon.stake, 2);
  render();
  startAutoRefresh();
}

function bindEvents() {
  el.matchForm.addEventListener("submit", onAddMatch);
  el.refreshBtn.addEventListener("click", refreshLiveData);
  el.clearBtn.addEventListener("click", onClearCoupon);
  el.startScanBtn.addEventListener("click", startScanner);
  el.stopScanBtn.addEventListener("click", stopScanner);
  el.importTextBtn.addEventListener("click", () => importFromText(el.scanText.value));
  el.saveStakeBtn.addEventListener("click", onSaveStake);
}

function onSaveStake() {
  const stake = normalizeStake(el.stake.value);
  if (stake === null) {
    setStatus("Inserisci una puntata valida (>= 0.5).");
    return;
  }

  state.coupon.stake = stake;
  persist();
  render();
  setStatus("Puntata aggiornata.");
}

function onAddMatch(event) {
  event.preventDefault();
  const home = el.homeTeam.value.trim();
  const away = el.awayTeam.value.trim();
  const pick = el.pick.value;
  const league = el.league.value.trim();
  const odd = normalizeOdd(el.odd.value);

  if (!home || !away) {
    setStatus("Compila entrambe le squadre.");
    return;
  }

  if (odd === null) {
    setStatus("Inserisci una quota valida (>= 1.01).");
    return;
  }

  state.coupon.matches.push(createMatch({ home, away, pick, league, odd }));
  persist();
  render();
  setStatus("Partita aggiunta alla schedina.");
  el.matchForm.reset();
  el.odd.value = "1.50";
}

function onClearCoupon() {
  if (!state.coupon.matches.length) {
    return;
  }
  const confirmed = window.confirm("Vuoi cancellare tutta la schedina?");
  if (!confirmed) {
    return;
  }
  state.coupon = createEmptyCoupon();
  persist();
  el.stake.value = formatNumber(state.coupon.stake, 2);
  render();
  setStatus("Schedina cancellata.");
}

function render() {
  const matches = state.coupon.matches;
  const totals = computeCouponTotals(matches, state.coupon.stake);

  el.totals.textContent = `Puntata EUR ${formatNumber(state.coupon.stake, 2)} | Quota totale ${formatNumber(totals.totalOdd, 2)} | Vincita potenziale EUR ${formatNumber(totals.potentialPayout, 2)} | Stato schedina: ${totals.ticketState}`;

  if (!matches.length) {
    el.matches.innerHTML = `<p class="hint">Nessuna partita in schedina.</p>`;
    el.summary.textContent = "Aggiungi partite manualmente o tramite scansione.";
    return;
  }

  const stats = countStats(matches);
  el.summary.textContent = `Totale ${matches.length} | In vantaggio ${stats.ahead} | In svantaggio ${stats.behind} | In attesa ${stats.waiting} | Chiuse ${stats.finished}`;

  el.matches.innerHTML = matches
    .map((match, idx) => {
      const badge = statusBadge(match.betStatus);
      return `
        <article class="match-card">
          <div class="match-top">
            <strong>${escapeHtml(match.home)} vs ${escapeHtml(match.away)}</strong>
            <span class="badge ${badge.className}">${badge.label}</span>
          </div>
          <div class="meta">Pronostico: ${match.pick} ${match.league ? `| ${escapeHtml(match.league)}` : ""} | Quota: ${formatNumber(match.odd, 2)}</div>
          <div class="meta">Punteggio: ${match.score || "-"} | Stato partita: ${match.matchStatus || "non trovato"}</div>
          <div class="meta">Aggiornata: ${match.lastUpdate ? new Date(match.lastUpdate).toLocaleString("it-IT") : "mai"}</div>
          <div class="row">
            <button class="btn btn-ghost" data-remove="${idx}">Rimuovi</button>
          </div>
        </article>
      `;
    })
    .join("");

  el.matches.querySelectorAll("[data-remove]").forEach((button) => {
    button.addEventListener("click", () => {
      const idx = Number(button.dataset.remove);
      state.coupon.matches.splice(idx, 1);
      persist();
      render();
    });
  });
}

async function refreshLiveData() {
  const matches = state.coupon.matches;
  if (!matches.length) {
    setStatus("Nessuna partita da aggiornare.");
    return;
  }

  setStatus("Aggiornamento live in corso...");

  const updates = await Promise.all(matches.map(fetchMatchData));

  updates.forEach((update, idx) => {
    const current = matches[idx];
    current.matchStatus = update.matchStatus;
    current.score = update.score;
    current.betStatus = computeBetStatus(current.pick, update.homeScore, update.awayScore, update.matchStatus);
    current.lastUpdate = Date.now();
  });

  persist();
  render();
  setStatus(`Aggiornate ${matches.length} partite.`);
}

async function fetchMatchData(match) {
  try {
    const query = `${match.home}_vs_${match.away}`.replace(/\s+/g, "_");
    const url = `${API_ROOT}/searchevents.php?e=${encodeURIComponent(query)}`;
    const response = await fetch(url);
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }

    const data = await response.json();
    const events = Array.isArray(data?.event) ? data.event : [];
    const selected = pickBestEvent(events, match.home, match.away);

    if (!selected) {
      return {
        matchStatus: "non trovata",
        score: "-",
        homeScore: null,
        awayScore: null,
      };
    }

    const homeScore = normalizeScore(selected.intHomeScore);
    const awayScore = normalizeScore(selected.intAwayScore);
    const score = homeScore === null || awayScore === null ? "-" : `${homeScore}-${awayScore}`;

    return {
      matchStatus: selected.strStatus || "sconosciuto",
      score,
      homeScore,
      awayScore,
    };
  } catch (error) {
    return {
      matchStatus: "errore API",
      score: "-",
      homeScore: null,
      awayScore: null,
    };
  }
}

function pickBestEvent(events, home, away) {
  if (!events.length) {
    return null;
  }

  const homeNorm = normalizeName(home);
  const awayNorm = normalizeName(away);

  let best = null;
  let bestScore = -1;

  for (const event of events) {
    const h = normalizeName(event.strHomeTeam || "");
    const a = normalizeName(event.strAwayTeam || "");
    const score = (h === homeNorm ? 2 : h.includes(homeNorm) ? 1 : 0) +
      (a === awayNorm ? 2 : a.includes(awayNorm) ? 1 : 0);

    if (score > bestScore) {
      best = event;
      bestScore = score;
    }
  }

  return best;
}

function computeBetStatus(pick, homeScore, awayScore, matchStatus) {
  if (homeScore === null || awayScore === null) {
    return "waiting";
  }

  const status = String(matchStatus || "").toLowerCase();
  const finished = status.includes("match finished") || status === "ft" || status.includes("after penalties");

  const outcome = homeScore > awayScore ? "1" : homeScore < awayScore ? "2" : "X";

  if (outcome === pick) {
    return finished ? "won" : "ahead";
  }

  return finished ? "lost" : "behind";
}

function statusBadge(status) {
  switch (status) {
    case "won":
      return { label: "Vinta", className: "badge-ok" };
    case "ahead":
      return { label: "In vantaggio", className: "badge-ok" };
    case "lost":
      return { label: "Persa", className: "badge-bad" };
    case "behind":
      return { label: "In svantaggio", className: "badge-bad" };
    default:
      return { label: "In attesa", className: "badge-wait" };
  }
}

function countStats(matches) {
  const stats = {
    ahead: 0,
    behind: 0,
    waiting: 0,
    finished: 0,
  };

  for (const match of matches) {
    if (match.betStatus === "ahead" || match.betStatus === "won") {
      stats.ahead += 1;
    } else if (match.betStatus === "behind" || match.betStatus === "lost") {
      stats.behind += 1;
    } else {
      stats.waiting += 1;
    }

    if (match.betStatus === "won" || match.betStatus === "lost") {
      stats.finished += 1;
    }
  }

  return stats;
}

function computeCouponTotals(matches, stake) {
  if (!matches.length) {
    return {
      totalOdd: 1,
      potentialPayout: stake,
      ticketState: "vuota",
    };
  }

  const totalOdd = matches.reduce((acc, match) => acc * normalizeOdd(match.odd, 1), 1);
  const potentialPayout = stake * totalOdd;
  const hasLost = matches.some((match) => match.betStatus === "lost");
  const allFinished = matches.every((match) => match.betStatus === "won" || match.betStatus === "lost");

  let ticketState = "aperta";
  if (hasLost) {
    ticketState = "persa";
  } else if (allFinished) {
    ticketState = "vinta";
  }

  return {
    totalOdd,
    potentialPayout: hasLost ? 0 : potentialPayout,
    ticketState,
  };
}

async function startScanner() {
  if (!window.Html5QrcodeScanner) {
    setStatus("Libreria scanner non disponibile.");
    return;
  }

  if (state.scanner) {
    return;
  }

  state.scanner = new Html5QrcodeScanner(
    "reader",
    {
      fps: 8,
      qrbox: { width: 260, height: 160 },
      formatsToSupport: [
        Html5QrcodeSupportedFormats.QR_CODE,
        Html5QrcodeSupportedFormats.CODE_128,
        Html5QrcodeSupportedFormats.EAN_13,
        Html5QrcodeSupportedFormats.EAN_8,
      ],
    },
    false,
  );

  state.scanner.render(
    (decodedText) => {
      el.scanText.value = decodedText;
      importFromText(decodedText);
    },
    () => {},
  );

  el.startScanBtn.disabled = true;
  el.stopScanBtn.disabled = false;
  setStatus("Scanner avviato.");
}

async function stopScanner() {
  if (!state.scanner) {
    return;
  }

  await state.scanner.clear();
  state.scanner = null;
  el.startScanBtn.disabled = false;
  el.stopScanBtn.disabled = true;
  setStatus("Scanner fermato.");
}

function importFromText(raw) {
  const result = parseImportedText(raw);
  if (!result.matches.length) {
    setStatus("Codice letto, ma non contiene partite riconoscibili. Inseriscile manualmente.");
    return;
  }

  state.coupon.matches.push(...result.matches.map(createMatch));

  if (result.stake !== null) {
    state.coupon.stake = result.stake;
    el.stake.value = formatNumber(result.stake, 2);
  }

  persist();
  render();
  setStatus(`Importate ${result.matches.length} partite (${result.source}).`);
}

function parseImportedText(raw) {
  if (!raw || !raw.trim()) {
    return { matches: [], stake: null, source: "vuoto" };
  }

  const txt = raw.trim();

  const bookmakerParsed = parseBookmakerTicket(txt);
  if (bookmakerParsed.matches.length) {
    return { ...bookmakerParsed, source: "parser bookmaker" };
  }

  try {
    const obj = JSON.parse(txt);

    if (Array.isArray(obj)) {
      return {
        matches: obj.filter(isValidMatchLike).map(normalizeMatchLike),
        stake: null,
        source: "json array",
      };
    }

    if (obj && Array.isArray(obj.matches)) {
      return {
        matches: obj.matches.filter(isValidMatchLike).map(normalizeMatchLike),
        stake: normalizeStake(obj.stake),
        source: "json payload",
      };
    }

    if (isValidMatchLike(obj)) {
      return {
        matches: [normalizeMatchLike(obj)],
        stake: normalizeStake(obj.stake),
        source: "json singolo",
      };
    }
  } catch {
    // Continue with non-JSON parsers.
  }

  try {
    const url = new URL(txt);

    const selectionsRaw = url.searchParams.get("selections");
    if (selectionsRaw) {
      const parsedSelections = parseSelectionList(selectionsRaw);
      return {
        matches: parsedSelections,
        stake: normalizeStake(url.searchParams.get("stake")),
        source: "url bookmaker",
      };
    }

    const home = url.searchParams.get("home");
    const away = url.searchParams.get("away");
    const pick = url.searchParams.get("pick") || "1";
    const league = url.searchParams.get("league") || "";
    const odd = normalizeOdd(url.searchParams.get("odd"), 1.5);

    if (home && away) {
      return {
        matches: [{ home, away, pick, league, odd }],
        stake: normalizeStake(url.searchParams.get("stake")),
        source: "url singolo",
      };
    }
  } catch {
    // Not a URL.
  }

  const fromLines = txt
    .split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const [teams, pickRaw = "1", oddRaw = "1.50"] = line.split("|").map((part) => part.trim());
      const sep = teams.includes("-") ? "-" : teams.includes(" vs ") ? " vs " : null;
      if (!sep) {
        return null;
      }
      const [home, away] = teams.split(sep).map((part) => part.trim());
      if (!home || !away) {
        return null;
      }
      return {
        home,
        away,
        pick: normalizePick(pickRaw),
        league: "",
        odd: normalizeOdd(oddRaw, 1.5),
      };
    })
    .filter(Boolean);

  return { matches: fromLines, stake: null, source: "testo righe" };
}

function parseBookmakerTicket(input) {
  const normalized = input.replace(/\r/g, "");

  // Dedicated parser for key/value payload often embedded in QR text.
  // Example:
  // BOOKMAKER=SNAI;STAKE=10;SELECTIONS=Inter-Milan|1|1.85,Napoli-Juventus|X|3.10
  const bookmaker = getKeyValue(normalized, "BOOKMAKER");
  const selections = getKeyValue(normalized, "SELECTIONS") || getKeyValue(normalized, "EVENTS");

  if (!bookmaker && !selections) {
    return { matches: [], stake: null };
  }

  const matches = parseSelectionList(selections || "");
  return {
    matches,
    stake: normalizeStake(getKeyValue(normalized, "STAKE")),
  };
}

function parseSelectionList(rawSelections) {
  return String(rawSelections)
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((entry) => {
      const [teamsRaw = "", pickRaw = "1", oddRaw = "1.50", leagueRaw = ""] = entry
        .split("|")
        .map((x) => x.trim());
      const sep = teamsRaw.includes("-") ? "-" : teamsRaw.includes(" vs ") ? " vs " : null;
      if (!sep) {
        return null;
      }
      const [home, away] = teamsRaw.split(sep).map((x) => x.trim());
      if (!home || !away) {
        return null;
      }

      return {
        home,
        away,
        pick: normalizePick(pickRaw),
        odd: normalizeOdd(oddRaw, 1.5),
        league: leagueRaw,
      };
    })
    .filter(Boolean);
}

function getKeyValue(text, key) {
  const regex = new RegExp(`(?:^|[;\\n])\\s*${key}\\s*[:=]\\s*([^;\\n]+)`, "i");
  const match = text.match(regex);
  return match ? match[1].trim() : null;
}

function isValidMatchLike(obj) {
  return obj && typeof obj.home === "string" && typeof obj.away === "string";
}

function normalizeMatchLike(obj) {
  return {
    home: obj.home.trim(),
    away: obj.away.trim(),
    pick: normalizePick(obj.pick || "1"),
    league: typeof obj.league === "string" ? obj.league.trim() : "",
    odd: normalizeOdd(obj.odd, 1.5),
  };
}

function normalizePick(pick) {
  const normalized = String(pick).toUpperCase();
  return normalized === "1" || normalized === "X" || normalized === "2" ? normalized : "1";
}

function normalizeOdd(value, fallback = null) {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 1.01) {
    return fallback;
  }
  return n;
}

function normalizeStake(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0.5) {
    return null;
  }
  return n;
}

function createMatch({ home, away, pick, league = "", odd = 1.5 }) {
  return {
    id: crypto.randomUUID(),
    home: home.trim(),
    away: away.trim(),
    pick: normalizePick(pick),
    league,
    odd: normalizeOdd(odd, 1.5),
    score: "-",
    matchStatus: "in attesa",
    betStatus: "waiting",
    lastUpdate: null,
  };
}

function createEmptyCoupon() {
  return {
    createdAt: Date.now(),
    stake: 10,
    matches: [],
  };
}

function normalizeLoadedCoupon(parsed) {
  const stake = normalizeStake(parsed.stake) ?? 10;
  const matches = parsed.matches
    .filter(isValidMatchLike)
    .map((match) => ({
      ...createMatch(normalizeMatchLike(match)),
      id: match.id || crypto.randomUUID(),
      score: typeof match.score === "string" ? match.score : "-",
      matchStatus: typeof match.matchStatus === "string" ? match.matchStatus : "in attesa",
      betStatus: typeof match.betStatus === "string" ? match.betStatus : "waiting",
      lastUpdate: Number.isFinite(match.lastUpdate) ? match.lastUpdate : null,
    }));

  return {
    createdAt: Number.isFinite(parsed.createdAt) ? parsed.createdAt : Date.now(),
    stake,
    matches,
  };
}

function loadCoupon() {
  try {
    const rawCurrent = localStorage.getItem(STORAGE_KEY);
    if (rawCurrent) {
      const parsed = JSON.parse(rawCurrent);
      if (parsed && Array.isArray(parsed.matches)) {
        return normalizeLoadedCoupon(parsed);
      }
    }

    const rawLegacy = localStorage.getItem(LEGACY_STORAGE_KEY);
    if (rawLegacy) {
      const parsedLegacy = JSON.parse(rawLegacy);
      if (parsedLegacy && Array.isArray(parsedLegacy.matches)) {
        const migrated = normalizeLoadedCoupon(parsedLegacy);
        localStorage.setItem(STORAGE_KEY, JSON.stringify(migrated));
        return migrated;
      }
    }

    return createEmptyCoupon();
  } catch {
    return createEmptyCoupon();
  }
}

function persist() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state.coupon));
}

function startAutoRefresh() {
  if (state.autoRefreshId) {
    clearInterval(state.autoRefreshId);
  }

  state.autoRefreshId = setInterval(() => {
    refreshLiveData();
  }, REFRESH_EVERY_MS);
}

function normalizeName(value) {
  return value
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9 ]/g, "")
    .trim();
}

function normalizeScore(value) {
  if (value === null || value === undefined || value === "") {
    return null;
  }
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function formatNumber(value, fractionDigits) {
  return Number(value).toFixed(fractionDigits);
}

function setStatus(message) {
  el.status.textContent = message;
}

function escapeHtml(value) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}
