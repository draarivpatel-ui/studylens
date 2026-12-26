/**
 * StudyLens AI - Saved Progress
 * Keeps every deck (source text, SM-2 schedule, review log, quiz answers) in
 * localStorage under one studylens- key, and reads exported JSON files back in.
 * Everything read from disk is checked before use. Works in Node.js (with any
 * object that has getItem and setItem) and browser.
 */

(function (global) {
  'use strict';

  const KEY = 'studylens-progress';
  const FORMAT = 1;
  const MAX_TEXT = 500000;
  const MAX_LOG = 2000;
  const MAX_DATE = 8.64e15;

  /** 53-bit string hash (cyrb53). Names a deck by its source text. */
  function hashText(text) {
    let h1 = 0xdeadbeef;
    let h2 = 0x41c6ce57;
    for (let i = 0; i < text.length; i++) {
      const c = text.charCodeAt(i);
      h1 = Math.imul(h1 ^ c, 2654435761);
      h2 = Math.imul(h2 ^ c, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return 'd' + (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
  }

  const isNumber = (v, lo, hi) => typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi;
  const isCount = (v) => Number.isInteger(v) && v >= 0 && v <= 1e6;

  /** Returns a clean copy of an SM-2 card, or null if any field is unusable. */
  function cleanCard(c, now) {
    if (!c || typeof c.id !== 'string' || c.id === '' || c.id.length > 300) return null;
    const maxLast = now !== undefined ? now : Date.now();
    const lastOk = c.lastReview === null || isNumber(c.lastReview, 0, maxLast);
    const lapses = c.lapses === undefined ? 0 : c.lapses;
    if (!isNumber(c.ease, 1.3, 100) || !isCount(c.interval) || !isCount(c.repetitions) || !isCount(lapses)) return null;
    if (!isNumber(c.nextReview, 0, MAX_DATE) || !lastOk) return null;
    return {
      id: c.id,
      ease: c.ease,
      interval: c.interval,
      repetitions: c.repetitions,
      nextReview: c.nextReview,
      lastReview: c.lastReview,
      lapses,
    };
  }

  function cleanLogEntry(r, now) {
    const maxAt = now !== undefined ? now : Date.now();
    if (!r || typeof r.id !== 'string' || !isNumber(r.at, 0, maxAt)) return null;
    if (!Number.isInteger(r.quality) || r.quality < 0 || r.quality > 5) return null;
    if (!Array.isArray(r.features) || r.features.length !== 6 || !r.features.every((v) => isNumber(v, -1e6, 1e6))) return null;
    return { id: r.id, at: r.at, quality: r.quality, features: [...r.features] };
  }

  const cleanList = (list, clean, now) => (Array.isArray(list) ? list.map((item) => clean(item, now)).filter(Boolean) : []);

  /** Returns a clean deck, or null when there is no usable source text. */
  function cleanDeck(d, now) {
    if (!d || typeof d !== 'object') return null;
    if (typeof d.sourceText !== 'string' || d.sourceText.trim() === '' || d.sourceText.length > MAX_TEXT) return null;
    const maxTime = now !== undefined ? now : Date.now();
    const quizAnswers = {};
    if (d.quizAnswers && typeof d.quizAnswers === 'object') {
      for (const [k, v] of Object.entries(d.quizAnswers)) {
        if (/^(?:recall|comprehension|application|errorSpotting)-\d{1,3}$/.test(k) && typeof v === 'string') quizAnswers[k] = v;
      }
    }
    return {
      sourceText: d.sourceText,
      title: typeof d.title === 'string' ? d.title.slice(0, 120) : '',
      schedule: cleanList(d.schedule, cleanCard, maxTime),
      reviewLog: cleanList(d.reviewLog, cleanLogEntry, maxTime).slice(-MAX_LOG),
      quizAnswers,
    };
  }

  /** Reads all saved progress. Damaged or missing data gives an empty store. */
  function load(storage, now) {
    const store = { format: FORMAT, active: null, step: 1, decks: {} };
    let raw;
    try {
      raw = JSON.parse(storage.getItem(KEY));
    } catch (e) {
      return store;
    }
    if (!raw || raw.format !== FORMAT || !raw.decks || typeof raw.decks !== 'object') return store;
    const maxTime = now !== undefined ? now : Date.now();
    for (const value of Object.values(raw.decks)) {
      const deck = cleanDeck(value, maxTime);
      if (deck) store.decks[hashText(deck.sourceText)] = deck;
    }
    if (typeof raw.active === 'string' && Object.prototype.hasOwnProperty.call(store.decks, raw.active)) store.active = raw.active;
    if (Number.isInteger(raw.step) && raw.step >= 1 && raw.step <= 6) store.step = raw.step;
    return store;
  }

  /**
   * Saves one deck and marks it as the open one. Other decks are read back
   * first, so a second tab does not lose its work. Returns false when the
   * browser refuses to save (private mode or full storage).
   */
  function saveDeck(storage, deck, step, now) {
    const maxTime = now !== undefined ? now : Date.now();
    const store = load(storage, maxTime);
    const clean = cleanDeck(deck, maxTime);
    if (!clean) return false;
    store.active = hashText(clean.sourceText);
    store.decks[store.active] = clean;
    store.step = step || store.step;
    try {
      storage.setItem(KEY, JSON.stringify(store));
      return true;
    } catch (e) {
      return false;
    }
  }

  function getDeck(storage, sourceText, now) {
    const decks = load(storage, now).decks;
    const id = hashText(sourceText);
    return Object.prototype.hasOwnProperty.call(decks, id) ? decks[id] : null;
  }

  /** Reads an exported session file. Throws an Error with a plain message. */
  function parseImport(json, now) {
    let data;
    try {
      data = JSON.parse(json);
    } catch (e) {
      throw new Error('That file is not valid JSON.');
    }
    if (!data || data.app !== 'StudyLens AI') throw new Error('That file was not exported from StudyLens AI.');
    const deck = cleanDeck(data, now);
    if (!deck) throw new Error('That export has no source text, so its cards cannot be rebuilt.');
    const listed = Array.isArray(data.schedule) ? data.schedule.length : 0;
    return { deck, skipped: listed - deck.schedule.length };
  }

  /**
   * Joins two copies of the same deck. For each card the copy reviewed last
   * wins, so importing an old backup never undoes newer reviews.
   */
  function mergeDecks(local, incoming) {
    if (!local) return incoming;
    const cards = new Map(local.schedule.map((c) => [c.id, c]));
    for (const c of incoming.schedule) {
      const mine = cards.get(c.id);
      if (!mine || (c.lastReview || 0) > (mine.lastReview || 0)) cards.set(c.id, c);
    }
    const log = new Map();
    for (const r of [...local.reviewLog, ...incoming.reviewLog]) log.set(r.id + '@' + r.at, r);
    return {
      sourceText: local.sourceText,
      title: local.title || incoming.title,
      schedule: [...cards.values()],
      reviewLog: [...log.values()].sort((a, b) => a.at - b.at).slice(-MAX_LOG),
      quizAnswers: { ...incoming.quizAnswers, ...local.quizAnswers },
    };
  }

  const Storage = { KEY, hashText, cleanCard, cleanDeck, load, saveDeck, getDeck, parseImport, mergeDecks };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = Storage;
  } else {
    global.StudyLens = global.StudyLens || {};
    global.StudyLens.storage = Storage;
  }
})(typeof window !== 'undefined' ? window : globalThis);
