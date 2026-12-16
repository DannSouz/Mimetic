/* =========================================================
   Typtation Local — Core App, i18n, Router, Catalog & Modals
   ========================================================= */

const I18N = {
  pt: {
    nav_explore: "Explorar",
    nav_notebook: "Caderno",
    nav_wordbook: "Vocabulário",
    nav_method: "Método",
    btn_add_video: "Adicionar vídeo",
    hero_eyebrow: "OUÇA · DIGITE · DOMINE O INGLÊS",
    hero_title_1: "Transforme o inglês que você ouve",
    hero_title_2: "no inglês que você entende e fala.",
    hero_sub: "Pratique ditado interativo com vídeos reais do YouTube, arquivos locais ou roteiros em áudio. 100% local, sem limites e com todos os modos liberados.",
    sort_newest: "Recentes",
    sort_popular: "Populares",
    sort_shortest: "Mais curtos",
    lvl_all: "Todos os níveis",
    lvl_beginner: "Iniciante",
    lvl_intermediate: "Intermediário",
    lvl_advanced: "Avançado",
    cat_all: "Todas",
    videos_to_practice: "vídeos para praticar",
    import_yt_short: "Importar do YouTube / Arquivo",
    back_home: "Explorar",
    sound_on: "Som ligado",
    sound_off: "Som mudo",
    edit_subs: "Editar legendas",
    listen_through: "Ouvir direto",
    say_it: "Falar",
    lt_banner: "Ouvindo direto (sem pausas) — Pegue o ritmo geral primeiro. Quando quiser, volte ao ditado frase por frase.",
    start_dictation: "Começar ditado",
    shadow_speak: "Ouvir modelo e falar",
    hint_answer: "Resposta",
    hint_translation: "Tradução",
    hint_nav: "Frase",
    hint_skipping: "Pulando espaço",
    aid_answer: "Resposta",
    aid_translation: "Tradução",
    todays_practice: "Prática de hoje:",
    mode_arrange: "Tap to Arrange",
    mode_common: "Common words",
    mode_every: "Every word",
    mode_dictation: "Dictation",
    mode_shadowing: "Shadowing",
    skip_space: "Pular espaço",
    nb_view_all: "Ver tudo / Imprimir →",
    nb_library_title: "Seus Cadernos de Ditado",
    nb_all: "Todos os cadernos",
    wb_title: "Vocabulário Salvo",
    wb_start_review: "Revisar agora",
    stuck_msg: "Se travar, tudo bem conferir a resposta",
    show_answer_btn: "Ver resposta",
  },
  en: {
    nav_explore: "Find videos",
    nav_notebook: "Notebook",
    nav_wordbook: "Wordbook",
    nav_method: "Method",
    btn_add_video: "Add video",
    hero_eyebrow: "LISTEN · TYPE · MASTER ENGLISH",
    hero_title_1: "Turn the English you hear",
    hero_title_2: "into English you understand and speak.",
    hero_sub: "Practice interactive dictation with real YouTube videos, local media files, or offline audio scripts. 100% local, unlimited, with every mode unlocked.",
    sort_newest: "Newest",
    sort_popular: "Popular",
    sort_shortest: "Shortest",
    lvl_all: "All levels",
    lvl_beginner: "Beginner",
    lvl_intermediate: "Intermediate",
    lvl_advanced: "Advanced",
    cat_all: "All",
    videos_to_practice: "videos to practice",
    import_yt_short: "Import YouTube / Local File",
    back_home: "Explore",
    sound_on: "Sound on",
    sound_off: "Sound off",
    edit_subs: "Edit subtitles",
    listen_through: "Listen through",
    say_it: "Say it",
    lt_banner: "Listening through (no pauses) — Get the overall flow first. When ready, switch back to phrase-by-phrase dictation.",
    start_dictation: "Start dictation",
    shadow_speak: "Listen & Shadow",
    hint_answer: "Answer",
    hint_translation: "Translation",
    hint_nav: "Line",
    hint_skipping: "Skipping space",
    aid_answer: "Answer",
    aid_translation: "Translation",
    todays_practice: "Today's Practice:",
    mode_arrange: "Tap to Arrange",
    mode_common: "Common words",
    mode_every: "Every word",
    mode_dictation: "Dictation",
    mode_shadowing: "Shadowing",
    skip_space: "Skip space",
    nb_view_all: "View all / Print →",
    nb_library_title: "Your Dictation Notebooks",
    nb_all: "All notebooks",
    wb_title: "Saved Wordbook",
    wb_start_review: "Review now",
    stuck_msg: "If you're stuck, it's OK to check the answer",
    show_answer_btn: "Show answer",
  },
};

