/**
 * StudyLens AI - SM-2 Spaced Repetition Scheduler
 * Implements the SuperMemo 2 algorithm (Wozniak & Gorzelanczyk, 1990).
 * Pure deterministic JavaScript. Works in Node.js and browser.
 */

(function (global) {
  'use strict';

  const DEFAULT_EASE = 2.5;
  const MIN_EASE = 1.3;
  const DAY_MS = 24 * 60 * 60 * 1000;

  function createCard(id) {
    return {
      id,
      ease: DEFAULT_EASE,
      interval: 0,
      repetitions: 0,
      nextReview: 0,
      lastReview: null,
      lapses: 0,
    };
  }

  function review(card, quality, now) {
    if (quality < 0 || quality > 5) {
      throw new Error('Quality must be between 0 and 5');
    }
    const q = Math.round(quality);
    const next = { ...card };
    next.lastReview = now;

    // Exact published SM-2 ease recurrence, applied for ALL grades q in [0..5]
    // (including failed reviews q < 3): EF' = EF + (0.1 - (5-q)*(0.08+(5-q)*0.02))
    const delta = 0.1 - (5 - q) * (0.08 + (5 - q) * 0.02);
    next.ease = Math.max(MIN_EASE, card.ease + delta);

    if (q < 3) {
      next.repetitions = 0;
      next.interval = 0;
      next.nextReview = now;
      next.lapses = (card.lapses || 0) + 1;
      return next;
    }

    next.repetitions = card.repetitions + 1;

    if (next.repetitions === 1) {
      next.interval = 1;
    } else if (next.repetitions === 2) {
      next.interval = 6;
    } else {
      next.interval = Math.round(card.interval * next.ease);
    }

    next.nextReview = now + next.interval * DAY_MS;
    return next;
  }

  function forgettingCurve(card, now, days, steps) {
    days = days || 30;
    steps = steps || 60;
    const S = Math.max(1, card.interval * card.ease * (1 + card.repetitions * 0.5));
    const points = [];
    for (let i = 0; i <= steps; i++) {
      const t = (i / steps) * days;
      const elapsedDays = card.lastReview ? (now - card.lastReview) / DAY_MS + t : t;
      const r = Math.exp(-elapsedDays / S);
      points.push({ t: Math.round(t * 100) / 100, retrievability: Math.round(r * 10000) / 10000 });
    }
    return points;
  }

  function masteryScore(cards) {
    if (!cards || cards.length === 0) return 0;
    let total = 0;
    for (const c of cards) {
      if (c.repetitions === 0) continue; // Fresh cards contribute 0
      const repFactor = Math.min(c.repetitions / 5, 1);
      const easeFactor = (c.ease - MIN_EASE) / (DEFAULT_EASE + 1 - MIN_EASE);
      total += (repFactor * 0.6 + Math.max(0, easeFactor) * 0.4) * 100;
    }
    return Math.round(total / cards.length);
  }

  function dueCards(cards, now) {
    return cards.filter((c) => c.nextReview <= now);
  }

  const SM2 = {
    createCard,
    review,
    forgettingCurve,
    masteryScore,
    dueCards,
    DEFAULT_EASE,
    MIN_EASE,
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = SM2;
  } else {
    global.StudyLens = global.StudyLens || {};
    global.StudyLens.sm2 = SM2;
    Object.assign(global.StudyLens, SM2);
  }
})(typeof window !== 'undefined' ? window : globalThis);
