/* =========================================================
   Typtation Local — Unified Player & All 5 Study Modes
   ========================================================= */

// High-frequency everyday English words (for "Common words" mode)
const COMMON_WORDS = new Set(
  (
    "a about above across after again against all almost alone along already also although always am among an and another any anyone anything around as ask at away back be because been before began begin behind being believe below best better between big both bring brought but by call came can cannot could day did different do does doing done down during each early earth easy eat else end enough even ever every everyone everything example eye face fact family far feel few find first five for form found four from get give go going good got great group hand happen hard has have he head hear heard help her here high him himself his home house how however i idea if important in into is it its just keep kind know knew known land large last late later laugh learn leave left less let life light like line little live long look lot love made make man many may me mean men might mind minute miss moment money month more morning most mother move much must my name near need never new next night no not nothing now number of off often oh old on once one only open or order other our out over own part people perhaps person place plan play point possible power problem put question quite read ready real really reason right room run said same saw say school sea second see seem seen set several she should show side since six small so some someone something sometimes soon sound speak start state still stop story study such sure take talk tell ten than thank that the their them then there these they thing think this those though thought three through time to today together told too took top toward try turn two under understand until up upon us use used very want war was watch water way we week well went were what when where whether which while white who whole why will with without woman women word work world would write year yes yet you young your " +
    "im ive id ill youre youve youd youll hes shes its were theyve theyre dont doesnt didnt wont wouldnt cant couldnt shouldnt wasnt werent isnt arent havent hasnt hadnt lets thats whats whos theres heres"
  ).split(" ")
);

let ytApiReady = false;
window.onYouTubeIframeAPIReady = () => {
  ytApiReady = true;
};