window.AppState = {
  lang: localStorage.getItem("typtation_lang") || "pt",
  soundEnabled: localStorage.getItem("typtation_sound") !== "false",
  route: "explore",
  videos: [],
  filters: { search: "", level: "all", category: "all", sort: "newest" },
  todayStats: { sentences: 0, words_caught: 0, no_mistakes: 0 },
};

/* ---------------- Audio Feedback (Web Audio Synth) ---------------- */
const SoundFX = (() => {
  let ctx = null;
  function getCtx() {
    if (!ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) ctx = new AC();
    }
    return ctx;
  }
  function beep(freq, dur, type = "sine", gainVal = 0.06) {
    if (!window.AppState.soundEnabled) return;
    const c = getCtx();
    if (!c) return;
    if (c.state === "suspended") c.resume();
    const osc = c.createOscillator();
    const gain = c.createGain();
    osc.type = type;
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(gainVal, c.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, c.currentTime + dur);
    osc.connect(gain);
    gain.connect(c.destination);
    osc.start();
    osc.stop(c.currentTime + dur);
  }
  return {
    tick: () => beep(640, 0.04, "triangle", 0.045),
    wrong: () => beep(170, 0.11, "sawtooth", 0.055),
    success: () => {
      beep(523.25, 0.09, "sine", 0.07);
      setTimeout(() => beep(659.25, 0.12, "sine", 0.07), 70);
      setTimeout(() => beep(783.99, 0.18, "sine", 0.07), 140);
    },
  };
})();
window.SoundFX = SoundFX;

