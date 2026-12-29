/**
 * StudyLens AI - SM-2 Spaced Repetition Scheduler
 * Implements the published SuperMemo SM-2 (1987) rule (P. A. Wozniak):
 * E-Factor updates on every grade 0..5 via
 * EF' = max(1.3, EF + (0.1 - (5 - q) * (0.08 + (5 - q) * 0.02))),
 * failed grades (< 3) reset repetitions to 0 and interval to 1 day,
 * passed grades schedule 1 day, 6 days, then previous interval * EF rounded up.
 * One part is left out: SM-2 also repeats items graded below 4 again the same day.
 * Intervals are capped at 3650 days (10 years), a StudyLens addition. The cap is
 * reachable only after roughly 7 years of consecutive perfect reviews: with every
 * review graded 5 it is first hit at review 8 (about 6.0 years in), and with every
 * review graded 4 it is first hit at review 9 (about 6.8 years in).
 * The forgetting curve and mastery score are StudyLens additions, not SM-2.
 * Pure deterministic JavaScript. Works in Node.js and browser.
 */

(function (global) {
  'use strict';

  const DEFAULT_EASE = 2.5;
  const MIN_EASE = 1.3;
  const DAY_MS = 24 * 60 * 60 * 1000;
  // Practical cap on the SM-2 interval: 3650 days (10 years). The published
  // algorithm has no theoretical maximum, but without a cap a card reviewed
  // perfectly for years would schedule decades out, which is absurd for any
  // real study plan. Verified reachability: with consecutive grade 5 reviews
  // the cap is first hit at review 8 (cumulative ~2177 days, about 6.0 years);
  // with consecutive grade 4 reviews it is first hit at review 9 (cumulative
  // ~2476 days, about 6.8 years). Lower grades reset repetitions and delay
  // the cap further, so fewer than 8 consecutive passed reviews never reach it.
  const MAX_INTERVAL_DAYS = 3650;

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
    // Every comparison with NaN is false, so a plain range check would let
    // NaN through and propagate it into the ease factor. Require a finite
    // number explicitly. Fractional grades inside 0..5 stay valid and are
    // rounded, matching the existing contract.
    if (typeof quality !== 'number' || !Number.isFinite(quality) || quality < 0 || quality > 5) {
      throw new Error('Quality must be a finite number between 0 and 5');
    }
    const q = Math.round(quality);
    const next = { ...card };
    next.lastReview = now;

    // Published SM-2 (1987) E-Factor update applied on all grades 0..5:
    // EF' = max(1.3, EF + (0.1 - (5 - q) * (0.08 + (5 - q) * 0.02)))
    const delta = 0.1 - (5 - q) * (0.08 + (5 - q) * 0.02);
    next.ease = Math.max(MIN_EASE, card.ease + delta);

    // Failed review (grade < 3): restart repetitions from 0 and interval to 1 day.
    if (q < 3) {
      next.repetitions = 0;
      next.interval = 1;
      next.nextReview = now + DAY_MS;
      next.lapses = (card.lapses || 0) + 1;
      return next;
    }

    next.repetitions = card.repetitions + 1;

    if (next.repetitions === 1) {
      next.interval = 1;
    } else if (next.repetitions === 2) {
      next.interval = 6;
    } else {
      // Fractions round up. The tiny subtraction keeps floating-point noise
      // (15.000000000000002) from adding a whole day. The result is capped at
      // MAX_INTERVAL_DAYS, first reachable at review 8 with all grade 5 reviews
      // or review 9 with all grade 4 reviews (roughly 6 to 7 years of consecutive
      // perfect reviews). Negative or non-finite incoming intervals are clamped
      // so the stored interval always stays within [1, MAX_INTERVAL_DAYS].
      const rawInterval = Math.ceil(card.interval * next.ease - 1e-9);
      next.interval = Number.isFinite(rawInterval)
        ? Math.min(MAX_INTERVAL_DAYS, Math.max(1, rawInterval))
        : 1;
    }

    next.nextReview = now + next.interval * DAY_MS;
    return next;
  }

  /** Stability S, in days, of the forgetting curve R = exp(-t / S). */
  function stabilityDays(card) {
    return Math.max(1, card.interval * card.ease * (1 + card.repetitions * 0.5));
  }

  function forgettingCurve(card, now, days, steps) {
    days = days || 30;
    steps = steps || 60;
    const rawS = stabilityDays(card);
    // Guard non-finite stability (NaN ease/interval/repetitions) so the curve
    // never emits NaN retrievability; fall back to the minimum stability of 1.
    const S = Number.isFinite(rawS) && rawS > 0 ? rawS : 1;
    const rawSince = card.lastReview !== null && card.lastReview !== undefined
      ? (now - card.lastReview) / DAY_MS
      : 0;
    // Guard non-finite elapsed time (NaN lastReview) so retrievability stays in [0, 1].
    const sinceLast = Number.isFinite(rawSince) ? Math.max(0, rawSince) : 0;
    const points = [];
    for (let i = 0; i <= steps; i++) {
      const t = (i / steps) * days;
      const elapsedDays = Math.max(0, sinceLast + t);
      const r = Math.min(1, Math.max(0, Math.exp(-elapsedDays / S)));
      points.push({ t: Math.round(t * 100) / 100, retrievability: Math.round(r * 10000) / 10000 });
    }
    return points;
  }

  function masteryScore(cards) {
    if (!cards || cards.length === 0) return 0;
    let total = 0;
    for (const c of cards) {
      if (c.repetitions === 0) continue; // Fresh cards contribute 0
      const repFactor = Math.min(1, Math.max(0, c.repetitions / 5));
      const easeFactor = Math.min(1, Math.max(0, (c.ease - MIN_EASE) / (DEFAULT_EASE + 1 - MIN_EASE)));
      total += (repFactor * 0.6 + easeFactor * 0.4) * 100;
    }
    return Math.min(100, Math.max(0, Math.round(total / cards.length)));
  }

  function dueCards(cards, now) {
    return cards.filter((c) => c.nextReview <= now);
  }

  const SM2 = {
    createCard,
    review,
    stabilityDays,
    forgettingCurve,
    masteryScore,
    dueCards,
    DEFAULT_EASE,
    MIN_EASE,
    MAX_INTERVAL_DAYS,
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = SM2;
  } else {
    global.StudyLens = global.StudyLens || {};
    global.StudyLens.sm2 = SM2;
    Object.assign(global.StudyLens, SM2);
  }
})(typeof window !== 'undefined' ? window : globalThis);
