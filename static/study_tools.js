/* =========================================================
   TypeApp — Dictation Notebook & Spaced Repetition Wordbook
   ========================================================= */

const StudyTools = (() => {
  /* ---------------- Red-Pen Word Diff (LCS) ---------------- */
  function norm(w) {
    return (w || "").toLowerCase().replace(/[^a-z0-9]/g, "");
  }

  function computeRedPenDiff(expectedText, userText) {
    const exp = expectedText.split(/\s+/).filter(Boolean);
    const usr = userText.split(/\s+/).filter(Boolean);
    const m = exp.length;
    const n = usr.length;

    const dp = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
    for (let i = m - 1; i >= 0; i--) {
      for (let j = n - 1; j >= 0; j--) {
        if (norm(exp[i]) === norm(usr[j])) dp[i][j] = 1 + dp[i + 1][j + 1];
        else dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }

    const ops = [];
    const missedWords = [];
    let hasErrors = false;
    let i = 0;
    let j = 0;
    let idx = 0;

    while (i < m && j < n) {
      if (norm(exp[i]) === norm(usr[j])) {
        ops.push({ type: "ok", text: exp[i], idx: idx++ });
        i++;
        j++;
      } else if (dp[i + 1][j] >= dp[i][j + 1]) {
        // Check if next user word is a substitution
        if (j < n && (i + 1 >= m || dp[i + 1][j + 1] >= dp[i + 1][j])) {
          ops.push({ type: "wrong", wrong: usr[j], correct: exp[i], idx: idx++ });
          missedWords.push(norm(exp[i]));
          hasErrors = true;
          i++;
          j++;
        } else {
          ops.push({ type: "missing", correct: exp[i], idx: idx++ });
          missedWords.push(norm(exp[i]));
          hasErrors = true;
          i++;
        }
      } else {
        ops.push({ type: "extra", wrong: usr[j], idx: idx++ });
        hasErrors = true;
        j++;
      }
    }
    while (i < m) {
      ops.push({ type: "missing", correct: exp[i], idx: idx++ });
      missedWords.push(norm(exp[i]));
      hasErrors = true;
      i++;
    }
    while (j < n) {
      ops.push({ type: "extra", wrong: usr[j], idx: idx++ });
      hasErrors = true;
      j++;
    }

    // Group consecutive missing words into one wide dotted red-caret span (like the Friends notebook screenshot!)
    const grouped = [];
    for (const op of ops) {
      const prev = grouped[grouped.length - 1];
      if (op.type === "missing" && prev && prev.type === "missing") {
        prev.correct = `${prev.correct} ${op.correct}`;
      } else {
        grouped.push({ ...op });
      }
    }
    grouped.forEach((op, k) => { op.idx = k; });

    return { ops: grouped, hasErrors, missedWords };
  }

  function renderRedPenHtml(ops, highlights = [], interactive = false) {
    const hlSet = new Set(highlights || []);
    return ops
      .map((op) => {
        const hlCls = hlSet.has(op.idx) ? " highlighted" : "";
        const dataAttr = interactive ? ` data-widx="${op.idx}"` : "";
        if (op.type === "ok") {
          return `<span class="diff-word${hlCls}"${dataAttr}>${window.escapeHtml(op.text)}</span>`;
        }
        if (op.type === "wrong") {
          return `<span class="red-correction-wrap${hlCls}"${dataAttr}><span class="red-above">${window.escapeHtml(op.correct)}</span><del class="red-wrong">${window.escapeHtml(op.wrong)}</del></span>`;
        }
        if (op.type === "missing") {
          const widthCh = Math.max(4, Math.min(26, op.correct.length * 0.9));
          return `<span class="red-correction-wrap${hlCls}"${dataAttr}><span class="red-above">${window.escapeHtml(op.correct)}</span><span class="red-caret" style="min-width:${widthCh}ch">∧</span></span>`;
        }
        return `<span class="diff-word red-wrong${hlCls}"${dataAttr}>${window.escapeHtml(op.wrong)}</span>`;
      })
      .join("");
  }

  /* ---------------- Inline Study Notebook Card (Progressive line-by-line like Typtation) ---------------- */
  function renderInlineStudyNotebook(video, subtitles, notebookMap, currentIdx, lastCompletedSubIdx = -1) {
    document.getElementById("nb-card-title").textContent = video.title;
    document.getElementById("nb-card-date").textContent = new Date().toLocaleDateString("pt-BR");
    const writtenSubs = subtitles.filter((sub) => {
      const entry = notebookMap[sub.idx];
      return entry && (entry.user_text !== "" || entry.has_errors);
    });
    document.getElementById("nb-card-progress").textContent = `${writtenSubs.length} / ${subtitles.length}`;

    const container = document.getElementById("study-notebook-lines");
    const isEn = window.AppState?.lang === "en";

    if (!writtenSubs.length) {
      const placeholder = isEn
        ? "The phrases you type will appear here, one line at a time."
        : "As frases que você digitar aparecerão aqui, uma linha por vez.";
      container.innerHTML = `
        <div class="nb-line-row nb-blank-row">
          <span class="nb-line-ts"></span>
          <div class="nb-line-content"><span class="nb-line-empty">${placeholder}</span></div>
        </div>
        <div class="nb-line-row nb-blank-row"><span class="nb-line-ts"></span><div class="nb-line-content">&nbsp;</div></div>
        <div class="nb-line-row nb-blank-row"><span class="nb-line-ts"></span><div class="nb-line-content">&nbsp;</div></div>
      `;
      return;
    }

    const rowsHtml = writtenSubs
      .map((sub) => {
        const entry = notebookMap[sub.idx];
        const isJustAdded = sub.idx === lastCompletedSubIdx;
        const isActive = sub.idx === currentIdx;
        const diff = computeRedPenDiff(sub.text, entry.user_text || "");
        const hl = JSON.parse(entry.highlights_json || "[]");
        const contentHtml = renderRedPenHtml(diff.ops, hl, false);
        const noteHtml = entry?.note ? `<div><span class="nb-note-text">✎ ${window.escapeHtml(entry.note)}</span></div>` : "";
        const replays = entry?.replays || 1;
        const rowCls = isJustAdded ? "just-added" : isActive ? "active-line" : "";
        return `
          <div class="nb-line-row ${rowCls}" data-jump="${sub.idx}">
            <span class="nb-line-ts">${window.formatTime(sub.start_ms / 1000)}</span>
            <div class="nb-line-content">${contentHtml}${noteHtml}</div>
            <span class="nb-line-replays" title="Vezes que você ouviu esta frase">↻ ${replays}</span>
          </div>
        `;
      })
      .join("");

    // Keep at least 3 ruled stationery rows visible like real paper
    const blankNeeded = Math.max(1, 4 - writtenSubs.length);
    const blanksHtml = Array.from({ length: blankNeeded })
      .map(() => `<div class="nb-line-row nb-blank-row"><span class="nb-line-ts"></span><div class="nb-line-content">&nbsp;</div></div>`)
      .join("");

    container.innerHTML = rowsHtml + blanksHtml;

    container.querySelectorAll(".nb-line-row[data-jump]").forEach((row) => {
      row.addEventListener("click", () => {
        window.StudyPlayer.jumpToLine(Number(row.dataset.jump));
      });
    });
  }

  /* ---------------- Notebook Library & A4 Detail View ---------------- */
  let detailVideoData = null;

  async function loadNotebookLibrary() {
    document.getElementById("notebook-list-container").classList.remove("hidden");
    document.getElementById("notebook-detail-container").classList.add("hidden");
    const grid = document.getElementById("notebook-grid");
    try {
      const res = await window.apiFetch("/api/notebooks");
      const nbs = res.notebooks || [];
      if (!nbs.length) {
        grid.innerHTML = `<div class="card" style="padding:28px;grid-column:1/-1;color:var(--ink-muted)">Você ainda não escreveu em nenhum caderno. Abra um vídeo, escolha o modo <strong>Dictation</strong> e comece a escrever!</div>`;
        return;
      }
      grid.innerHTML = nbs
        .map(
          (nb) => `
          <div class="nb-cover-card ${window.escapeHtml(nb.level)}" data-nbid="${window.escapeHtml(nb.id)}">
            <span style="font-size:11px;letter-spacing:0.12em;opacity:0.8">DICTATION NOTE · ${window.escapeHtml(nb.level)}</span>
            <h3 class="nb-cover-title">${window.escapeHtml(nb.title)}</h3>
            <div class="nb-cover-meta">
              ${nb.written_lines} / ${nb.total_lines} linhas escritas · ${nb.red_lines || 0} com correção em vermelho
            </div>
          </div>
        `
        )
        .join("");

      grid.querySelectorAll(".nb-cover-card").forEach((c) => {
        c.addEventListener("click", () => openNotebookDetail(c.dataset.nbid));
      });
    } catch (err) {
      grid.innerHTML = `<div class="card" style="padding:20px">Erro: ${window.escapeHtml(err.message)}</div>`;
    }
  }

  async function openNotebookDetail(videoId) {
    document.getElementById("notebook-list-container").classList.add("hidden");
    document.getElementById("notebook-detail-container").classList.remove("hidden");

    try {
      const data = await window.apiFetch(`/api/videos/${encodeURIComponent(videoId)}`);
      detailVideoData = data;
      const { video, subtitles, notebook } = data;
      document.getElementById("nb-detail-title").textContent = video.title;
      document.getElementById("nb-detail-date").textContent = new Date().toLocaleDateString("pt-BR");

      const redIndices = [];
      let writtenCount = 0;
      const linesEl = document.getElementById("nb-detail-lines");
      linesEl.innerHTML = subtitles
        .map((sub) => {
          const entry = notebook[sub.idx];
          if (entry && entry.user_text) writtenCount++;
          if (entry && entry.has_errors) redIndices.push(sub.idx);

          let contentHtml = `<span class="nb-line-empty">—</span>`;
          if (entry && entry.user_text) {
            const diff = computeRedPenDiff(sub.text, entry.user_text);
            const hl = JSON.parse(entry.highlights_json || "[]");
            contentHtml = renderRedPenHtml(diff.ops, hl, true);
          }
          const noteHtml = entry?.note ? `<div><span class="nb-note-text">✎ ${window.escapeHtml(entry.note)}</span></div>` : "";
          const replays = entry?.replays || 0;
          return `
            <div class="nb-line-row" data-sidx="${sub.idx}">
              <span class="nb-line-ts">${window.formatTime(sub.start_ms / 1000)}</span>
              <div class="nb-line-content">${contentHtml}${noteHtml}</div>
              <div class="nb-line-right">
                <button class="nb-note-btn no-print" data-note-sidx="${sub.idx}" title="Adicionar anotação">✎</button>
                <span class="nb-line-replays" title="Repetições">↻${replays}</span>
              </div>
            </div>
          `;
        })
        .join("");

      document.getElementById("nb-detail-progress").textContent = `${writtenCount} / ${subtitles.length}`;
      document.getElementById("nb-red-count").textContent = redIndices.length;

      // Click word to toggle yellow highlight
      linesEl.querySelectorAll("[data-widx]").forEach((wEl) => {
        wEl.addEventListener("click", async (e) => {
          e.stopPropagation();
          const row = wEl.closest(".nb-line-row");
          const sidx = Number(row.dataset.sidx);
          const widx = Number(wEl.dataset.widx);
          const entry = notebook[sidx] || { user_text: "", highlights_json: "[]" };
          const hl = new Set(JSON.parse(entry.highlights_json || "[]"));
          if (hl.has(widx)) hl.delete(widx);
          else hl.add(widx);
          const arr = [...hl];
          entry.highlights_json = JSON.stringify(arr);
          notebook[sidx] = entry;
          wEl.classList.toggle("highlighted", hl.has(widx));
          await window.apiFetch("/api/notebook/entry", {
            method: "POST",
            body: JSON.stringify({ video_id: video.id, subtitle_idx: sidx, highlights: arr }),
          }).catch(() => {});
        });
      });

      // Add personal note
      linesEl.querySelectorAll("[data-note-sidx]").forEach((btn) => {
        btn.addEventListener("click", async (e) => {
          e.stopPropagation();
          const sidx = Number(btn.dataset.noteSidx);
          const currentNote = notebook[sidx]?.note || "";
          const nextNote = prompt("Anotação pessoal para esta frase:", currentNote);
          if (nextNote === null) return;
          await window.apiFetch("/api/notebook/entry", {
            method: "POST",
            body: JSON.stringify({ video_id: video.id, subtitle_idx: sidx, note: nextNote.trim() }),
          });
          openNotebookDetail(video.id);
        });
      });

      document.getElementById("btn-nb-write").onclick = () => {
        window.navigateTo("study", video.id);
        window.StudyPlayer.openVideo(video.id, { mode: "dictation" });
      };
      document.getElementById("btn-nb-redo-red").onclick = () => {
        if (!redIndices.length) {
          window.showToast("Nenhuma linha com erro para refazer!");
          return;
        }
        window.navigateTo("study", video.id);
        window.StudyPlayer.openVideo(video.id, { mode: "dictation", redoIndices: redIndices });
      };
    } catch (err) {
      window.showToast("Erro ao abrir caderno: " + err.message);
    }
  }

  /* ---------------- Wordbook (Spaced Repetition) ---------------- */
  let wordList = [];
  let reviewQueue = [];
  let reviewIdx = 0;

  async function loadWordbook() {
    try {
      const res = await window.apiFetch("/api/wordbook");
      wordList = res.words || [];
      renderWordbook();
    } catch (err) {
      window.showToast("Erro ao carregar vocabulário: " + err.message);
    }
  }

  function speakWord(w) {
    if (!window.speechSynthesis) return;
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(w);
    u.lang = "en-US";
    u.rate = 0.9;
    window.speechSynthesis.speak(u);
  }

  function renderWordbook() {
    const el = document.getElementById("wb-list");
    if (!wordList.length) {
      el.innerHTML = `<div class="card" style="padding:24px;grid-column:1/-1;color:var(--ink-muted)">Seu vocabulário está vazio. Adicione palavras acima ou salve palavras erradas ao concluir um vídeo.</div>`;
      return;
    }
    el.innerHTML = wordList
      .map((w) => {
        const dots = [0, 1, 2]
          .map((d) => `<span class="wb-dot ${w.mastery > d ? "filled" : ""}"></span>`)
          .join("");
        return `
          <div class="wb-item">
            <div class="wb-item-top">
              <span class="wb-word">${window.escapeHtml(w.word)}</span>
              <div style="display:flex;align-items:center;gap:8px">
                <span class="wb-dots" title="Domínio">${dots}</span>
                <button class="btn-transport" data-speak="${window.escapeHtml(w.word)}" title="Ouvir">🔊</button>
                <button class="btn-transport" data-del-wb="${w.id}" title="Remover">×</button>
              </div>
            </div>
            <div class="wb-trans">${window.escapeHtml(w.translation || "—")}</div>
            ${w.context_sentence ? `<div class="wb-ctx">"${window.escapeHtml(w.context_sentence)}"</div>` : ""}
          </div>
        `;
      })
      .join("");

    el.querySelectorAll("[data-speak]").forEach((b) => {
      b.addEventListener("click", () => speakWord(b.dataset.speak));
    });
    el.querySelectorAll("[data-del-wb]").forEach((b) => {
      b.addEventListener("click", async () => {
        await window.apiFetch(`/api/wordbook/${b.dataset.delWb}`, { method: "DELETE" });
        loadWordbook();
      });
    });
  }

  function startWordbookReview() {
    if (!wordList.length) {
      window.showToast("Adicione algumas palavras primeiro!");
      return;
    }
    reviewQueue = [...wordList];
    reviewIdx = 0;
    document.getElementById("wb-review-box").classList.remove("hidden");
    showCurrentReviewCard();
  }

  function showCurrentReviewCard() {
    if (reviewIdx >= reviewQueue.length) {
      document.getElementById("wb-review-box").classList.add("hidden");
      window.showToast("Revisão concluída!");
      loadWordbook();
      return;
    }
    const item = reviewQueue[reviewIdx];
    document.getElementById("wb-review-counter").textContent = `${reviewIdx + 1} / ${reviewQueue.length}`;
    document.getElementById("wb-review-word").textContent = item.word;
    document.getElementById("wb-review-context").textContent = item.context_sentence || "";
    document.getElementById("wb-review-answer").textContent = item.translation || "(Sem tradução)";
    document.getElementById("wb-review-answer").classList.add("hidden");
    const recallInput = document.getElementById("wb-recall-input");
    if (recallInput) {
      recallInput.value = "";
      recallInput.focus();
    }
    document.getElementById("btn-wb-show-ans").classList.remove("hidden");
    document.getElementById("wb-rating-btns").classList.add("hidden");
    speakWord(item.word);
  }

  /* ---------------- Bind Events ---------------- */
  document.addEventListener("DOMContentLoaded", () => {
    document.getElementById("btn-back-notebooks").addEventListener("click", loadNotebookLibrary);
    document.getElementById("btn-nb-print").addEventListener("click", () => window.print());

    document.getElementById("btn-wb-add").addEventListener("click", async () => {
      const wInput = document.getElementById("wb-new-word");
      const tInput = document.getElementById("wb-new-trans");
      const word = wInput.value.trim();
      if (!word) return;
      try {
        await window.apiFetch("/api/wordbook", {
          method: "POST",
          body: JSON.stringify({ word, translation: tInput.value.trim() }),
        });
        wInput.value = "";
        tInput.value = "";
        window.showToast("Palavra salva!");
        loadWordbook();
      } catch (err) {
        window.showToast("Erro: " + err.message);
      }
    });

    document.getElementById("btn-start-review").addEventListener("click", startWordbookReview);
    document.getElementById("btn-wb-close-review").addEventListener("click", () => {
      document.getElementById("wb-review-box").classList.add("hidden");
    });
    document.getElementById("btn-wb-speak").addEventListener("click", () => {
      const item = reviewQueue[reviewIdx];
      if (item) speakWord(item.word);
    });
    document.getElementById("btn-wb-show-ans").addEventListener("click", () => {
      document.getElementById("wb-review-answer").classList.remove("hidden");
      document.getElementById("btn-wb-show-ans").classList.add("hidden");
      document.getElementById("wb-rating-btns").classList.remove("hidden");
    });
    document.getElementById("wb-rating-btns").addEventListener("click", async (e) => {
      const btn = e.target.closest("[data-rate]");
      if (!btn) return;
      const item = reviewQueue[reviewIdx];
      await window.apiFetch(`/api/wordbook/${item.id}`, {
        method: "PATCH",
        body: JSON.stringify({ rating: btn.dataset.rate }),
      }).catch(() => {});
      reviewIdx++;
      showCurrentReviewCard();
    });
  });

  return {
    computeRedPenDiff,
    renderRedPenHtml,
    renderInlineStudyNotebook,
    loadNotebookLibrary,
    openNotebookDetail,
    loadWordbook,
  };
})();
window.StudyTools = StudyTools;