/* ---------------- Helpers ---------------- */
async function apiFetch(url, options = {}) {
  const res = await fetch(url, {
    headers: { "Content-Type": "application/json", ...(options.headers || {}) },
    ...options,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Erro HTTP ${res.status}`);
  }
  return data;
}
window.apiFetch = apiFetch;

function formatTime(sec) {
  sec = Math.max(0, Math.floor(sec || 0));
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}
window.formatTime = formatTime;

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
window.escapeHtml = escapeHtml;

let toastTimer = null;
function showToast(msg) {
  const el = document.getElementById("toast");
  el.textContent = msg;
  el.classList.remove("hidden");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add("hidden"), 2800);
}
window.showToast = showToast;

function applyI18n() {
  const dict = I18N[window.AppState.lang] || I18N.pt;
  document.querySelectorAll("[data-i18n]").forEach((el) => {
    const key = el.getAttribute("data-i18n");
    if (dict[key]) el.textContent = dict[key];
  });
  updateStatsDisplay();
}

function updateStatsDisplay() {
  const s = window.AppState.todayStats;
  const isEn = window.AppState.lang === "en";
  const text = isEn
    ? `${s.sentences} sentences · Words caught: ${s.words_caught} · No mistakes: ${s.no_mistakes}`
    : `${s.sentences} frases · Palavras captadas: ${s.words_caught} · Sem erros: ${s.no_mistakes}`;
  const studyText =
    s.sentences === 0
      ? isEn
        ? "Each sentence you type will appear here."
        : "Cada frase que você digitar aparecerá aqui."
      : text;
  const exploreEl = document.getElementById("explore-stats-text");
  const studyEl = document.getElementById("study-today-stats");
  if (exploreEl) exploreEl.textContent = (isEn ? "Today's Practice: " : "Prática de hoje: ") + text;
  if (studyEl) studyEl.textContent = studyText;
}
window.updateStatsDisplay = updateStatsDisplay;

async function refreshTodayStats() {
  try {
    const res = await apiFetch("/api/stats/today");
    window.AppState.todayStats = res.stats;
    updateStatsDisplay();
  } catch (_) {}
}
window.refreshTodayStats = refreshTodayStats;

/* ---------------- Router ---------------- */
function navigateTo(route, param = null) {
  if (window.StudyPlayer && window.AppState.route === "study" && route !== "study") {
    window.StudyPlayer.pause();
  }

  window.AppState.route = route;
  document.querySelectorAll(".view").forEach((v) => v.classList.remove("active"));
  const target = document.getElementById(`view-${route}`);
  if (target) target.classList.add("active");

  document.querySelectorAll(".nav-link").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.route === route);
  });

  if (route === "explore") {
    loadCatalog();
  } else if (route === "study" && param) {
    window.StudyPlayer.openVideo(param);
  } else if (route === "notebook") {
    if (param) {
      window.StudyTools.openNotebookDetail(param);
    } else {
      window.StudyTools.loadNotebookLibrary();
    }
  } else if (route === "wordbook") {
    window.StudyTools.loadWordbook();
  }
  window.scrollTo({ top: 0, behavior: "smooth" });
}
window.navigateTo = navigateTo;

/* ---------------- Explore Catalog ---------------- */
async function loadCatalog() {
  try {
    const data = await apiFetch("/api/videos");
    window.AppState.videos = data.videos || [];
    renderCatalog();
  } catch (err) {
    showToast("Erro ao carregar vídeos: " + err.message);
  }
}
window.loadCatalog = loadCatalog;

function renderCatalog() {
  const { search, level, category, sort } = window.AppState.filters;
  let list = [...window.AppState.videos];

  if (search) {
    const q = search.toLowerCase();
    list = list.filter(
      (v) =>
        (v.title || "").toLowerCase().includes(q) ||
        (v.author || "").toLowerCase().includes(q) ||
        (v.category || "").toLowerCase().includes(q)
    );
  }
  if (level !== "all") {
    list = list.filter((v) => v.level === level);
  }
  if (category !== "all") {
    list = list.filter((v) => v.category === category);
  }

  if (sort === "popular") {
    list.sort((a, b) => (b.views || 0) - (a.views || 0));
  } else if (sort === "shortest") {
    list.sort((a, b) => (a.duration || 9999) - (b.duration || 9999));
  } else {
    list.sort((a, b) => (b.created_at || "").localeCompare(a.created_at || ""));
  }

  document.getElementById("video-count-num").textContent = list.length;
  const grid = document.getElementById("video-grid");
  if (!list.length) {
    grid.innerHTML = `<div class="card" style="padding:28px;grid-column:1/-1;text-align:center;color:var(--ink-muted)">Nenhum vídeo encontrado com esses filtros.</div>`;
    return;
  }

  grid.innerHTML = list
    .map((v) => {
      const pct = v.line_count > 0 ? Math.min(100, Math.round((v.completed_count / v.line_count) * 100)) : 0;
      const thumbHtml = v.thumbnail_url
        ? `<img src="${escapeHtml(v.thumbnail_url)}" alt="${escapeHtml(v.title)}" loading="lazy" />`
        : `<div class="thumb-placeholder"><span>${v.source_type === "tts" ? "🎧" : "🎬"}</span><small>${v.source_type === "tts" ? "OFFLINE AUDIO" : "LOCAL MEDIA"}</small></div>`;
      const linesLabel = v.line_count > 0 ? `${v.line_count} frases` : "Legendas prontas";
      return `
        <article class="video-card" data-vid="${escapeHtml(v.id)}">
          <div class="video-thumb-wrap">
            ${thumbHtml}
            <span class="level-badge ${escapeHtml(v.level)}">${escapeHtml(v.level)}</span>
            <span class="duration-badge">${formatTime(v.duration)}</span>
            <button class="btn-delete-card" data-del="${escapeHtml(v.id)}" title="Excluir vídeo">×</button>
          </div>
          <div class="video-card-body">
            <h3 class="video-card-title">${escapeHtml(v.title)}</h3>
            <div class="video-card-meta">
              <span>${escapeHtml(v.category)} · ${linesLabel}</span>
              <span>${pct > 0 ? pct + "%" : ""}</span>
            </div>
            <div class="card-progress-bar">
              <div class="card-progress-fill" style="width:${pct}%"></div>
            </div>
          </div>
        </article>
      `;
    })
    .join("");

  grid.querySelectorAll(".video-card").forEach((card) => {
    card.addEventListener("click", (e) => {
      const delBtn = e.target.closest("[data-del]");
      if (delBtn) {
        e.stopPropagation();
        deleteVideo(delBtn.dataset.del);
        return;
      }
      navigateTo("study", card.dataset.vid);
    });
  });
}

async function deleteVideo(vid) {
  if (!confirm("Remover este vídeo da sua biblioteca local?")) return;
  try {
    await apiFetch(`/api/videos/${encodeURIComponent(vid)}`, { method: "DELETE" });
    showToast("Vídeo removido.");
    loadCatalog();
  } catch (err) {
    showToast("Erro: " + err.message);
  }
}

/* ---------------- Add Video Modal ---------------- */
function openUploadModal() {
  document.getElementById("modal-upload").classList.remove("hidden");
  document.getElementById("yt-search-error")?.classList.add("hidden");
  document.getElementById("yt-error").classList.add("hidden");
  document.getElementById("local-error").classList.add("hidden");
  document.getElementById("tts-error").classList.add("hidden");
}

function closeUploadModal() {
  document.getElementById("modal-upload").classList.add("hidden");
}

function initUploadModal() {
  document.getElementById("btn-open-upload")?.addEventListener("click", openUploadModal);
  document.getElementById("btn-start-quick").addEventListener("click", openUploadModal);
  document.getElementById("btn-inline-add").addEventListener("click", openUploadModal);
  document.getElementById("btn-close-upload").addEventListener("click", closeUploadModal);

  document.getElementById("upload-tabs").addEventListener("click", (e) => {
    const btn = e.target.closest(".tab-btn");
    if (!btn) return;
    const tab = btn.dataset.tab;
    document.querySelectorAll("#upload-tabs .tab-btn").forEach((b) => b.classList.toggle("active", b === btn));
    document.getElementById("form-search").classList.toggle("hidden", tab !== "search");
    document.getElementById("form-youtube").classList.toggle("hidden", tab !== "youtube");
    document.getElementById("form-local").classList.toggle("hidden", tab !== "local");
    document.getElementById("form-tts").classList.toggle("hidden", tab !== "tts");
  });

  // Tab 0: Direct YouTube Search inside TypeApp
  async function runYtSearch() {
    const q = document.getElementById("yt-search-input").value.trim();
    const resEl = document.getElementById("yt-search-results");
    const errEl = document.getElementById("yt-search-error");
    if (!q) return;
    errEl.classList.add("hidden");
    resEl.innerHTML = `<p class="yt-search-placeholder">Buscando no YouTube...</p>`;
    try {
      const data = await apiFetch(`/api/youtube/search?q=${encodeURIComponent(q)}`);
      const items = data.results || [];
      if (!items.length) {
        resEl.innerHTML = `<p class="yt-search-placeholder">Nenhum vídeo encontrado. Tente outro termo em inglês!</p>`;
        return;
      }
      resEl.innerHTML = items
        .map(
          (it) => `
          <div class="yt-result-item">
            <img src="${escapeHtml(it.thumbnail_url)}" alt="" />
            <div class="yt-result-info">
              <div class="yt-result-title" title="${escapeHtml(it.title)}">${escapeHtml(it.title)}</div>
              <div class="yt-result-meta">${escapeHtml(it.author)} ${it.duration_text ? "· " + escapeHtml(it.duration_text) : ""}</div>
            </div>
            <button type="button" class="btn-primary-pill btn-sm" data-import-yt="${escapeHtml(it.youtube_id)}">Importar</button>
          </div>
        `
        )
        .join("");

      resEl.querySelectorAll("[data-import-yt]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          btn.disabled = true;
          btn.textContent = "Importando...";
          errEl.classList.add("hidden");
          try {
            const res = await apiFetch("/api/import/youtube", {
              method: "POST",
              body: JSON.stringify({
                url: btn.dataset.importYt,
                level: document.getElementById("yt-search-level").value,
                category: document.getElementById("yt-search-category").value,
              }),
            });
            closeUploadModal();
            showToast(`Vídeo importado com ${res.line_count} frases!`);
            navigateTo("study", res.id);
          } catch (err) {
            errEl.textContent = err.message;
            errEl.classList.remove("hidden");
            btn.disabled = false;
            btn.textContent = "Importar";
          }
        });
      });
    } catch (err) {
      errEl.textContent = err.message;
      errEl.classList.remove("hidden");
    }
  }

  document.getElementById("btn-yt-search").addEventListener("click", runYtSearch);
  document.getElementById("yt-search-input").addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      runYtSearch();
    }
  });

  // Read .srt file automatically into textarea
  document.getElementById("local-srt-file").addEventListener("change", (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      document.getElementById("local-srt-text").value = reader.result;
    };
    reader.readAsText(file);
  });

  // Form 1: YouTube
  document.getElementById("form-youtube").addEventListener("submit", async (e) => {
    e.preventDefault();
    const errEl = document.getElementById("yt-error");
    const btn = document.getElementById("btn-submit-yt");
    errEl.classList.add("hidden");
    btn.disabled = true;
    btn.textContent = "Importando legendas...";
    try {
      const res = await apiFetch("/api/import/youtube", {
        method: "POST",
        body: JSON.stringify({
          url: document.getElementById("yt-url-input").value,
          level: document.getElementById("yt-level").value,
          category: document.getElementById("yt-category").value,
          title: document.getElementById("yt-title-input").value,
          srt: document.getElementById("yt-srt-input").value,
        }),
      });
      closeUploadModal();
      e.target.reset();
      showToast(`Importado com ${res.line_count} frases!`);
      navigateTo("study", res.id);
    } catch (err) {
      errEl.textContent = err.message;
      errEl.classList.remove("hidden");
    } finally {
      btn.disabled = false;
      btn.textContent = "Importar do YouTube";
    }
  });

  // Form 2: Local media + SRT
  document.getElementById("form-local").addEventListener("submit", async (e) => {
    e.preventDefault();
    const errEl = document.getElementById("local-error");
    const btn = document.getElementById("btn-submit-local");
    errEl.classList.add("hidden");
    const mediaFile = document.getElementById("local-media-file").files[0];
    if (!mediaFile) return;

    btn.disabled = true;
    btn.textContent = "Enviando arquivo...";
    try {
      const b64 = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = reject;
        reader.readAsDataURL(mediaFile);
      });
      const res = await apiFetch("/api/import/local", {
        method: "POST",
        body: JSON.stringify({
          title: document.getElementById("local-title").value,
          filename: mediaFile.name,
          media_base64: b64,
          srt: document.getElementById("local-srt-text").value,
          level: document.getElementById("local-level").value,
          category: document.getElementById("local-category").value,
        }),
      });
      closeUploadModal();
      e.target.reset();
      showToast(`Arquivo importado com ${res.line_count} frases!`);
      navigateTo("study", res.id);
    } catch (err) {
      errEl.textContent = err.message;
      errEl.classList.remove("hidden");
    } finally {
      btn.disabled = false;
      btn.textContent = "Importar arquivo local";
    }
  });

  // Form 3: Offline TTS Script
  document.getElementById("form-tts").addEventListener("submit", async (e) => {
    e.preventDefault();
    const errEl = document.getElementById("tts-error");
    errEl.classList.add("hidden");
    try {
      const res = await apiFetch("/api/import/tts", {
        method: "POST",
        body: JSON.stringify({
          title: document.getElementById("tts-title").value,
          script: document.getElementById("tts-script").value,
          level: document.getElementById("tts-level").value,
          category: document.getElementById("tts-category").value,
        }),
      });
      closeUploadModal();
      e.target.reset();
      showToast(`Aula offline criada com ${res.line_count} frases!`);
      navigateTo("study", res.id);
    } catch (err) {
      errEl.textContent = err.message;
      errEl.classList.remove("hidden");
    }
  });
}

/* ---------------- Init ---------------- */
document.addEventListener("DOMContentLoaded", () => {
  // Language selector
  const langSelect = document.getElementById("lang-select");
  langSelect.value = window.AppState.lang;
  langSelect.addEventListener("change", () => {
    window.AppState.lang = langSelect.value;
    localStorage.setItem("typtation_lang", langSelect.value);
    applyI18n();
  });

  // Header navigation
  document.getElementById("brand-link").addEventListener("click", (e) => {
    e.preventDefault();
    navigateTo("explore");
  });
  document.querySelectorAll(".nav-link").forEach((btn) => {
    btn.addEventListener("click", () => navigateTo(btn.dataset.route));
  });
  document.getElementById("btn-back-explore").addEventListener("click", () => navigateTo("explore"));

  // Filters
  document.getElementById("explore-search").addEventListener("input", (e) => {
    window.AppState.filters.search = e.target.value;
    renderCatalog();
  });
  document.getElementById("level-pills").addEventListener("click", (e) => {
    const pill = e.target.closest(".pill");
    if (!pill) return;
    document.querySelectorAll("#level-pills .pill").forEach((p) => p.classList.toggle("active", p === pill));
    window.AppState.filters.level = pill.dataset.level;
    renderCatalog();
  });
  document.getElementById("category-pills").addEventListener("click", (e) => {
    const pill = e.target.closest(".pill");
    if (!pill) return;
    document.querySelectorAll("#category-pills .pill").forEach((p) => p.classList.toggle("active", p === pill));
    window.AppState.filters.category = pill.dataset.category;
    renderCatalog();
  });
  document.getElementById("sort-pills").addEventListener("click", (e) => {
    const pill = e.target.closest(".pill");
    if (!pill) return;
    document.querySelectorAll("#sort-pills .pill").forEach((p) => p.classList.toggle("active", p === pill));
    window.AppState.filters.sort = pill.dataset.sort;
    renderCatalog();
  });

  // Sound toggle
  const soundBtn = document.getElementById("btn-sound-toggle");
  function syncSoundBtn() {
    soundBtn.textContent = window.AppState.soundEnabled ? "🔊 Som ligado" : "🔇 Som mudo";
  }
  syncSoundBtn();
  soundBtn.addEventListener("click", () => {
    window.AppState.soundEnabled = !window.AppState.soundEnabled;
    localStorage.setItem("typtation_sound", String(window.AppState.soundEnabled));
    syncSoundBtn();
  });

  initUploadModal();
  applyI18n();
  refreshTodayStats();
  loadCatalog();

  // Client lifecycle heartbeat (enables auto-shutdown when launched from desktop shortcut)
  const clientId = (window.crypto && crypto.randomUUID)
    ? crypto.randomUUID()
    : `c_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const sendPing = () => {
    fetch(`/api/client/ping?id=${encodeURIComponent(clientId)}`, {
      method: "POST",
      keepalive: true,
    }).catch(() => {});
  };
  const sendClosing = () => {
    const url = `/api/client/closing?id=${encodeURIComponent(clientId)}`;
    if (navigator.sendBeacon) {
      navigator.sendBeacon(url);
    } else {
      fetch(url, { method: "POST", keepalive: true }).catch(() => {});
    }
  };
  sendPing();
  setInterval(sendPing, 3000);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) sendPing();
  });
  window.addEventListener("pagehide", sendClosing);
  window.addEventListener("beforeunload", sendClosing);
});