const StudyPlayer = (() => {
  let video = null;
  let subtitles = [];
  let progressMap = {};
  let notebookMap = {};
  let currentIdx = 0;
  let mode = "common"; // arrange | common | every | dictation | shadowing
  let skipSpace = true;
  let loopEnabled = true; // Repeats sentence after a calm 1.3s pause until typed (Esc pauses)
  let listenThrough = false;
  let playbackRate = 0.75;
  let isPlaying = false;
  let hasStartedVideo = false;
  let redoFilterIndices = null; // optional subset for "Redo red-marked lines"

  // Media drivers
  let ytPlayer = null;
  let pollTimer = null;
  let repeatTimer = null;
  let ttsSpeaking = false;
  let lastSeekAt = 0;

  // Typing state for current line
  let tokens = []; // [{ raw, clean, isBlank, letters: [{ ch, expected, status, wrongChar }], done, missed }]
  let activeTokenIdx = -1;
  let activeCharIdx = 0;
  let lineMistakes = 0;
  let lineReplays = 0;
  let stuckDismissed = false;
  let stuckAnswerShown = false;
  let hintsDismissed = false;
  let lastCompletedSubIdx = -1;
  let lineStartTime = 0;
  let lineTypedChars = 0;
  let sessionMissedWords = new Set();
  let answerHeld = false;
  let translationHeld = false;
  let dictationChecked = false;

  // Arrange mode state
  let arrangeExpectedOrder = []; // indices of blank tokens
  let arrangePos = 0;

  // Speech recognition & voice recorder (Shadowing PRO)
  let activeRec = null;
  let mediaRecorder = null;
  let recordedChunks = [];
  let lastRecordingUrl = null;
  let shadowStartMs = 0;

  /* ---------------- Tokenization ---------------- */
  function normalizeWord(w) {
    return w.toLowerCase().replace(/[^a-z0-9]/g, "");
  }

  function buildTokensForLine(text) {
    const rawParts = text.split(/\s+/).filter(Boolean);
    const built = rawParts.map((raw) => {
      const letters = [];
      for (const ch of raw) {
        if (/[A-Za-z0-9]/.test(ch)) {
          letters.push({ ch, expected: ch.toLowerCase(), typed: false, wrongChar: "" });
        } else {
          letters.push({ ch, expected: null, typed: true, wrongChar: "" });
        }
      }
      const clean = normalizeWord(raw);
      const hasAlpha = letters.some((l) => l.expected !== null);
      let isBlank = false;
      if (hasAlpha) {
        if (mode === "every" || mode === "arrange") {
          isBlank = true;
        } else if (mode === "common") {
          isBlank = COMMON_WORDS.has(clean) || clean.length <= 4;
        }
      }
      return {
        raw,
        clean,
        isBlank,
        letters,
        done: !isBlank,
        missed: false,
      };
    });

    // Guarantee at least one blank word in Common words mode
    if (mode === "common" && built.length > 0 && !built.some((t) => t.isBlank)) {
      const candidate = built.find((t) => t.letters.some((l) => l.expected !== null));
      if (candidate) {
        candidate.isBlank = true;
        candidate.done = false;
      }
    }
    return built;
  }

  function findNextCursor(startTok = 0, startChar = 0) {
    for (let ti = startTok; ti < tokens.length; ti++) {
      const tok = tokens[ti];
      if (!tok.isBlank || tok.done) continue;
      const cStart = ti === startTok ? startChar : 0;
      for (let ci = cStart; ci < tok.letters.length; ci++) {
        if (tok.letters[ci].expected !== null && !tok.letters[ci].typed) {
          return { ti, ci };
        }
      }
      tok.done = true;
    }
    return null;
  }

  /* ---------------- Open Video ---------------- */
  async function openVideo(videoId, opts = {}) {
    stopPolling();
    pause();
    redoFilterIndices = opts.redoIndices || null;
    if (opts.mode) mode = opts.mode;

    try {
      const data = await window.apiFetch(`/api/videos/${encodeURIComponent(videoId)}`);
      video = data.video;
      subtitles = data.subtitles || [];
      progressMap = data.progress || {};
      notebookMap = data.notebook || {};
      sessionMissedWords = new Set();
      listenThrough = false;
      hasStartedVideo = false;
      clearRepeatTimer();

      document.getElementById("study-video-title").textContent = video.title;
      document.getElementById("study-video-meta").textContent =
        `${video.level} · ${video.category} · ${subtitles.length} frases · ${video.author || ""}`;

      if (!subtitles.length) {
        window.showToast("Este vídeo ainda não tem legendas. Use 'Editar legendas' para adicionar.");
      }

      // Pick starting index
      if (redoFilterIndices && redoFilterIndices.length > 0) {
        currentIdx = redoFilterIndices[0];
      } else {
        const firstIncomplete = subtitles.findIndex((s) => !progressMap[s.idx]);
        currentIdx = firstIncomplete >= 0 ? firstIncomplete : 0;
      }

      setupMediaDriver();
      syncModeUI();
      loadCurrentLine(false);
      updateProgressUI();
      renderInlineNotebook();
    } catch (err) {
      window.showToast("Erro ao abrir vídeo: " + err.message);
    }
  }

  /* ---------------- Media Drivers ---------------- */
  function setupMediaDriver() {
    const ytHost = document.getElementById("yt-player-host");
    const ytShield = document.getElementById("yt-click-shield");
    const localEl = document.getElementById("local-video-el");
    const ttsEl = document.getElementById("tts-stage");

    ytHost.classList.add("hidden");
    ytShield.classList.add("hidden");
    localEl.classList.add("hidden");
    ttsEl.classList.add("hidden");

    if (ytPlayer && typeof ytPlayer.destroy === "function") {
      try {
        ytPlayer.destroy();
      } catch (_) {}
      ytPlayer = null;
    }
    ytHost.innerHTML = "";
    localEl.pause();
    localEl.removeAttribute("src");
    if (window.speechSynthesis) window.speechSynthesis.cancel();

    if (video.source_type === "youtube" && video.youtube_id) {
      ytHost.classList.remove("hidden");
      ytShield.classList.remove("hidden");
      ytShield.classList.add("paused");
      const div = document.createElement("div");
      div.id = "yt-iframe-target";
      ytHost.appendChild(div);

      const disableYouTubeCaptions = (player) => {
        try {
          if (typeof player.unloadModule === "function") {
            player.unloadModule("captions");
            player.unloadModule("cc");
          }
          if (typeof player.setOption === "function") {
            player.setOption("captions", "track", {});
            player.setOption("cc", "track", {});
          }
        } catch (_) {}
      };

      const createYT = () => {
        ytPlayer = new window.YT.Player("yt-iframe-target", {
          host: "https://www.youtube-nocookie.com",
          videoId: video.youtube_id,
          playerVars: {
            controls: 0,
            disablekb: 1,
            fs: 0,
            rel: 0,
            modestbranding: 1,
            cc_load_policy: 0,
            iv_load_policy: 3,
            playsinline: 1,
            origin: window.location.origin,
          },
          events: {
            onReady: () => {
              disableYouTubeCaptions(ytPlayer);
              ytPlayer.setPlaybackRate(playbackRate);
              const total = ytPlayer.getDuration() || video.duration || 0;
              document.getElementById("time-total").textContent = window.formatTime(total);
              document.getElementById("scrubber").max = total || 100;
              seekToCurrentLine(false);
            },
            onApiChange: () => {
              disableYouTubeCaptions(ytPlayer);
            },
            onStateChange: (ev) => {
              disableYouTubeCaptions(ytPlayer);
              if (ev.data === window.YT.PlayerState.PLAYING) {
                isPlaying = true;
                updatePlayButton();
                startPolling();
              } else if (
                ev.data === window.YT.PlayerState.PAUSED ||
                ev.data === window.YT.PlayerState.ENDED
              ) {
                isPlaying = false;
                updatePlayButton();
              }
            },
          },
        });
      };

      if (ytApiReady && window.YT && window.YT.Player) {
        createYT();
      } else {
        const waitYT = setInterval(() => {
          if (window.YT && window.YT.Player) {
            ytApiReady = true;
            clearInterval(waitYT);
            createYT();
          }
        }, 150);
      }
    } else if (video.source_type === "local" && video.media_path) {
      localEl.classList.remove("hidden");
      localEl.src = `/media/${encodeURIComponent(video.media_path)}`;
      localEl.playbackRate = playbackRate;
      localEl.onloadedmetadata = () => {
        document.getElementById("time-total").textContent = window.formatTime(localEl.duration);
        document.getElementById("scrubber").max = localEl.duration || 100;
        seekToCurrentLine(false);
      };
      localEl.onplay = () => {
        isPlaying = true;
        updatePlayButton();
        startPolling();
      };
      localEl.onpause = () => {
        isPlaying = false;
        updatePlayButton();
      };
    } else {
      // Offline TTS mode
      ttsEl.classList.remove("hidden");
      document.getElementById("time-total").textContent = window.formatTime(subtitles.length * 5);
      document.getElementById("scrubber").max = Math.max(1, subtitles.length * 5);
    }
  }

  function getCurrentTimeSec() {
    if (!video) return 0;
    if (video.source_type === "youtube" && ytPlayer && typeof ytPlayer.getCurrentTime === "function") {
      return ytPlayer.getCurrentTime() || 0;
    }
    if (video.source_type === "local") {
      return document.getElementById("local-video-el").currentTime || 0;
    }
    return currentIdx * 5;
  }

  function seekToSec(sec) {
    if (!video) return;
    sec = Math.max(0, sec);
    lastSeekAt = performance.now();
    if (video.source_type === "youtube" && ytPlayer && typeof ytPlayer.seekTo === "function") {
      ytPlayer.seekTo(sec, true);
    } else if (video.source_type === "local") {
      document.getElementById("local-video-el").currentTime = sec;
    }
  }

  function trackLineReplay() {
    if (!video || !subtitles.length) return;
    const sub = subtitles[currentIdx];
    if (!sub) return;
    lineReplays++;
    maybeShowStuckHelper();
    const entry = notebookMap[sub.idx] || {
      subtitle_idx: sub.idx,
      user_text: "",
      has_errors: 0,
      highlights_json: "[]",
      note: "",
      replays: 0,
    };
    entry.replays = (entry.replays || 0) + 1;
    notebookMap[sub.idx] = entry;
    renderInlineNotebook();
    window.apiFetch("/api/notebook/entry", {
      method: "POST",
      body: JSON.stringify({
        video_id: video.id,
        subtitle_idx: sub.idx,
        increment_replay: true,
      }),
    }).catch(() => {});
  }

  function maybeShowStuckHelper() {
    const stuckBar = document.getElementById("stuck-helper-bar");
    const hintBar = document.getElementById("shortcut-hint-bar");
    if (!stuckBar) return;
    const shouldShow =
      !stuckDismissed &&
      !listenThrough &&
      (mode === "common" || mode === "every") &&
      (lineReplays >= 2 || lineMistakes >= 3);
    stuckBar.classList.toggle("hidden", !shouldShow);
    if (hintBar && !hintsDismissed) {
      hintBar.classList.toggle("hidden", shouldShow);
    }
  }

  function clearRepeatTimer() {
    if (repeatTimer) {
      clearTimeout(repeatTimer);
      repeatTimer = null;
    }
  }

  function playCurrentLine() {
    if (!video || !subtitles.length) return;
    const sub = subtitles[currentIdx];
    if (!sub) return;
    clearRepeatTimer();
    hasStartedVideo = true;
    document.getElementById("strip-ready-prompt")?.classList.add("hidden");
    if (!listenThrough && mode !== "dictation") {
      document.getElementById("typing-area").classList.remove("hidden");
    }

    if (video.source_type === "tts") {
      trackLineReplay();
      speakTTSLine(sub.text);
      return;
    }

    const startSec = sub.start_ms / 1000;
    const endSec = sub.end_ms / 1000;
    const now = getCurrentTimeSec();
    if (!listenThrough && (now < startSec - 0.15 || now >= endSec - 0.15)) {
      seekToSec(startSec);
      trackLineReplay();
    }

    if (video.source_type === "youtube" && ytPlayer && typeof ytPlayer.playVideo === "function") {
      ytPlayer.setPlaybackRate(playbackRate);
      ytPlayer.playVideo();
    } else if (video.source_type === "local") {
      const el = document.getElementById("local-video-el");
      el.playbackRate = playbackRate;
      el.play().catch(() => {});
    }
  }

  function seekToCurrentLine(autoPlay = false) {
    const sub = subtitles[currentIdx];
    if (!sub) return;
    if (video.source_type === "tts") {
      if (autoPlay) speakTTSLine(sub.text);
      return;
    }
    seekToSec(sub.start_ms / 1000);
    if (autoPlay) playCurrentLine();
  }

  function pause(keepRepeat = false) {
    if (!keepRepeat) clearRepeatTimer();
    if (!video) return;
    isPlaying = false;
    updatePlayButton();
    if (video.source_type === "youtube" && ytPlayer && typeof ytPlayer.pauseVideo === "function") {
      ytPlayer.pauseVideo();
    } else if (video.source_type === "local") {
      document.getElementById("local-video-el").pause();
    } else if (video.source_type === "tts" && window.speechSynthesis) {
      window.speechSynthesis.cancel();
      ttsSpeaking = false;
      document.getElementById("tts-wave").classList.remove("speaking");
    }
  }

  function togglePlay() {
    if (isPlaying || ttsSpeaking) {
      pause();
    } else {
      playCurrentLine();
    }
  }

  function speakTTSLine(text, onEndCallback = null) {
    if (!window.speechSynthesis) {
      window.showToast("Seu navegador não suporta síntese de voz (Web Speech).");
      return;
    }
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = "en-US";
    utter.rate = playbackRate;
    const voices = window.speechSynthesis.getVoices();
    const enVoice = voices.find((v) => v.lang.startsWith("en-US")) || voices.find((v) => v.lang.startsWith("en"));
    if (enVoice) utter.voice = enVoice;

    utter.onstart = () => {
      ttsSpeaking = true;
      isPlaying = true;
      updatePlayButton();
      document.getElementById("tts-wave").classList.add("speaking");
      document.getElementById("tts-status-text").textContent = "Ouvindo frase...";
    };
    utter.onend = () => {
      ttsSpeaking = false;
      isPlaying = false;
      updatePlayButton();
      document.getElementById("tts-wave").classList.remove("speaking");
      document.getElementById("tts-status-text").textContent = "Digite o que você ouviu (Esc para repetir)";
      if (onEndCallback) {
        onEndCallback();
      } else if (listenThrough && currentIdx < subtitles.length - 1) {
        currentIdx++;
        loadCurrentLine(true);
      }
    };
    window.speechSynthesis.speak(utter);
  }

  function startPolling() {
    stopPolling();
    pollTimer = setInterval(() => {
      if (!video || !subtitles.length) return;
      const now = getCurrentTimeSec();
      document.getElementById("time-current").textContent = window.formatTime(now);
      document.getElementById("scrubber").value = now;

      const sub = subtitles[currentIdx];
      if (!sub) return;

      if (listenThrough) {
        // Auto-sync currentIdx to playback time
        const found = subtitles.findIndex((s) => now * 1000 >= s.start_ms && now * 1000 < s.end_ms);
        if (found >= 0 && found !== currentIdx) {
          currentIdx = found;
          loadCurrentLine(false);
        }
        return;
      }

      // Phrase-by-phrase auto-pause with calm 1.3s breathing pause before repeating (matches video!)
      const endSec = sub.end_ms / 1000;
      if (isPlaying && performance.now() - lastSeekAt > 350 && now >= endSec) {
        pause(true);
        seekToSec(sub.start_ms / 1000);
        if (loopEnabled && !repeatTimer) {
          repeatTimer = setTimeout(() => {
            repeatTimer = null;
            if (window.AppState.route === "study" && !listenThrough && !isPlaying) {
              playCurrentLine();
            }
          }, 1300);
        }
      }
    }, 90);
  }

  function stopPolling() {
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
  }

  function updatePlayButton() {
    const btn = document.getElementById("btn-play-pause");
    btn.textContent = isPlaying ? "⏸" : "▶";
    const shield = document.getElementById("yt-click-shield");
    const overlayBtn = document.getElementById("yt-play-overlay-btn");
    if (shield) shield.classList.toggle("paused", !isPlaying);
    if (overlayBtn) overlayBtn.textContent = isPlaying ? "⏸" : "▶";
  }

  /* ---------------- Line Loading & Rendering ---------------- */
  function loadCurrentLine(autoPlay = true) {
    const sub = subtitles[currentIdx];
    if (!sub) return;

    lineMistakes = 0;
    lineReplays = 0;
    stuckDismissed = false;
    stuckAnswerShown = false;
    lineStartTime = 0;
    lineTypedChars = 0;
    answerHeld = false;
    translationHeld = false;
    dictationChecked = false;
    clearRepeatTimer();

    document.getElementById("strip-perfect-badge").classList.add("hidden");
    document.getElementById("strip-wpm").classList.add("hidden");
    document.getElementById("strip-translation").classList.add("hidden");
    document.getElementById("strip-translation").textContent = "";
    document.getElementById("dictation-translation").classList.add("hidden");
    document.getElementById("stuck-helper-bar")?.classList.add("hidden");
    if (!hintsDismissed) {
      document.getElementById("shortcut-hint-bar")?.classList.remove("hidden");
    }
    const stuckBtn = document.getElementById("btn-stuck-show-answer");
    if (stuckBtn) stuckBtn.classList.remove("active");

    const readyPrompt = document.getElementById("strip-ready-prompt");
    if (readyPrompt) {
      readyPrompt.classList.toggle("hidden", hasStartedVideo || listenThrough || mode === "dictation");
    }

    tokens = buildTokensForLine(sub.text);
    const first = findNextCursor(0, 0);
    activeTokenIdx = first ? first.ti : -1;
    activeCharIdx = first ? first.ci : 0;

    // Mode-specific UI setup
    const subStrip = document.getElementById("subtitle-strip");
    const dictStrip = document.getElementById("inline-dictation-strip");
    const arrangeEl = document.getElementById("arrange-pills");
    const shadowEl = document.getElementById("shadowing-panel");
    const typingEl = document.getElementById("typing-area");
    const ltBanner = document.getElementById("listen-through-banner");

    typingEl.classList.remove("sentence-complete");

    if (listenThrough) {
      subStrip.classList.remove("hidden");
      dictStrip.classList.add("hidden");
      ltBanner.classList.remove("hidden");
      typingEl.classList.add("hidden");
      arrangeEl.classList.add("hidden");
      shadowEl.classList.add("hidden");
    } else if (mode === "dictation") {
      subStrip.classList.add("hidden");
      dictStrip.classList.remove("hidden");
      setupDictationRow(sub);
    } else {
      subStrip.classList.remove("hidden");
      dictStrip.classList.add("hidden");
      ltBanner.classList.add("hidden");
      typingEl.classList.remove("hidden");
      arrangeEl.classList.toggle("hidden", mode !== "arrange");
      shadowEl.classList.toggle("hidden", mode !== "shadowing");

      if (mode === "arrange") {
        setupArrangePills();
      } else if (mode === "shadowing") {
        setupShadowingLine(sub);
      }
      renderTypingArea();
    }

    updateProgressUI();
    renderInlineNotebook();
    seekToCurrentLine(autoPlay);
  }

  function renderTypingArea() {
    const el = document.getElementById("typing-area");
    if (mode === "shadowing") {
      const hideSubs = document.getElementById("chk-shadow-hide")?.checked;
      if (hideSubs) {
        el.innerHTML = `<span style="color:#9CA3AF;font-family:var(--font-sans);font-size:15px">🎧 Modo só ouvido — ouça o modelo e repita em voz alta!</span>`;
      } else {
        el.innerHTML = tokens
          .map((tok, i) => `<span class="word-token revealed-static" data-sidx="${i}">${window.escapeHtml(tok.raw)}</span>`)
          .join("");
      }
      return;
    }

    el.innerHTML = tokens
      .map((tok, ti) => {
        if (!tok.isBlank) {
          return `<span class="word-token revealed-static">${window.escapeHtml(tok.raw)}</span>`;
        }
        const isActive = ti === activeTokenIdx;
        const hasWrong = tok.letters.some((l) => Boolean(l.wrongChar));
        const cls = ["word-token", "blank-word"];
        if (tok.done) cls.push("done-word");
        else if (isActive) {
          cls.push("active-word");
          if (hasWrong) cls.push("wrong-flash");
        }

        const charsHtml = tok.letters
          .map((l, ci) => {
            if (l.expected === null) {
              return `<span class="char-slot">${window.escapeHtml(l.ch)}</span>`;
            }
            const isCursor = isActive && ci === activeCharIdx && mode !== "arrange";
            let cCls = "char-slot";
            let display = "&nbsp;";
            if (l.typed) {
              cCls += isActive ? " typed-active-ok" : " typed-ok";
              display = window.escapeHtml(l.ch);
            } else if (answerHeld) {
              cCls += " hint-shown";
              display = window.escapeHtml(l.ch);
            } else if (l.wrongChar) {
              cCls += " typed-wrong";
              display = window.escapeHtml(l.wrongChar);
            }
            if (isCursor) cCls += " cursor-here";
            return `<span class="${cCls}">${display}</span>`;
          })
          .join("");

        return `<span class="${cls.join(" ")}" data-ti="${ti}" title="Clique para revelar esta palavra">${charsHtml}</span>`;
      })
      .join("");

    // Click any blank word to reveal it (Typtation touch/click behavior)
    el.querySelectorAll(".blank-word").forEach((wEl) => {
      wEl.addEventListener("click", () => {
        const ti = Number(wEl.dataset.ti);
        revealWord(ti);
      });
    });
  }

  function revealWord(ti) {
    const tok = tokens[ti];
    if (!tok || tok.done) return;
    tok.letters.forEach((l) => {
      l.typed = true;
      l.wrongChar = "";
    });
    tok.done = true;
    tok.missed = true;
    lineMistakes++;
    if (tok.clean) sessionMissedWords.add(tok.clean);

    if (mode === "arrange") {
      // Mark matching pill as used
      const pill = document.querySelector(`.arrange-pill[data-ti="${ti}"]`);
      if (pill) pill.classList.add("used");
      while (arrangePos < arrangeExpectedOrder.length && tokens[arrangeExpectedOrder[arrangePos]].done) {
        arrangePos++;
      }
      if (arrangePos >= arrangeExpectedOrder.length) {
        completeCurrentLine();
        return;
      }
    } else {
      const next = findNextCursor(0, 0);
      if (!next) {
        completeCurrentLine();
        return;
      }
      activeTokenIdx = next.ti;
      activeCharIdx = next.ci;
    }
    renderTypingArea();
  }

  /* ---------------- Mode 1: Tap to Arrange ---------------- */
  function setupArrangePills() {
    arrangeExpectedOrder = tokens.map((t, i) => (t.isBlank ? i : -1)).filter((i) => i >= 0);
    arrangePos = 0;
    const shuffled = [...arrangeExpectedOrder].sort(() => Math.random() - 0.5);
    const box = document.getElementById("arrange-pills");
    box.innerHTML = shuffled
      .map(
        (ti) =>
          `<button class="arrange-pill" data-ti="${ti}">${window.escapeHtml(tokens[ti].raw)}</button>`
      )
      .join("");

    box.querySelectorAll(".arrange-pill").forEach((pill) => {
      pill.addEventListener("click", () => {
        const clickedTi = Number(pill.dataset.ti);
        const expectedTi = arrangeExpectedOrder[arrangePos];
        // Allow duplicate identical words in any order
        if (tokens[clickedTi].clean === tokens[expectedTi].clean) {
          window.SoundFX.tick();
          const targetTok = tokens[expectedTi];
          targetTok.letters.forEach((l) => (l.typed = true));
          targetTok.done = true;
          pill.classList.add("used");
          arrangePos++;
          renderTypingArea();
          if (arrangePos >= arrangeExpectedOrder.length) {
            completeCurrentLine();
          }
        } else {
          window.SoundFX.wrong();
          lineMistakes++;
          pill.classList.add("wrong-shake");
          setTimeout(() => pill.classList.remove("wrong-shake"), 320);
        }
      });
    });
  }

  /* ---------------- Mode 2 & 3: Character-by-Character Typing ---------------- */
  function handleTypingKey(key) {
    if (listenThrough || mode === "dictation" || mode === "shadowing" || mode === "arrange") return;
    if (activeTokenIdx < 0) return;

    if (!hasStartedVideo) {
      hasStartedVideo = true;
      document.getElementById("strip-ready-prompt")?.classList.add("hidden");
    }

    if (key === "Backspace") {
      const tok = tokens[activeTokenIdx];
      const slot = tok?.letters[activeCharIdx];
      if (slot && slot.wrongChar) {
        slot.wrongChar = "";
        renderTypingArea();
      }
      return;
    }

    if (key === " ") {
      if (skipSpace) return; // Automatically skipped
      return;
    }
    if (!/^[a-zA-Z0-9]$/.test(key)) return;

    const tok = tokens[activeTokenIdx];
    const slot = tok.letters[activeCharIdx];
    if (!slot || slot.expected === null) return;

    if (key.toLowerCase() === slot.expected) {
      window.SoundFX.tick();
      if (!lineStartTime) lineStartTime = performance.now();
      lineTypedChars++;
      const elapsedMin = Math.max(0.02, (performance.now() - lineStartTime) / 60000);
      const wpm = Math.min(180, Math.round((lineTypedChars / 5) / elapsedMin));
      const wpmEl = document.getElementById("strip-wpm");
      wpmEl.textContent = `${wpm} WPM`;
      wpmEl.classList.remove("hidden");

      slot.typed = true;
      slot.wrongChar = "";
      const next = findNextCursor(activeTokenIdx, activeCharIdx + 1);
      if (!next) {
        tok.done = true;
        renderTypingArea();
        completeCurrentLine();
      } else {
        activeTokenIdx = next.ti;
        activeCharIdx = next.ci;
        renderTypingArea();
      }
    } else {
      // Exact Typtation behavior: show wrong letter in red, block progression, no backspace needed!
      window.SoundFX.wrong();
      lineMistakes++;
      tok.missed = true;
      if (tok.clean) sessionMissedWords.add(tok.clean);
      slot.wrongChar = key;
      maybeShowStuckHelper();
      renderTypingArea();
    }
  }

  /* ---------------- Mode 4: Dictation (Red-Pen Diff) ---------------- */
  function setupDictationRow(sub) {
    document.getElementById("dictation-ts").textContent = window.formatTime(sub.start_ms / 1000);
    const input = document.getElementById("dictation-input");
    const resultEl = document.getElementById("dictation-result");
    const feedbackEl = document.getElementById("dictation-feedback-msg");
    const checkBtn = document.getElementById("btn-dictation-check");

    input.value = notebookMap[sub.idx]?.user_text || "";
    input.classList.remove("hidden");
    resultEl.classList.add("hidden");
    feedbackEl.classList.add("hidden");
    checkBtn.textContent = "Corrigir [Enter]";
    setTimeout(() => input.focus(), 50);
  }

  async function submitDictationCheck() {
    const sub = subtitles[currentIdx];
    if (!sub) return;
    const input = document.getElementById("dictation-input");
    const resultEl = document.getElementById("dictation-result");
    const feedbackEl = document.getElementById("dictation-feedback-msg");
    const checkBtn = document.getElementById("btn-dictation-check");

    if (dictationChecked) {
      goNextLine();
      return;
    }

    const userText = input.value.trim();
    if (!userText) {
      playCurrentLine();
      return;
    }

    const diff = window.StudyTools.computeRedPenDiff(sub.text, userText);
    dictationChecked = true;
    input.classList.add("hidden");
    resultEl.innerHTML = window.StudyTools.renderRedPenHtml(diff.ops, []);
    resultEl.classList.remove("hidden");
    feedbackEl.classList.remove("hidden");

    if (diff.hasErrors) {
      window.SoundFX.wrong();
      feedbackEl.style.color = "#DC2626";
      feedbackEl.textContent = "Veja as marcações em vermelho, ouça mais uma vez e pressione Enter para avançar.";
      diff.missedWords.forEach((w) => sessionMissedWords.add(w));
    } else {
      window.SoundFX.success();
      feedbackEl.style.color = "#1F5E41";
      feedbackEl.textContent = "Perfeito! Nenhum erro nesta linha. Pressione Enter para a próxima.";
    }
    checkBtn.textContent = "Próxima linha [Enter]";

    // Save to Dictation Notebook + Progress
    notebookMap[sub.idx] = {
      subtitle_idx: sub.idx,
      user_text: userText,
      has_errors: diff.hasErrors ? 1 : 0,
      highlights_json: notebookMap[sub.idx]?.highlights_json || "[]",
      note: notebookMap[sub.idx]?.note || "",
      replays: notebookMap[sub.idx]?.replays || 1,
    };

    try {
      await window.apiFetch("/api/notebook/entry", {
        method: "POST",
        body: JSON.stringify({
          video_id: video.id,
          subtitle_idx: sub.idx,
          user_text: userText,
          has_errors: diff.hasErrors,
        }),
      });
      await recordProgress(sub.idx, diff.hasErrors ? diff.missedWords.length : 0, sub.text.split(/\s+/).length);
      renderInlineNotebook();
    } catch (_) {}
  }

  /* ---------------- Mode 5: Shadowing PRO (Full Local Pro Features!) ---------------- */
  function wordSimilarity(a, b) {
    if (!a && !b) return 1;
    if (!a || !b) return 0;
    const m = a.length;
    const n = b.length;
    const dp = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
    for (let i = 0; i <= m; i++) dp[i][0] = i;
    for (let j = 0; j <= n; j++) dp[0][j] = j;
    for (let i = 1; i <= m; i++) {
      for (let j = 1; j <= n; j++) {
        const cost = a[i - 1] === b[j - 1] ? 0 : 1;
        dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
      }
    }
    return 1 - dp[m][n] / Math.max(m, n);
  }

  function pronunciationTipForWord(word, status) {
    const w = word.toLowerCase().replace(/[^a-z]/g, "");
    if (w.includes("th")) return `Atenção ao som "th" em "${word}": coloque a ponta da língua suavemente entre os dentes.`;
    if (w.endsWith("ed")) return `Em "${word}", o final "-ed" costuma soar como /t/ ou /d/ curto, sem criar uma sílaba extra.`;
    if (w.endsWith("ing")) return `Em "${word}", suavize o "g" final (som nasal /ɪŋ/).`;
    if (w.startsWith("r") || w.includes("rr")) return `Em "${word}", curve a língua levemente para trás sem encostar no céu da boca (R americano).`;
    if (status === "bad") return `Você pulou ou trocou o som de "${word}". Clique abaixo para ouvir devagar e repetir!`;
    if (status === "mid") return `Quase perfeito em "${word}"! Foque nas sílabas destacadas e no ritmo natural.`;
    return `Ótima pronúncia em "${word}"!`;
  }

  function setupShadowingLine() {
    document.getElementById("shadow-score-wrap").classList.add("hidden");
    document.getElementById("shadow-bars").classList.add("hidden");
    document.getElementById("shadow-word-tip").classList.add("hidden");
    document.getElementById("btn-shadow-play-mine").classList.add("hidden");
    document.getElementById("shadowing-heard").textContent =
      "Clique em 'Ouvir modelo e falar' — ouça a frase, fale no microfone e compare sua voz!";
  }

  async function startMicRecording() {
    try {
      if (!navigator.mediaDevices?.getUserMedia) return;
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      recordedChunks = [];
      mediaRecorder = new MediaRecorder(stream);
      mediaRecorder.ondataavailable = (e) => {
        if (e.data.size > 0) recordedChunks.push(e.data);
      };
      mediaRecorder.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        if (recordedChunks.length) {
          if (lastRecordingUrl) URL.revokeObjectURL(lastRecordingUrl);
          lastRecordingUrl = URL.createObjectURL(new Blob(recordedChunks, { type: "audio/webm" }));
          document.getElementById("btn-shadow-play-mine").classList.remove("hidden");
        }
      };
      mediaRecorder.start();
    } catch (_) {}
  }

  function stopMicRecording() {
    if (mediaRecorder && mediaRecorder.state !== "inactive") {
      try { mediaRecorder.stop(); } catch (_) {}
    }
  }

  function startShadowingFlow() {
    const sub = subtitles[currentIdx];
    if (!sub) return;
    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRec) {
      window.showToast("Seu navegador não suporta reconhecimento de voz (use Chrome ou Edge).");
      return;
    }

    const micBtn = document.getElementById("btn-shadow-record");
    const heardEl = document.getElementById("shadowing-heard");
    document.getElementById("shadow-word-tip").classList.add("hidden");
    heardEl.textContent = "🔊 Ouvindo modelo...";

    const beginListening = async () => {
      pause();
      if (activeRec) {
        try { activeRec.abort(); } catch (_) {}
      }
      await startMicRecording();
      const rec = new SpeechRec();
      activeRec = rec;
      rec.lang = "en-US";
      rec.interimResults = false;
      rec.maxAlternatives = 1;
      shadowStartMs = performance.now();

      micBtn.classList.add("listening");
      heardEl.textContent = "🎙 Sua vez! Fale em inglês agora...";

      rec.onresult = (event) => {
        const spoken = event.results[0][0].transcript || "";
        const elapsedSec = Math.max(0.5, (performance.now() - shadowStartMs) / 1000);
        gradeShadowing(sub.text, spoken, elapsedSec);
      };
      rec.onerror = (ev) => {
        heardEl.textContent = `Não consegui ouvir (${ev.error}). Tente novamente.`;
      };
      rec.onend = () => {
        micBtn.classList.remove("listening");
        stopMicRecording();
      };
      rec.start();
    };

    if (video.source_type === "tts") {
      speakTTSLine(sub.text, beginListening);
    } else {
      seekToCurrentLine(true);
      const durMs = Math.min(8000, Math.max(1500, (sub.end_ms - sub.start_ms) / playbackRate));
      setTimeout(beginListening, durMs + 250);
    }
  }

  function gradeShadowing(expected, spoken, elapsedSec = 2) {
    const expWords = expected.split(/\s+/).filter(Boolean);
    const spkWords = spoken.toLowerCase().replace(/[^a-z0-9\s]/g, "").split(/\s+/).filter(Boolean);

    let pronSum = 0;
    let matchedCount = 0;
    const wordResults = expWords.map((raw) => {
      const clean = normalizeWord(raw);
      let bestSim = 0;
      for (const sw of spkWords) {
        const sim = wordSimilarity(clean, sw);
        if (sim > bestSim) bestSim = sim;
      }
      pronSum += bestSim;
      let status = "bad";
      if (bestSim >= 0.85) {
        status = "good";
        matchedCount++;
      } else if (bestSim >= 0.55) {
        status = "mid";
        matchedCount += 0.6;
      } else if (clean) {
        sessionMissedWords.add(clean);
      }
      return { raw, clean, status, sim: bestSim };
    });

    const pronScore = expWords.length ? Math.round((pronSum / expWords.length) * 100) : 0;
    const targetSec = Math.max(1, expWords.length / 2.6);
    const paceFactor = Math.min(1, targetSec / Math.max(0.8, elapsedSec));
    const completeness = expWords.length ? matchedCount / expWords.length : 0;
    const fluScore = Math.min(100, Math.round((completeness * 0.72 + paceFactor * 0.28) * 100));
    const overall = Math.round(pronScore * 0.65 + fluScore * 0.35);
    const passed = overall >= 75;

    // Render colored clickable words (green = good, amber underline = mid, red wavy = bad)
    const typingEl = document.getElementById("typing-area");
    typingEl.innerHTML = wordResults
      .map(
        (wr, idx) =>
          `<span class="shadow-word ${wr.status}" data-swidx="${idx}" title="Clique para ver dica de pronúncia">${window.escapeHtml(wr.raw)}</span>`
      )
      .join("");

    typingEl.querySelectorAll(".shadow-word").forEach((el) => {
      el.addEventListener("click", () => {
        const wr = wordResults[Number(el.dataset.swidx)];
        const tipBox = document.getElementById("shadow-word-tip");
        tipBox.innerHTML = `
          <div><strong>${window.escapeHtml(wr.raw)}</strong> (${Math.round(wr.sim * 100)}%) — ${window.escapeHtml(pronunciationTipForWord(wr.raw, wr.status))}</div>
          <button type="button" class="btn-outline-sm" id="btn-tip-speak-word">🔊 Ouvir "${window.escapeHtml(wr.raw)}" devagar</button>
        `;
        tipBox.classList.remove("hidden");
        document.getElementById("btn-tip-speak-word").onclick = () => {
          if (!window.speechSynthesis) return;
          window.speechSynthesis.cancel();
          const u = new SpeechSynthesisUtterance(wr.raw);
          u.lang = "en-US";
          u.rate = 0.7;
          window.speechSynthesis.speak(u);
        };
      });
    });

    // Update score ring & dual bars (Image 6 style!)
    document.getElementById("shadow-score-wrap").classList.remove("hidden");
    document.getElementById("shadow-bars").classList.remove("hidden");
    const ring = document.getElementById("shadow-score-ring");
    ring.textContent = overall;
    ring.style.borderColor = passed ? "#4ADE80" : overall >= 50 ? "#FBBF24" : "#F87171";
    ring.style.color = ring.style.borderColor;
    const passLabel = document.getElementById("shadow-pass-status");
    passLabel.textContent = passed ? "Passed!" : "Tente de novo";
    passLabel.style.color = passed ? "#4ADE80" : "#FBBF24";

    document.getElementById("shadow-pron-val").textContent = pronScore;
    document.getElementById("shadow-pron-fill").style.width = `${pronScore}%`;
    document.getElementById("shadow-flu-val").textContent = fluScore;
    document.getElementById("shadow-flu-fill").style.width = `${fluScore}%`;

    document.getElementById("shadowing-heard").textContent = `O que foi ouvido: "${spoken}" (clique em qualquer palavra para dica de som)`;

    if (passed) {
      window.SoundFX.success();
      recordProgress(subtitles[currentIdx].idx, expWords.length - Math.round(matchedCount), Math.round(matchedCount));
    } else if (document.getElementById("chk-shadow-repeat")?.checked) {
      window.SoundFX.wrong();
      setTimeout(() => {
        if (window.AppState.route === "study" && mode === "shadowing") {
          startShadowingFlow();
        }
      }, 2400);
    }
  }

  /* ---------------- Voice Input ("Say it") ---------------- */
  function triggerSayIt(targetInput = null) {
    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRec) {
      window.showToast("Reconhecimento de voz disponível no Chrome/Edge.");
      return;
    }
    pause();
    const btn = targetInput ? document.getElementById("btn-dictation-mic") : document.getElementById("btn-say-it");
    const rec = new SpeechRec();
    rec.lang = "en-US";
    rec.interimResults = false;
    btn.classList.add("listening");

    rec.onresult = (ev) => {
      const spoken = ev.results[0][0].transcript || "";
      if (targetInput) {
        targetInput.value = spoken;
        targetInput.focus();
      } else {
        // Fill matching words in typing modes
        const spokenWords = new Set(spoken.toLowerCase().replace(/[^a-z0-9\s]/g, "").split(/\s+/));
        tokens.forEach((tok) => {
          if (tok.isBlank && !tok.done && spokenWords.has(tok.clean)) {
            tok.letters.forEach((l) => (l.typed = true));
            tok.done = true;
          }
        });
        const next = findNextCursor(0, 0);
        if (!next) {
          renderTypingArea();
          completeCurrentLine();
        } else {
          activeTokenIdx = next.ti;
          activeCharIdx = next.ci;
          renderTypingArea();
        }
      }
    };
    rec.onend = () => btn.classList.remove("listening");
    rec.start();
  }

  /* ---------------- Completion & Navigation ---------------- */
  async function recordProgress(subIdx, mistakes, wordsCaught) {
    progressMap[subIdx] = { subtitle_idx: subIdx, completed: 1, mistakes, mode };
    updateProgressUI();
    try {
      const res = await window.apiFetch("/api/progress", {
        method: "POST",
        body: JSON.stringify({
          video_id: video.id,
          subtitle_idx: subIdx,
          mistakes,
          words_caught: wordsCaught,
          mode,
        }),
      });
      window.AppState.todayStats = res.stats;
      window.updateStatsDisplay();
    } catch (_) {}
  }

  async function completeCurrentLine() {
    const sub = subtitles[currentIdx];
    if (!sub) return;
    clearRepeatTimer();
    window.SoundFX.success();
    document.getElementById("typing-area").classList.add("sentence-complete");
    if (lineMistakes === 0) {
      document.getElementById("strip-perfect-badge").classList.remove("hidden");
    }
    const wordsCaught = tokens.filter((t) => t.isBlank).length;
    await recordProgress(sub.idx, lineMistakes, wordsCaught);

    // Record line into Dictation Notebook with exact missed/revealed words marked in red-caret style (matches Typtation!)
    const missedAny = tokens.some((t) => t.missed);
    const cleanWords = tokens.filter((t) => !t.missed).map((t) => t.raw);
    const recordedText = missedAny ? (cleanWords.join(" ") || " ") : sub.text;
    const hasErr = missedAny || lineMistakes > 0;
    lastCompletedSubIdx = sub.idx;

    notebookMap[sub.idx] = {
      subtitle_idx: sub.idx,
      user_text: recordedText,
      has_errors: hasErr ? 1 : 0,
      highlights_json: notebookMap[sub.idx]?.highlights_json || "[]",
      note: notebookMap[sub.idx]?.note || "",
      replays: Math.max(1, notebookMap[sub.idx]?.replays || 1),
    };
    window.apiFetch("/api/notebook/entry", {
      method: "POST",
      body: JSON.stringify({
        video_id: video.id,
        subtitle_idx: sub.idx,
        user_text: recordedText,
        has_errors: hasErr,
      }),
    }).catch(() => {});
    renderInlineNotebook();

    setTimeout(() => {
      goNextLine();
    }, 680);
  }

  function goNextLine() {
    if (!subtitles.length) return;
    if (redoFilterIndices && redoFilterIndices.length > 0) {
      const pos = redoFilterIndices.indexOf(currentIdx);
      if (pos >= 0 && pos < redoFilterIndices.length - 1) {
        currentIdx = redoFilterIndices[pos + 1];
        loadCurrentLine(true);
      } else {
        pause();
        openSummaryModal();
      }
      return;
    }

    if (currentIdx < subtitles.length - 1) {
      currentIdx++;
      loadCurrentLine(true);
    } else {
      pause();
      openSummaryModal();
    }
  }

  function goPrevLine() {
    if (!subtitles.length) return;
    if (currentIdx > 0) {
      currentIdx--;
      loadCurrentLine(true);
    }
  }

  function jumpToLine(idx) {
    if (idx < 0 || idx >= subtitles.length) return;
    currentIdx = idx;
    loadCurrentLine(true);
  }

  function updateProgressUI() {
    const total = subtitles.length;
    const done = Object.keys(progressMap).length;
    const pct = total ? Math.round((done / total) * 100) : 0;
    document.getElementById("study-progress-fill").style.width = `${pct}%`;
    document.getElementById("study-progress-counter").textContent = `${done} / ${total}`;
  }

  function renderInlineNotebook() {
    if (!video || !window.StudyTools) return;
    window.StudyTools.renderInlineStudyNotebook(video, subtitles, notebookMap, currentIdx, lastCompletedSubIdx);
  }

  /* ---------------- Answer & Translation Aids ---------------- */
  function setAnswerHeld(held) {
    answerHeld = held;
    document.getElementById("btn-hold-answer").classList.toggle("active", held);
    if (held && (mode === "common" || mode === "every")) {
      tokens.forEach((t) => {
        if (t.isBlank && !t.done) {
          t.missed = true;
          if (t.clean) sessionMissedWords.add(t.clean);
        }
      });
    }
    if (mode === "arrange") {
      const expectedTi = arrangeExpectedOrder[arrangePos];
      document.querySelectorAll(".arrange-pill").forEach((p) => {
        p.classList.toggle("hint-highlight", held && Number(p.dataset.ti) === expectedTi);
      });
    } else if (mode === "dictation") {
      const sub = subtitles[currentIdx];
      const msg = document.getElementById("dictation-translation");
      if (held && sub) {
        msg.textContent = "Resposta: " + sub.text;
        msg.classList.remove("hidden");
      } else if (!translationHeld) {
        msg.classList.add("hidden");
      }
    } else {
      renderTypingArea();
    }
  }

  async function setTranslationHeld(held) {
    translationHeld = held;
    document.getElementById("btn-hold-translate").classList.toggle("active", held);
    const box = mode === "dictation"
      ? document.getElementById("dictation-translation")
      : document.getElementById("strip-translation");

    if (!held) {
      box.classList.add("hidden");
      return;
    }

    const sub = subtitles[currentIdx];
    if (!sub) return;
    box.classList.remove("hidden");

    if (sub.translation_pt) {
      box.textContent = sub.translation_pt;
      return;
    }

    box.textContent = "Traduzindo...";
    try {
      const res = await window.apiFetch("/api/translate", {
        method: "POST",
        body: JSON.stringify({ text: sub.text, target_lang: "pt", subtitle_id: sub.id }),
      });
      sub.translation_pt = res.translation || "(Sem tradução)";
      if (translationHeld) box.textContent = sub.translation_pt;
    } catch (_) {
      box.textContent = "Não foi possível traduzir agora.";
    }
  }

  /* ---------------- Mode & Speed Controls ---------------- */
  function syncModeUI() {
    document.querySelectorAll("#mode-pills .mode-pill").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.mode === mode);
    });
    document.getElementById("btn-skip-space").classList.toggle("active", skipSpace);
    document.getElementById("hint-skip-space").classList.toggle("hidden", !skipSpace);
    document.getElementById("btn-listen-through").classList.toggle("active", listenThrough);
  }

  function setSpeed(rate) {
    playbackRate = rate;
    document.getElementById("btn-speed").textContent = `${rate}x`;
    document.querySelectorAll("#speed-popover button").forEach((b) => {
      b.classList.toggle("active", Number(b.dataset.speed) === rate);
    });
    if (video?.source_type === "youtube" && ytPlayer && typeof ytPlayer.setPlaybackRate === "function") {
      ytPlayer.setPlaybackRate(rate);
    } else if (video?.source_type === "local") {
      document.getElementById("local-video-el").playbackRate = rate;
    }
  }

  /* ---------------- Summary Modal (Color Square Grid + Retry Missed) ---------------- */
  function openSummaryModal() {
    const modal = document.getElementById("modal-summary");
    const total = subtitles.length;
    const perfectCount = Object.values(progressMap).filter((p) => p.mistakes === 0).length;
    document.getElementById("summary-stats-line").textContent =
      `Você concluiu ${Object.keys(progressMap).length} de ${total} frases (${perfectCount} perfeitas!) em "${video.title}"`;

    // Render green/yellow/red squares per sentence (exact video summary!)
    const sqEl = document.getElementById("summary-squares");
    sqEl.innerHTML = subtitles
      .map((s) => {
        const p = progressMap[s.idx];
        const cls = !p ? "missed" : p.mistakes === 0 ? "perfect" : p.mistakes <= 2 ? "ok" : "missed";
        return `<span class="result-sq ${cls}" title="#${s.idx + 1}: ${p ? p.mistakes + " erro(s)" : "pendente"}"></span>`;
      })
      .join("");

    const words = [...sessionMissedWords].filter((w) => w.length > 2).slice(0, 20);
    const section = document.getElementById("summary-missed-section");
    const listEl = document.getElementById("summary-words-list");

    if (!words.length) {
      section.classList.add("hidden");
    } else {
      section.classList.remove("hidden");
      listEl.innerHTML = words
        .map(
          (w) =>
            `<label class="summary-word-chip"><input type="checkbox" value="${window.escapeHtml(w)}" checked /> ${window.escapeHtml(w)}</label>`
        )
        .join("");
    }
    modal.classList.remove("hidden");
  }

  /* ---------------- Subtitle Editor Modal ---------------- */
  function openSubtitleEditor() {
    if (!video) return;
    const list = document.getElementById("sub-editor-list");
    list.innerHTML = "";
    const addRow = (s = { start_ms: 0, end_ms: 3000, text: "", translation_pt: "" }) => {
      const row = document.createElement("div");
      row.className = "sub-editor-row";
      row.innerHTML = `
        <input type="number" class="ed-start" value="${(s.start_ms / 1000).toFixed(1)}" step="0.5" title="Início (s)" />
        <input type="number" class="ed-end" value="${(s.end_ms / 1000).toFixed(1)}" step="0.5" title="Fim (s)" />
        <input type="text" class="ed-text" value="${window.escapeHtml(s.text)}" placeholder="Texto em inglês" />
        <button type="button" class="btn-transport ed-del" title="Remover">×</button>
      `;
      row.querySelector(".ed-del").addEventListener("click", () => row.remove());
      list.appendChild(row);
    };
    subtitles.forEach(addRow);
    document.getElementById("btn-sub-add-row").onclick = () => addRow();
    document.getElementById("modal-sub-editor").classList.remove("hidden");
  }

  async function saveSubtitleEditor() {
    const rows = document.querySelectorAll("#sub-editor-list .sub-editor-row");
    const updated = [];
    rows.forEach((r, idx) => {
      const text = r.querySelector(".ed-text").value.trim();
      if (!text) return;
      const start_ms = Math.round(parseFloat(r.querySelector(".ed-start").value || "0") * 1000);
      const end_ms = Math.round(parseFloat(r.querySelector(".ed-end").value || "3") * 1000);
      updated.push({ idx, start_ms, end_ms: Math.max(end_ms, start_ms + 800), text });
    });
    try {
      await window.apiFetch(`/api/videos/${encodeURIComponent(video.id)}/subtitles`, {
        method: "POST",
        body: JSON.stringify({ subtitles: updated }),
      });
      document.getElementById("modal-sub-editor").classList.add("hidden");
      window.showToast("Legendas atualizadas!");
      openVideo(video.id);
    } catch (err) {
      window.showToast("Erro: " + err.message);
    }
  }

  /* ---------------- Event Listeners ---------------- */
  function bindEvents() {
    const refocusTyping = () => {
      if (mode !== "dictation") document.getElementById("typing-area")?.focus();
    };
    document.getElementById("yt-click-shield").addEventListener("click", () => {
      togglePlay();
      refocusTyping();
    });
    document.getElementById("btn-play-pause").addEventListener("click", () => {
      togglePlay();
      refocusTyping();
    });
    document.getElementById("btn-prev-line").addEventListener("click", () => {
      goPrevLine();
      refocusTyping();
    });
    document.getElementById("btn-next-line").addEventListener("click", () => {
      goNextLine();
      refocusTyping();
    });
    document.getElementById("btn-replay-line").addEventListener("click", () => {
      seekToCurrentLine(true);
      refocusTyping();
    });
    document.getElementById("btn-back-5s").addEventListener("click", () => {
      seekToSec(getCurrentTimeSec() - 5);
      refocusTyping();
    });
    document.getElementById("btn-fwd-5s").addEventListener("click", () => {
      seekToSec(getCurrentTimeSec() + 5);
      refocusTyping();
    });

    document.getElementById("scrubber").addEventListener("input", (e) => {
      seekToSec(parseFloat(e.target.value));
    });

    document.getElementById("volume-slider").addEventListener("input", (e) => {
      const vol = Number(e.target.value);
      if (video?.source_type === "youtube" && ytPlayer && typeof ytPlayer.setVolume === "function") {
        ytPlayer.setVolume(vol);
      } else if (video?.source_type === "local") {
        document.getElementById("local-video-el").volume = vol / 100;
      }
    });

    document.getElementById("btn-mute").addEventListener("click", () => {
      const btn = document.getElementById("btn-mute");
      if (video?.source_type === "youtube" && ytPlayer && typeof ytPlayer.isMuted === "function") {
        if (ytPlayer.isMuted()) { ytPlayer.unMute(); btn.textContent = "🔊"; }
        else { ytPlayer.mute(); btn.textContent = "🔇"; }
      } else if (video?.source_type === "local") {
        const el = document.getElementById("local-video-el");
        el.muted = !el.muted;
        btn.textContent = el.muted ? "🔇" : "🔊";
      }
    });

    // Hold or toggle Answer / Translation buttons
    const ansBtn = document.getElementById("btn-hold-answer");
    ansBtn.addEventListener("mousedown", () => setAnswerHeld(true));
    ansBtn.addEventListener("mouseup", () => setAnswerHeld(false));
    ansBtn.addEventListener("mouseleave", () => setAnswerHeld(false));
    ansBtn.addEventListener("touchstart", (e) => { e.preventDefault(); setAnswerHeld(!answerHeld); });

    const trBtn = document.getElementById("btn-hold-translate");
    trBtn.addEventListener("mousedown", () => setTranslationHeld(true));
    trBtn.addEventListener("mouseup", () => setTranslationHeld(false));
    trBtn.addEventListener("mouseleave", () => setTranslationHeld(false));
    trBtn.addEventListener("touchstart", (e) => { e.preventDefault(); setTranslationHeld(!translationHeld); });

    // Speed popover
    const speedBtn = document.getElementById("btn-speed");
    const speedPop = document.getElementById("speed-popover");
    speedBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      speedPop.classList.toggle("hidden");
    });
    speedPop.addEventListener("click", (e) => {
      const b = e.target.closest("button[data-speed]");
      if (!b) return;
      setSpeed(Number(b.dataset.speed));
      speedPop.classList.add("hidden");
    });
    document.addEventListener("click", () => speedPop.classList.add("hidden"));

    // Fullscreen
    document.getElementById("btn-fullscreen").addEventListener("click", () => {
      const stage = document.getElementById("video-stage-card");
      if (!document.fullscreenElement) stage.requestFullscreen?.();
      else document.exitFullscreen?.();
    });

    // Loop toggle
    document.getElementById("btn-loop-toggle").addEventListener("click", (e) => {
      loopEnabled = !loopEnabled;
      e.currentTarget.classList.toggle("active", loopEnabled);
    });

    // Listen through toggle
    document.getElementById("btn-listen-through").addEventListener("click", () => {
      listenThrough = !listenThrough;
      syncModeUI();
      loadCurrentLine(listenThrough);
    });
    document.getElementById("btn-stop-listen-through").addEventListener("click", () => {
      listenThrough = false;
      syncModeUI();
      loadCurrentLine(true);
    });

    // Mode selector
    document.getElementById("mode-pills").addEventListener("click", (e) => {
      const pill = e.target.closest(".mode-pill");
      if (!pill) return;
      mode = pill.dataset.mode;
      if (mode === "common") setSpeed(0.75);
      else if (playbackRate === 0.75 && mode !== "common") setSpeed(1);
      syncModeUI();
      loadCurrentLine(false);
    });

    // Skip space toggle
    document.getElementById("btn-skip-space").addEventListener("click", () => {
      skipSpace = !skipSpace;
      syncModeUI();
    });

    // Close shortcut hints & Stuck helper bar
    document.getElementById("btn-close-hints").addEventListener("click", () => {
      hintsDismissed = true;
      document.getElementById("shortcut-hint-bar").classList.add("hidden");
    });
    document.getElementById("btn-stuck-show-answer")?.addEventListener("click", (e) => {
      stuckAnswerShown = !stuckAnswerShown;
      e.currentTarget.classList.toggle("active", stuckAnswerShown);
      setAnswerHeld(stuckAnswerShown);
      refocusTyping();
    });
    document.getElementById("btn-close-stuck")?.addEventListener("click", () => {
      stuckDismissed = true;
      document.getElementById("stuck-helper-bar")?.classList.add("hidden");
      if (!hintsDismissed) {
        document.getElementById("shortcut-hint-bar")?.classList.remove("hidden");
      }
      refocusTyping();
    });

    // Voice & Dictation buttons
    document.getElementById("btn-say-it").addEventListener("click", () => triggerSayIt(null));
    document.getElementById("btn-dictation-mic").addEventListener("click", () =>
      triggerSayIt(document.getElementById("dictation-input"))
    );
    document.getElementById("btn-dictation-check").addEventListener("click", submitDictationCheck);
    document.getElementById("btn-shadow-record").addEventListener("click", startShadowingFlow);
    document.getElementById("btn-shadow-play-mine").addEventListener("click", () => {
      if (lastRecordingUrl) {
        new Audio(lastRecordingUrl).play().catch(() => {});
      }
    });
    document.getElementById("chk-shadow-hide").addEventListener("change", () => {
      if (mode === "shadowing") renderTypingArea();
    });

    // Open full notebook
    document.getElementById("btn-open-full-notebook").addEventListener("click", () => {
      if (video) window.navigateTo("notebook", video.id);
    });

    // Subtitle editor
    document.getElementById("btn-edit-subtitles").addEventListener("click", openSubtitleEditor);
    document.getElementById("btn-close-sub-editor").addEventListener("click", () => {
      document.getElementById("modal-sub-editor").classList.add("hidden");
    });
    document.getElementById("btn-sub-save").addEventListener("click", saveSubtitleEditor);

    // Summary modal
    document.getElementById("btn-close-summary").addEventListener("click", () => {
      document.getElementById("modal-summary").classList.add("hidden");
    });
    document.getElementById("btn-summary-done").addEventListener("click", () => {
      document.getElementById("modal-summary").classList.add("hidden");
      window.navigateTo("explore");
    });
    document.getElementById("btn-summary-retry-missed").addEventListener("click", () => {
      const missed = subtitles.filter((s) => !progressMap[s.idx] || progressMap[s.idx].mistakes > 0).map((s) => s.idx);
      document.getElementById("modal-summary").classList.add("hidden");
      if (!missed.length) {
        window.showToast("Você acertou todas sem erros!");
        return;
      }
      redoFilterIndices = missed;
      currentIdx = missed[0];
      loadCurrentLine(true);
    });
    document.getElementById("btn-summary-share")?.addEventListener("click", () => {
      const emojis = subtitles
        .map((s) => {
          const p = progressMap[s.idx];
          if (!p) return "⬜";
          return p.mistakes === 0 ? "🟩" : p.mistakes <= 2 ? "🟨" : "🟥";
        })
        .join("");
      const text = `Mimetic · ${video.title}\n${emojis}`;
      navigator.clipboard?.writeText(text).then(() => window.showToast("Resultado copiado!")).catch(() => {});
    });
    document.getElementById("btn-summary-restart").addEventListener("click", () => {
      document.getElementById("modal-summary").classList.add("hidden");
      redoFilterIndices = null;
      currentIdx = 0;
      loadCurrentLine(true);
    });
    document.getElementById("btn-summary-save-words").addEventListener("click", async () => {
      const checked = [...document.querySelectorAll("#summary-words-list input:checked")].map((i) => i.value);
      for (const w of checked) {
        await window.apiFetch("/api/wordbook", {
          method: "POST",
          body: JSON.stringify({ word: w, video_id: video?.id }),
        }).catch(() => {});
      }
      window.showToast(`${checked.length} palavras salvas no Vocabulário!`);
      document.getElementById("modal-summary").classList.add("hidden");
    });

    // Global Desktop Keyboard Shortcuts (Exact Typtation mapping!)
    window.addEventListener("keydown", (e) => {
      if (window.AppState.route !== "study") return;
      if (!document.getElementById("modal-upload").classList.contains("hidden")) return;
      if (!document.getElementById("modal-sub-editor").classList.contains("hidden")) return;

      const inTextInput =
        document.activeElement &&
        (document.activeElement.tagName === "INPUT" || document.activeElement.tagName === "TEXTAREA");

      if (e.key === "Escape") {
        e.preventDefault();
        togglePlay();
        return;
      }

      if (e.key === "Tab") {
        e.preventDefault();
        if (!answerHeld) setAnswerHeld(true);
        return;
      }

      if (e.key === "Enter") {
        if (mode === "dictation") {
          e.preventDefault();
          submitDictationCheck();
          return;
        }
        if (!inTextInput) {
          e.preventDefault();
          if (!translationHeld) setTranslationHeld(true);
          return;
        }
      }

      if (inTextInput) return;

      if (e.key === "ArrowLeft") {
        e.preventDefault();
        goPrevLine();
        return;
      }
      if (e.key === "ArrowRight") {
        e.preventDefault();
        goNextLine();
        return;
      }

      if (!e.ctrlKey && !e.metaKey && !e.altKey) {
        if (e.key === "Backspace") {
          e.preventDefault();
          handleTypingKey("Backspace");
        } else if (e.key.length === 1) {
          if (e.key === " ") e.preventDefault();
          handleTypingKey(e.key);
        }
      }
    });

    window.addEventListener("keyup", (e) => {
      if (window.AppState.route !== "study") return;
      if (e.key === "Tab") {
        setAnswerHeld(false);
      } else if (e.key === "Enter" && mode !== "dictation") {
        setTranslationHeld(false);
      }
    });
  }

  document.addEventListener("DOMContentLoaded", bindEvents);

  return {
    openVideo,
    pause,
    jumpToLine,
    getCurrentVideo: () => video,
  };
})();

window.StudyPlayer = StudyPlayer;
