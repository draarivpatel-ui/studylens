/**
 * StudyLens AI - Application Controller
 * Wires the NLP engine, SM-2 scheduler, and UI together.
 * Zero external dependencies. Works offline.
 */

(function () {
  'use strict';

  const SL = window.StudyLens;

  // -------------------------------------------------------------------------
  // State
  // -------------------------------------------------------------------------

  const state = {
    currentStep: 1,
    sourceText: '',
    title: '',
    keyTerms: [],
    summary: [],
    conceptGraph: null,
    definitions: [],
    causalRelations: [],
    flashcards: [],
    distractorModel: null,
    recallModel: null,
    quiz: null,
    quizLevel: 'recall',
    quizAnswers: {},
    schedule: new Map(), // card id -> SM-2 card state
    reviewLog: [],
    reviewCardId: null, // card being asked right now
    selectedCardId: null, // card shown in the forgetting curve
    selectedNodeId: null, // concept node selected in the concept map
    demoStep: 0,
    theme: 'light',
  };

  // Private windows can refuse localStorage. The app then runs without saving.
  const store = (function () {
    try {
      const s = window.localStorage;
      s.getItem('studylens-theme');
      return s;
    } catch (e) {
      const memory = new Map();
      return { getItem: (k) => (memory.has(k) ? memory.get(k) : null), setItem: (k, v) => { memory.set(k, v); }, temporary: true };
    }
  })();

  // Each step opens its own tab and runs that part of the app for real.
  const DEMO_STEPS = [
    {
      title: 'Input',
      text: 'This is a real passage. Paste your own notes here, or pick one of the four topics above. Nothing you type leaves this device.',
      run() { loadDemoText(); },
    },
    {
      title: 'Concepts',
      text: 'The passage was just analyzed. TF-IDF and TextRank rank the concepts, plurals are merged, and definitions and causes are pulled out by sentence rules.',
      run() { ensureAnalyzed(); },
    },
    {
      title: 'Concept Map',
      text: 'Two concepts are joined when they share a sentence. Bigger circles matter more, and thicker lines mean they meet more often.',
      run() { ensureAnalyzed(); },
    },
    {
      title: 'Flashcards',
      text: 'Cards are spread from the first sentence to the last. The first one is flipped for you. Click a card, or press Enter or Space on it, to turn it over.',
      run() {
        ensureAnalyzed();
        const first = document.querySelector('.flashcard');
        if (first) setFlipped(first, true);
      },
    },
    {
      title: 'Quiz',
      text: 'A small model was trained on this passage to find believable wrong answers. Its test score is open below the questions. Pick an answer to see the source sentence.',
      run() {
        ensureAnalyzed();
        showQuizLevel('recall');
        $('distractor-model').open = true;
      },
    },
    {
      title: 'Review',
      text: 'Grade your memory from 0 to 5 and SM-2 picks the next date. The curve follows the card you are on. Progress is saved in this browser and can be exported and imported.',
      run() {
        ensureAnalyzed();
        revealAnswer();
      },
    },
  ];

  // -------------------------------------------------------------------------
  // DOM helpers
  // -------------------------------------------------------------------------

  function $(id) { return document.getElementById(id); }

  function el(tag, className, textContent) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (textContent !== undefined && textContent !== null) node.textContent = String(textContent);
    return node;
  }

  // -------------------------------------------------------------------------
  // Theme
  // -------------------------------------------------------------------------

  function initTheme() {
    const saved = store.getItem('studylens-theme');
    const preferred = window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    state.theme = saved === 'light' || saved === 'dark' ? saved : preferred;
    applyTheme();
    $('theme-toggle').addEventListener('click', () => {
      state.theme = state.theme === 'light' ? 'dark' : 'light';
      try { store.setItem('studylens-theme', state.theme); } catch (e) { /* theme is not worth an error */ }
      applyTheme();
    });
  }

  function applyTheme() {
    document.documentElement.setAttribute('data-theme', state.theme);
  }

  // -------------------------------------------------------------------------
  // Step navigation
  // -------------------------------------------------------------------------

  function goToStep(n) {
    state.currentStep = n;
    document.querySelectorAll('.panel').forEach((p) => p.classList.remove('active'));
    document.querySelectorAll('.step-btn').forEach((b) => {
      const on = b.dataset.step === String(n);
      b.classList.toggle('active', on);
      if (on) b.setAttribute('aria-current', 'step');
      else b.removeAttribute('aria-current');
    });
    $('panel-' + n).classList.add('active');
    window.scrollTo({ top: 0, behavior: 'smooth' });
    save();
  }

  function initNav() {
    document.querySelectorAll('.step-btn').forEach((btn) => {
      btn.addEventListener('click', () => goToStep(parseInt(btn.dataset.step, 10)));
    });
    document.querySelectorAll('[data-goto]').forEach((btn) => {
      btn.addEventListener('click', () => goToStep(parseInt(btn.dataset.goto, 10)));
    });
  }

  // -------------------------------------------------------------------------
  // Saved progress
  // -------------------------------------------------------------------------

  function showStatus(message) {
    $('app-status').textContent = message;
    $('app-status').hidden = message === '';
  }

  function currentDeck() {
    return {
      sourceText: state.sourceText,
      title: state.title,
      schedule: Array.from(state.schedule.values()),
      reviewLog: state.reviewLog,
      quizAnswers: state.quizAnswers,
    };
  }

  function save() {
    if (!state.sourceText) return;
    const ok = SL.storage.saveDeck(store, currentDeck(), state.currentStep);
    if (!ok || store.temporary) {
      showStatus('This browser is not saving your progress. Use Export JSON to keep it.');
    }
  }

  function restore() {
    const saved = SL.storage.load(store);
    if (!saved.active) return;
    const deck = saved.decks[saved.active];
    $('source-text').value = deck.sourceText;
    openDeck(deck);
    goToStep(saved.step);
  }

  // -------------------------------------------------------------------------
  // Step 1: Input
  // -------------------------------------------------------------------------

  function initPresets() {
    const row = $('preset-row');
    SL.listPresets().forEach((preset) => {
      const chip = el('button', 'preset-chip');
      chip.dataset.presetId = preset.id;
      chip.textContent = preset.title;
      const sub = el('span', 'preset-subject', preset.subject);
      chip.appendChild(sub);
      chip.addEventListener('click', () => {
        $('source-text').value = SL.getPreset(preset.id).text;
        updateCharCount();
      });
      row.appendChild(chip);
    });
  }

  function matchingPreset(text) {
    return SL.listPresets().find((p) => SL.getPreset(p.id).text === text);
  }

  function updateCharCount() {
    const text = $('source-text').value;
    const chars = text.length;
    const words = text.trim() ? text.trim().split(/\s+/).length : 0;
    $('char-count').textContent = chars.toLocaleString() + ' characters';
    $('word-count').textContent = words.toLocaleString() + ' words';
    const preset = matchingPreset(text.trim());
    document.querySelectorAll('.preset-chip').forEach((c) => {
      const on = Boolean(preset) && c.dataset.presetId === preset.id;
      c.classList.toggle('active', on);
      c.setAttribute('aria-pressed', String(on));
    });
  }

  function initInput() {
    $('source-text').addEventListener('input', updateCharCount);
    $('analyze-btn').addEventListener('click', () => {
      if (analyzeText()) goToStep(2);
    });
  }

  function analyzeText() {
    const text = $('source-text').value.trim();
    if (!text) {
      showStatus('Paste some text or pick a topic first.');
      $('source-text').focus();
      return false;
    }
    showStatus('');
    const preset = matchingPreset(text);
    openDeck(SL.storage.getDeck(store, text) || { sourceText: text, title: preset ? preset.title : '' });
    return true;
  }

  /** Runs the whole pipeline on a deck and puts its saved progress back. */
  function openDeck(deck) {
    const text = deck.sourceText;
    state.sourceText = text;
    state.title = deck.title || '';

    state.keyTerms = SL.extractKeyTerms(text, 12);
    state.summary = SL.summarize(text, 3);
    state.conceptGraph = SL.buildConceptGraph(text, 12);
    state.definitions = SL.extractDefinitions(text);
    state.causalRelations = SL.extractCausalRelations(text);
    state.flashcards = SL.generateClozeCards(text, 20);
    state.distractorModel = SL.ml.trainDistractorModel(text, SL.extractKeyTerms(text, 30));
    state.quiz = SL.generateBloomQuiz(text, { perLevel: 3, model: state.distractorModel });

    // Keep only answers that are still options of the same question.
    state.quizAnswers = {};
    for (const [key, answer] of Object.entries(deck.quizAnswers || {})) {
      const [level, i] = key.split('-');
      const q = state.quiz[level] && state.quiz[level][Number(i)];
      if (q && q.options.includes(answer)) state.quizAnswers[key] = answer;
    }

    const saved = new Map((deck.schedule || []).map((c) => [c.id, c]));
    state.schedule = new Map(state.flashcards.map((c) => [c.id, saved.get(c.id) || SL.createCard(c.id)]));
    state.reviewLog = deck.reviewLog || [];
    state.selectedCardId = null;
    state.selectedNodeId = null;

    renderConcepts();
    renderGraph();
    renderFlashcards();
    renderDistractorModel();
    showQuizLevel(state.quizLevel);
    renderReview();
    save();
  }

  // -------------------------------------------------------------------------
  // Step 2: Concepts
  // -------------------------------------------------------------------------

  function renderConcepts() {
    // Summary
    const summaryContent = $('summary-content');
    summaryContent.innerHTML = '';
    for (const s of state.summary) {
      summaryContent.appendChild(el('p', null, s.sentence));
    }

    // Concept cards
    const grid = $('concept-grid');
    grid.innerHTML = '';
    const maxScore = state.keyTerms.length > 0 ? state.keyTerms[0].score : 1;
    state.keyTerms.forEach((kt, i) => {
      const card = el('div', 'concept-card');
      card.appendChild(el('div', 'concept-term', kt.label));
      const bar = el('div', 'concept-score-bar');
      const fill = el('div', 'concept-score-fill');
      fill.style.width = Math.round((kt.score / maxScore) * 100) + '%';
      bar.appendChild(fill);
      card.appendChild(bar);
      card.appendChild(el('div', 'concept-score-label',
        'rank ' + (i + 1) + ' | score ' + kt.score.toFixed(2) + ' | tfidf ' + kt.tfidf.toFixed(2) + ' | textrank ' + kt.textrank.toFixed(3)));
      if (kt.variants.length > 1) card.title = 'Merged: ' + kt.variants.join(', ');
      grid.appendChild(card);
    });

    // Definitions
    const defList = $('definitions-list');
    defList.innerHTML = '';
    if (state.definitions.length === 0) {
      defList.appendChild(el('li', null, 'No explicit definitions detected.'));
    } else {
      state.definitions.slice(0, 6).forEach((d) => {
        const li = el('li');
        li.innerHTML = '<span class="detail-term">' + escapeHtml(d.term) + '</span> ' + escapeHtml(d.verb + ' ' + truncate(d.body, 140));
        defList.appendChild(li);
      });
    }

    // Causal relations
    const causalList = $('causal-list');
    causalList.innerHTML = '';
    if (state.causalRelations.length === 0) {
      causalList.appendChild(el('li', null, 'No explicit causal relationships detected.'));
    } else {
      state.causalRelations.slice(0, 6).forEach((r) => {
        const li = el('li');
        // The cause is always shown first. The passage's own word only reads
        // correctly in the middle when the passage put the cause first too.
        const causeFirst = r.kind !== 'clause';
        li.innerHTML =
          escapeHtml(truncate(r.cause, 110)) +
          ' <span class="detail-connective">' + escapeHtml(causeFirst ? r.connective : 'leads to') + '</span> ' +
          escapeHtml(truncate(r.effect, 110));
        li.title = 'Found by "' + r.connective + '"';
        causalList.appendChild(li);
      });
    }
  }

  // -------------------------------------------------------------------------
  // Step 3: Concept Graph (SVG force-directed layout, deterministic)
  // -------------------------------------------------------------------------

  function renderGraph() {
    const svg = $('concept-graph');
    svg.innerHTML = '';
    const graph = state.conceptGraph;
    if (!graph || graph.nodes.length === 0) return;

    const W = 800;
    const H = 500;
    const cx = W / 2;
    const cy = H / 2;

    // Deterministic circular layout with score-based radius
    const n = graph.nodes.length;
    const positions = new Map();
    const maxScore = graph.nodes[0] ? graph.nodes[0].score : 1;

    graph.nodes.forEach((node, i) => {
      const angle = (2 * Math.PI * i) / n - Math.PI / 2;
      // Higher-score nodes closer to center. Rings stay within 70..190 so the
      // 56-unit transparent hit circle never clips at the viewBox edges.
      const ringRadius = 70 + (1 - node.score / maxScore) * 40;
      const ring = i % 2 === 0 ? ringRadius : ringRadius + 80;
      positions.set(node.id, {
        x: cx + ring * Math.cos(angle),
        y: cy + ring * Math.sin(angle),
      });
    });

    const NS = 'http://www.w3.org/2000/svg';

    // Draw edges first (below nodes)
    const maxWeight = graph.edges.length > 0 ? graph.edges[0].weight : 1;
    for (const edge of graph.edges) {
      const p1 = positions.get(edge.source);
      const p2 = positions.get(edge.target);
      if (!p1 || !p2) continue;
      const line = document.createElementNS(NS, 'line');
      line.setAttribute('x1', p1.x);
      line.setAttribute('y1', p1.y);
      line.setAttribute('x2', p2.x);
      line.setAttribute('y2', p2.y);
      line.setAttribute('class', 'graph-edge');
      line.setAttribute('data-source', edge.source);
      line.setAttribute('data-target', edge.target);
      line.setAttribute('stroke-width', String(1 + (edge.weight / maxWeight) * 4));
      svg.appendChild(line);
    }

    // Draw interactive, keyboard-accessible nodes
    for (const node of graph.nodes) {
      const pos = positions.get(node.id);
      if (!pos) continue;
      const radius = 12 + (node.score / maxScore) * 18;

      const group = document.createElementNS(NS, 'g');
      group.setAttribute('class', 'graph-node');
      group.setAttribute('data-node-id', node.id);
      group.setAttribute('tabindex', '0');
      group.setAttribute('role', 'button');
      group.setAttribute('aria-pressed', 'false');
      group.setAttribute('aria-label', node.label + ', importance score ' + node.score.toFixed(2));

      // Transparent hit target: 56-unit radius guarantees >= 44 CSS px at 390px
      // viewport (324px rendered SVG width / 800 viewBox units = 0.405 scale;
      // 112 units * 0.405 = 45.4px). Sits behind the visible circle.
      const hit = document.createElementNS(NS, 'circle');
      hit.setAttribute('cx', pos.x);
      hit.setAttribute('cy', pos.y);
      hit.setAttribute('r', '56');
      hit.setAttribute('class', 'graph-hit');
      hit.setAttribute('fill', 'transparent');
      group.appendChild(hit);

      const circle = document.createElementNS(NS, 'circle');
      circle.setAttribute('cx', pos.x);
      circle.setAttribute('cy', pos.y);
      circle.setAttribute('r', radius);
      circle.setAttribute('class', 'graph-node-circle');
      const title = document.createElementNS(NS, 'title');
      title.textContent = node.label + ' (score: ' + node.score.toFixed(4) + ')';
      circle.appendChild(title);
      group.appendChild(circle);

      const label = document.createElementNS(NS, 'text');
      label.setAttribute('x', pos.x);
      label.setAttribute('y', pos.y + radius + 14);
      label.setAttribute('class', 'graph-node-label');
      label.textContent = node.label;
      group.appendChild(label);

      const toggleSelect = () => {
        state.selectedNodeId = state.selectedNodeId === node.id ? null : node.id;
        renderGraphSelection();
      };
      group.addEventListener('click', toggleSelect);
      group.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        e.preventDefault();
        if (!e.repeat) toggleSelect();
      });

      svg.appendChild(group);
    }

    renderGraphSelection();
  }

  function renderGraphSelection() {
    const svg = $('concept-graph');
    const inspector = $('graph-inspector');
    const graph = state.conceptGraph;
    const selectedId = state.selectedNodeId;

    svg.querySelectorAll('.graph-node').forEach((g) => {
      const on = Boolean(selectedId) && g.getAttribute('data-node-id') === selectedId;
      g.classList.toggle('selected', on);
      g.setAttribute('aria-pressed', String(on));
    });
    svg.querySelectorAll('.graph-edge').forEach((line) => {
      const on = Boolean(selectedId) &&
        (line.getAttribute('data-source') === selectedId || line.getAttribute('data-target') === selectedId);
      line.classList.toggle('connected', on);
    });

    inspector.innerHTML = '';
    if (!graph || !selectedId) {
      inspector.appendChild(el('p', 'graph-inspector-empty', 'Select a concept node to inspect its score, connections, and source sentence.'));
      return;
    }

    const node = graph.nodes.find((n) => n.id === selectedId);
    if (!node) return;
    const rankIndex = state.keyTerms.findIndex((k) => k.term === node.id);
    const termInfo = rankIndex >= 0 ? state.keyTerms[rankIndex] : null;
    const nodeById = new Map(graph.nodes.map((n) => [n.id, n]));
    const neighbors = graph.edges
      .filter((e) => e.source === node.id || e.target === node.id)
      .map((e) => {
        const other = nodeById.get(e.source === node.id ? e.target : e.source);
        return other ? { label: other.label, weight: e.weight } : null;
      })
      .filter(Boolean)
      .sort((a, b) => b.weight - a.weight || a.label.localeCompare(b.label));

    inspector.appendChild(el('div', 'graph-inspector-title', node.label));
    const metaText = termInfo
      ? 'rank ' + (rankIndex + 1) + ' | score ' + termInfo.score.toFixed(2) + ' | tfidf ' + termInfo.tfidf.toFixed(2) + ' | textrank ' + termInfo.textrank.toFixed(3)
      : 'score ' + node.score.toFixed(2);
    inspector.appendChild(el('div', 'graph-inspector-meta', metaText));

    const linksText = neighbors.length > 0
      ? 'Co-occurs with: ' + neighbors.map((n) => n.label + ' (' + n.weight + ')').join(', ')
      : 'No co-occurrence edges with other top concepts.';
    inspector.appendChild(el('p', 'graph-inspector-links', linksText));

    const sentences = SL.splitSentences(state.sourceText);
    const sampleSentence = sentences.find((s) => SL.findPhrase(s, node.id).length > 0);
    if (sampleSentence) {
      inspector.appendChild(el('p', 'graph-inspector-quote', 'In context: "' + sampleSentence + '"'));
    }
  }

  // -------------------------------------------------------------------------
  // Step 4: Flashcards
  // -------------------------------------------------------------------------

  function renderFlashcards() {
    const grid = $('flashcard-grid');
    grid.innerHTML = '';
    $('flashcard-count').textContent = state.flashcards.length + ' cards';

    state.flashcards.forEach((card, i) => {
      const fc = el('div', 'flashcard');
      fc.dataset.index = String(i);
      fc.tabIndex = 0;
      fc.setAttribute('role', 'button');

      const front = el('div', 'flashcard-front');
      // Highlight the cloze blank
      const parts = card.front.split('_____');
      parts.forEach((part, j) => {
        if (j > 0) {
          const blank = el('span', 'cloze-blank', '?');
          front.appendChild(blank);
        }
        if (part) front.appendChild(document.createTextNode(part));
      });
      fc.appendChild(front);

      const back = el('div', 'flashcard-back');
      back.appendChild(el('div', 'flashcard-answer', card.back));
      const tags = el('div', 'flashcard-tags');
      card.tags.forEach((t) => tags.appendChild(el('span', 'flashcard-tag', t)));
      back.appendChild(tags);
      fc.appendChild(back);

      fc.appendChild(el('div', 'flashcard-hint'));
      setFlipped(fc, false);

      fc.addEventListener('click', () => setFlipped(fc, !fc.classList.contains('flipped')));
      fc.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        e.preventDefault(); // Space would scroll the page
        if (!e.repeat) setFlipped(fc, !fc.classList.contains('flipped'));
      });

      grid.appendChild(fc);
    });
  }

  function setFlipped(fc, flipped) {
    fc.classList.toggle('flipped', flipped);
    fc.setAttribute('aria-expanded', String(flipped));
    fc.querySelector('.flashcard-hint').textContent = flipped ? 'Hide answer' : 'Show answer';
  }

  function initExport() {
    const whenReady = (run) => () => {
      if (state.sourceText) run();
      else showStatus('There is nothing to export yet. Analyze some text first.');
    };
    $('export-csv-btn').addEventListener('click', whenReady(() => {
      downloadFile('studylens-flashcards.csv', SL.toCSV(state.flashcards), 'text/csv');
    }));
    $('export-tsv-btn').addEventListener('click', whenReady(() => {
      downloadFile('studylens-flashcards.tsv', SL.toAnkiTSV(state.flashcards), 'text/tab-separated-values');
    }));
    const exportJson = whenReady(() => {
      const deck = currentDeck();
      downloadFile('studylens-session.json', SL.sessionToJSON({
        ...deck,
        cards: state.flashcards,
        mastery: SL.masteryScore(deck.schedule),
        exportedAt: new Date().toISOString(),
      }), 'application/json');
    });
    document.querySelectorAll('[data-action="export-json"]').forEach((b) => b.addEventListener('click', exportJson));
    document.querySelectorAll('[data-action="import-json"]').forEach((b) =>
      b.addEventListener('click', () => $('import-file').click()));
    $('import-file').addEventListener('change', async (e) => {
      const file = e.target.files[0];
      e.target.value = ''; // so the same file can be picked twice
      if (file) importSession(await file.text());
    });
  }

  function importSession(json) {
    let result;
    try {
      result = SL.storage.parseImport(json);
    } catch (err) {
      showStatus(err.message);
      return;
    }
    const merged = SL.storage.mergeDecks(SL.storage.getDeck(store, result.deck.sourceText), result.deck);
    $('source-text').value = merged.sourceText;
    updateCharCount();
    showStatus('');
    openDeck(merged);
    goToStep(6);
    const reviewed = Array.from(state.schedule.values()).filter((c) => c.lastReview !== null).length;
    showStatus('Imported. ' + reviewed + ' of ' + state.schedule.size + ' cards have review history.' +
      (result.skipped > 0 ? ' ' + result.skipped + ' damaged entries were skipped.' : ''));
  }

  function downloadFile(filename, content, mimeType) {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  // -------------------------------------------------------------------------
  // Step 5: Quiz
  // -------------------------------------------------------------------------

  function initQuizTabs() {
    const tabs = Array.from(document.querySelectorAll('.quiz-tab'));
    tabs.forEach((tab, i) => {
      tab.addEventListener('click', () => showQuizLevel(tab.dataset.level));
      tab.addEventListener('keydown', (e) => {
        const move = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
        if (!move) return;
        const next = tabs[(i + move + tabs.length) % tabs.length];
        showQuizLevel(next.dataset.level);
        next.focus();
      });
    });
  }

  function showQuizLevel(level) {
    state.quizLevel = level;
    document.querySelectorAll('.quiz-tab').forEach((t) => {
      const on = t.dataset.level === level;
      t.classList.toggle('active', on);
      t.setAttribute('aria-selected', String(on));
      t.tabIndex = on ? 0 : -1;
    });
    $('quiz-content').setAttribute('aria-labelledby', 'tab-' + level);
    renderQuizLevel(level);
  }

  function fillStats(id, rows) {
    const dl = $(id);
    dl.innerHTML = '';
    for (const [name, value] of rows) {
      dl.appendChild(el('dt', null, name));
      dl.appendChild(el('dd', null, value));
    }
  }

  function renderDistractorModel() {
    const { trained, metrics, features, weights } = state.distractorModel;
    if (!trained) {
      fillStats('distractor-model-stats', [['Method', 'Cosine similarity (this text is too short to train on)']]);
      return;
    }
    const strongest = features
      .map((name, i) => ({ name, w: weights[i] }))
      .sort((a, b) => Math.abs(b.w) - Math.abs(a.w))
      .slice(0, 2)
      .map((f) => f.name + ' (' + f.w.toFixed(2) + ')')
      .join(', ');
    const rows = [
      ['Method', 'Logistic regression, trained on this text (deployed fit on all sentences)'],
      ['Deployed fit examples', metrics.examples.toLocaleString() + ' (' + metrics.positives + ' hidden concepts)'],
      ['Strongest signals', strongest],
    ];
    if (metrics.heldOutAuc !== null) {
      rows.push([
        'Fold-local 4-fold CV AUC',
        metrics.heldOutAuc.toFixed(2) + ' (0.50 is guessing, 1.00 is perfect; ' + metrics.heldOutExamples.toLocaleString() + ' held-out examples)',
      ]);
      rows.push(['Same fold-local CV, cosine alone', metrics.cosineAuc.toFixed(2)]);
      rows.push(['Out-of-fold Brier score', metrics.heldOutBrier.toFixed(4) + ' (0 is perfect)']);
      rows.push(['Out-of-fold ECE (' + metrics.eceBins + '-bin)', metrics.heldOutEce.toFixed(4) + ' (0 is perfect)']);
    }
    fillStats('distractor-model-stats', rows);
  }

  function renderQuizLevel(level) {
    const container = $('quiz-content');
    container.innerHTML = '';
    const questions = state.quiz ? state.quiz[level] : [];

    if (!questions || questions.length === 0) {
      container.appendChild(el('p', 'quiz-prompt', 'No questions generated for this level. Try analyzing more text.'));
      return;
    }

    // Score banner
    const answered = questions.filter((q, i) => state.quizAnswers[level + '-' + i] !== undefined);
    const correct = questions.filter((q, i) => state.quizAnswers[level + '-' + i] === q.answer);
    if (answered.length > 0) {
      const banner = el('div', 'quiz-score-banner');
      banner.innerHTML = 'Score: <strong>' + correct.length + ' / ' + answered.length + '</strong> answered correctly';
      container.appendChild(banner);
    }

    questions.forEach((q, i) => {
      const qCard = el('div', 'quiz-question');
      qCard.appendChild(el('h3', 'quiz-question-text', (i + 1) + '. ' + q.question));
      if (q.prompt) {
        qCard.appendChild(el('div', 'quiz-prompt', q.prompt));
      }

      const optionsWrap = el('div', 'quiz-options');
      const userAnswer = state.quizAnswers[level + '-' + i];
      const answeredThis = userAnswer !== undefined;

      q.options.forEach((opt, j) => {
        const btn = el('button', 'quiz-option');
        btn.appendChild(el('span', 'quiz-option-letter', String.fromCharCode(65 + j)));
        btn.appendChild(el('span', null, opt));

        if (answeredThis) {
          btn.disabled = true;
          if (opt === q.answer) btn.classList.add('correct');
          if (opt === userAnswer && opt !== q.answer) btn.classList.add('incorrect');
        } else {
          btn.addEventListener('click', () => {
            state.quizAnswers[level + '-' + i] = opt;
            save();
            renderQuizLevel(level);
            const result = document.querySelectorAll('#quiz-content .quiz-question')[i].querySelector('.quiz-explanation');
            result.focus({ preventScroll: true });
          });
        }
        optionsWrap.appendChild(btn);
      });
      qCard.appendChild(optionsWrap);

      if (answeredThis) {
        const explainer = el('div', 'quiz-explanation');
        const isCorrect = userAnswer === q.answer;
        explainer.innerHTML = '<strong>' + (isCorrect ? 'Correct.' : 'Not quite.') + '</strong> ' + escapeHtml(q.explanation) +
          (q.plausibility === null ? '' : ' Estimated match probability for wrong options: ' + (q.plausibility * 100).toFixed(1) + '%.');
        explainer.tabIndex = -1;
        qCard.appendChild(explainer);
      }

      container.appendChild(qCard);
    });
  }

  // -------------------------------------------------------------------------
  // Step 6: SM-2 Review
  // -------------------------------------------------------------------------

  const cardById = (id) => state.flashcards.find((c) => c.id === id);

  /** Redraws everything in the review step and moves on to the next due card. */
  function renderReview() {
    const now = Date.now();
    state.recallModel = SL.ml.trainRecallModel(state.reviewLog);
    const mastery = Math.min(100, Math.max(0, SL.masteryScore(Array.from(state.schedule.values()))));
    $('mastery-fill').style.width = mastery + '%';
    $('mastery-value').textContent = mastery + '%';
    renderRecallModel();
    renderReviewCard(now);
    renderSchedule(now);
    renderSelectedCurve(now);
  }

  function recallChance(card, now) {
    return state.recallModel.predict(card, cardById(card.id).front, now);
  }

  function renderSchedule(now) {
    const tbody = $('schedule-body');
    tbody.innerHTML = '';
    for (const card of state.schedule.values()) {
      const tr = document.createElement('tr');
      tr.dataset.cardId = card.id;
      const pick = el('button', 'curve-pick', cardHint(cardById(card.id)));
      pick.setAttribute('aria-label', 'Show the forgetting curve for ' + pick.textContent);
      pick.addEventListener('click', () => {
        state.selectedCardId = card.id;
        renderSelectedCurve(Date.now());
      });
      tr.appendChild(document.createElement('td')).appendChild(pick);
      const cells = [
        card.ease.toFixed(2),
        card.interval + 'd',
        card.repetitions,
        card.nextReview > 0 ? new Date(card.nextReview).toLocaleDateString() : 'now',
        card.lapses,
        state.recallModel.trained ? Math.round(recallChance(card, now) * 100) + '%' : 'not yet',
      ];
      for (const value of cells) tr.appendChild(el('td', null, String(value)));
      tbody.appendChild(tr);
    }
  }

  function renderRecallModel() {
    const m = state.recallModel;
    const rows = [['Your reviews so far', m.reviews + ' (' + m.passes + ' recalled, ' + (m.reviews - m.passes) + ' missed)']];
    rows.push(['Status', m.trained
      ? 'On. Due cards you are most likely to miss come first'
      : m.reason === 'weak'
        ? 'Off. Validation fit did worse than the majority baseline on held-out reviews'
        : 'Off until there are ' + m.needed + ' reviews with both recalled and missed cards']);
    if (m.metrics) {
      rows.push([
        'Out-of-sample temporal validation (oldest 75% -> newest 25%)',
        Math.round(m.metrics.accuracy * 100) + '% accuracy on ' + m.metrics.heldOut + ' holdout reviews (trained on ' + m.metrics.trainCount + ' oldest)',
      ]);
      rows.push(['Majority baseline on same holdout', Math.round(m.metrics.majorityAccuracy * 100) + '%']);
      rows.push(['Temporal holdout Brier score', m.metrics.brier.toFixed(4) + ' (0 is perfect)']);
      rows.push(['Temporal holdout ECE (' + m.metrics.eceBins + '-bin)', m.metrics.ece.toFixed(4) + ' (0 is perfect)']);
    }
    if (m.trained && m.deployedFit) {
      rows.push([
        'Deployed model fit',
        'Refitted on all ' + m.deployedFit.trainCount + ' reviews after passing temporal validation (holdout metrics above are from the 75% validation fit)',
      ]);
    }
    fillStats('recall-model-stats', rows);
  }

  /** Plots the card being reviewed, or the one picked in the table. */
  function renderSelectedCurve(now) {
    const card = state.schedule.get(state.selectedCardId);
    $('curve-title').textContent = card ? 'Forgetting Curve: ' + curveName(card) : 'Forgetting Curve';
    document.querySelectorAll('#schedule-body tr').forEach((tr) => {
      const on = Boolean(card) && tr.dataset.cardId === card.id;
      tr.classList.toggle('selected', on);
      tr.querySelector('.curve-pick').setAttribute('aria-pressed', String(on));
    });
    renderForgettingCurve(card, now);
  }

  // Rows show the words around the blank, never the answer, so the table is
  // not an answer key for the cards still to come.
  function cardHint(flashcard) {
    const words = flashcard.front.split(' ');
    const at = words.findIndex((w) => w.includes('_____'));
    const from = Math.max(0, at - 3);
    const to = Math.min(words.length, at + 4);
    return (from > 0 ? '... ' : '') + words.slice(from, to).join(' ') + (to < words.length ? ' ...' : '');
  }

  // The answer appears in the title only once it has been revealed or graded.
  function curveName(card) {
    const asking = card.id === state.reviewCardId;
    const known = asking ? !$('review-back').hidden : card.lastReview !== null;
    return known ? cardById(card.id).back : 'Sentence ' + (cardById(card.id).index + 1);
  }

  function renderForgettingCurve(card, now) {
    const svg = $('forgetting-curve');
    svg.innerHTML = '';
    if (!card) return;

    const points = SL.forgettingCurve(card, now, 30, 60);
    const W = 400;
    const H = 200;
    const pad = { top: 20, right: 20, bottom: 30, left: 40 };
    const innerW = W - pad.left - pad.right;
    const innerH = H - pad.top - pad.bottom;

    const NS = 'http://www.w3.org/2000/svg';

    // Axes
    const xAxis = document.createElementNS(NS, 'line');
    xAxis.setAttribute('x1', pad.left);
    xAxis.setAttribute('y1', H - pad.bottom);
    xAxis.setAttribute('x2', W - pad.right);
    xAxis.setAttribute('y2', H - pad.bottom);
    xAxis.setAttribute('class', 'curve-axis');
    svg.appendChild(xAxis);

    const yAxis = document.createElementNS(NS, 'line');
    yAxis.setAttribute('x1', pad.left);
    yAxis.setAttribute('y1', pad.top);
    yAxis.setAttribute('x2', pad.left);
    yAxis.setAttribute('y2', H - pad.bottom);
    yAxis.setAttribute('class', 'curve-axis');
    svg.appendChild(yAxis);

    // Labels
    const xLabel = document.createElementNS(NS, 'text');
    xLabel.setAttribute('x', W / 2);
    xLabel.setAttribute('y', H - 5);
    xLabel.setAttribute('class', 'curve-label');
    xLabel.setAttribute('text-anchor', 'middle');
    xLabel.textContent = 'Days';
    svg.appendChild(xLabel);

    const yLabel = document.createElementNS(NS, 'text');
    yLabel.setAttribute('x', 12);
    yLabel.setAttribute('y', H / 2);
    yLabel.setAttribute('class', 'curve-label');
    yLabel.setAttribute('text-anchor', 'middle');
    yLabel.setAttribute('transform', 'rotate(-90 12 ' + H / 2 + ')');
    yLabel.textContent = 'Retrievability';
    svg.appendChild(yLabel);

    // Build path
    const pathPoints = points.map((p) => {
      const x = pad.left + (p.t / 30) * innerW;
      const y = pad.top + (1 - p.retrievability) * innerH;
      return x + ',' + y;
    });

    // Area fill
    const areaPath = document.createElementNS(NS, 'polygon');
    areaPath.setAttribute('points',
      pad.left + ',' + (H - pad.bottom) + ' ' +
      pathPoints.join(' ') + ' ' +
      (W - pad.right) + ',' + (H - pad.bottom));
    areaPath.setAttribute('class', 'curve-area');
    svg.appendChild(areaPath);

    // Line
    const linePath = document.createElementNS(NS, 'polyline');
    linePath.setAttribute('points', pathPoints.join(' '));
    linePath.setAttribute('class', 'curve-line');
    svg.appendChild(linePath);

    // 0.9 retrievability reference line
    const refY = pad.top + (1 - 0.9) * innerH;
    const refLine = document.createElementNS(NS, 'line');
    refLine.setAttribute('x1', pad.left);
    refLine.setAttribute('y1', refY);
    refLine.setAttribute('x2', W - pad.right);
    refLine.setAttribute('y2', refY);
    refLine.setAttribute('stroke', 'var(--warning)');
    refLine.setAttribute('stroke-width', '1');
    refLine.setAttribute('stroke-dasharray', '4 3');
    svg.appendChild(refLine);
  }

  function renderReviewCard(now) {
    const due = SL.dueCards(Array.from(state.schedule.values()), now);
    if (state.recallModel.trained) {
      const chance = new Map(due.map((c) => [c.id, recallChance(c, now)]));
      due.sort((a, b) => chance.get(a.id) - chance.get(b.id));
    }

    const next = due[0];
    $('review-empty').hidden = Boolean(next);
    $('review-active').hidden = !next;
    if (!next) {
      state.reviewCardId = null;
      const dates = Array.from(state.schedule.values()).map((c) => c.nextReview);
      $('review-empty-text').textContent = dates.length > 0
        ? 'All caught up. Next review on ' + new Date(Math.min(...dates)).toLocaleDateString() + '.'
        : 'Analyze some text first to make cards.';
      if (!state.schedule.has(state.selectedCardId)) {
        const newest = Array.from(state.schedule.values()).sort((a, b) => (b.lastReview || 0) - (a.lastReview || 0))[0];
        state.selectedCardId = newest ? newest.id : null;
      }
      return;
    }

    state.reviewCardId = next.id;
    state.selectedCardId = next.id;
    const flashcard = cardById(next.id);
    $('review-front').textContent = flashcard.front;
    $('review-back').textContent = flashcard.back;
    $('review-back').hidden = true;
    $('review-rating').hidden = true;
    $('reveal-btn').hidden = false;
  }

  function revealAnswer() {
    if (!state.reviewCardId) return;
    $('review-back').hidden = false;
    $('review-rating').hidden = false;
    $('reveal-btn').hidden = true;
    renderSelectedCurve(Date.now());
  }

  function rateCard(quality) {
    const card = state.schedule.get(state.reviewCardId);
    if (!card) return;
    const now = Date.now();
    state.reviewLog.push({
      id: card.id,
      at: now,
      quality,
      features: SL.ml.recallFeatures(card, cardById(card.id).front, now),
    });
    state.schedule.set(card.id, SL.review(card, quality, now));
    save();
    renderReview();
    if (state.reviewCardId) $('reveal-btn').focus({ preventScroll: true });
  }

  function initReview() {
    $('reveal-btn').addEventListener('click', () => {
      revealAnswer();
      document.querySelector('.btn-rating').focus({ preventScroll: true });
    });
    document.querySelectorAll('.btn-rating').forEach((btn) => {
      btn.addEventListener('click', () => rateCard(parseInt(btn.dataset.quality, 10)));
    });

    // Reset clears saved progress for this deck, so it takes two clicks.
    const reset = $('reset-btn');
    let armed = null;
    const disarm = () => {
      clearTimeout(armed);
      armed = null;
      reset.textContent = 'Reset Progress';
    };
    reset.addEventListener('click', () => {
      if (!state.sourceText) return;
      if (armed === null) {
        reset.textContent = 'Click Again to Erase';
        armed = setTimeout(disarm, 5000);
        return;
      }
      disarm();
      state.schedule = new Map(state.flashcards.map((c) => [c.id, SL.createCard(c.id)]));
      state.reviewLog = [];
      state.quizAnswers = {};
      save();
      renderReview();
      renderQuizLevel(state.quizLevel);
      showStatus('Progress for this deck was reset.');
    });
  }

  // -------------------------------------------------------------------------
  // Guided Demo
  // -------------------------------------------------------------------------

  function loadDemoText() {
    // Keep the student's own text when there is enough of it to show.
    if ($('source-text').value.trim().split(/\s+/).length < 60) {
      $('source-text').value = SL.getPreset('cellular-respiration').text;
      updateCharCount();
    }
  }

  function ensureAnalyzed() {
    loadDemoText();
    if (state.sourceText !== $('source-text').value.trim()) analyzeText();
  }

  function onDemoKeydown(e) {
    if (e.key === 'Escape') closeDemo();
  }

  function closeDemo() {
    document.removeEventListener('keydown', onDemoKeydown);
    $('demo-dock').hidden = true;
    document.body.classList.remove('demo-open');
    $('demo-btn').focus();
  }

  function initDemo() {
    $('demo-btn').addEventListener('click', () => {
      $('demo-dock').hidden = false;
      document.body.classList.add('demo-open');
      document.removeEventListener('keydown', onDemoKeydown);
      document.addEventListener('keydown', onDemoKeydown);
      showDemoStep(0);
    });
    $('demo-close').addEventListener('click', closeDemo);
    $('demo-prev').addEventListener('click', () => showDemoStep(state.demoStep - 1));
    $('demo-next').addEventListener('click', () => {
      if (state.demoStep === DEMO_STEPS.length - 1) closeDemo();
      else showDemoStep(state.demoStep + 1);
    });
  }

  // Demo step n always opens tab n, so the label, title and screen agree.
  function showDemoStep(index) {
    state.demoStep = index;
    const step = DEMO_STEPS[index];
    step.run();
    goToStep(index + 1);
    $('demo-step-label').textContent = 'Step ' + (index + 1) + ' of ' + DEMO_STEPS.length;
    $('demo-step-title').textContent = step.title;
    $('demo-step-text').textContent = step.text;
    $('demo-progress-fill').style.width = Math.round(((index + 1) / DEMO_STEPS.length) * 100) + '%';
    $('demo-prev').disabled = index === 0;
    $('demo-next').textContent = index === DEMO_STEPS.length - 1 ? 'Finish' : 'Next';
    $('demo-step-title').focus({ preventScroll: true });
  }

  // -------------------------------------------------------------------------
  // Utilities
  // -------------------------------------------------------------------------

  function escapeHtml(s) {
    return String(s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function truncate(s, n) {
    if (s.length <= n) return s;
    return s.slice(0, n - 1).trimEnd() + '...';
  }

  // -------------------------------------------------------------------------
  // Service Worker
  // -------------------------------------------------------------------------

  function initServiceWorker() {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('sw.js').catch(() => {
        // Offline support is progressive enhancement; fail silently
      });
    }
  }

  // -------------------------------------------------------------------------
  // Init
  // -------------------------------------------------------------------------

  function init() {
    initTheme();
    initNav();
    initPresets();
    initInput();
    initExport();
    initQuizTabs();
    initReview();
    initDemo();
    initServiceWorker();
    restore();
    updateCharCount();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
