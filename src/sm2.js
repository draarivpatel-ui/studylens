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
    // Defense in depth: storage.cleanCard() rejects corrupt cards on load, but
    // review() must never emit NaN or Infinity even when called directly with a
    // corrupt card. Clamp every incoming numeric field into its valid range
    // before use: a non-finite ease falls back to the 2.5 default and a finite
    // ease never drops below 1.3, while non-finite repetitions, interval and
    // lapses fall back to 0 (counts are floored to whole numbers).
    const ease = Number.isFinite(card.ease) ? Math.max(MIN_EASE, card.ease) : DEFAULT_EASE;
    const repetitions = Number.isFinite(card.repetitions) ? Math.max(0, Math.floor(card.repetitions)) : 0;
    const interval = Number.isFinite(card.interval) ? Math.max(0, card.interval) : 0;
    const lapses = Number.isFinite(card.lapses) ? Math.max(0, Math.floor(card.lapses)) : 0;
    const next = { ...card, ease, repetitions, interval, lapses };
    next.lastReview = now;

    // Published SM-2 (1987) E-Factor update applied on all grades 0..5:
    // EF' = max(1.3, EF + (0.1 - (5 - q) * (0.08 + (5 - q) * 0.02)))
    const delta = 0.1 - (5 - q) * (0.08 + (5 - q) * 0.02);
    next.ease = Math.max(MIN_EASE, ease + delta);

    // Failed review (grade < 3): restart repetitions from 0 and interval to 1 day.
    if (q < 3) {
      next.repetitions = 0;
      next.interval = 1;
      next.nextReview = now + DAY_MS;
      next.lapses = lapses + 1;
      return next;
    }

    next.repetitions = repetitions + 1;

    if (next.repetitions === 1) {
      next.interval = 1;
    } else if (next.repetitions === 2) {
      next.interval = 6;
    } else {
      // Fractions round up. The tiny subtraction keeps floating-point noise
      // (15.000000000000002) from adding a whole day. The result is capped at
      // MAX_INTERVAL_DAYS, first reachable at review 8 with all grade 5 reviews
      // or review 9 with all grade 4 reviews (roughly 6 to 7 years of consecutive
      // perfect reviews). Sanitized inputs keep the product finite; the guard
      // stays as a backstop and caps an overflowing product at MAX_INTERVAL_DAYS
      // so the stored interval always stays within [1, MAX_INTERVAL_DAYS].
      const rawInterval = Math.ceil(interval * next.ease - 1e-9);
      next.interval = Number.isFinite(rawInterval)
        ? Math.min(MAX_INTERVAL_DAYS, Math.max(1, rawInterval))
        : MAX_INTERVAL_DAYS;
    }

    next.nextReview = now + next.interval * DAY_MS;
    return next;
  }

  /** Stability S, in days, of the forgetting curve R = exp(-t / S). */
  function stabilityDays(card) {
    // Defense in depth: a corrupt card (a non-object, or NaN/Infinity in any
    // of the three fields) has no measurable stability, so return 0 instead of
    // NaN or Infinity. Callers already treat a non-positive stability as "no
    // reliable recall": forgettingCurve falls back to the minimum curve and
    // the exam simulator models zero recall, exactly as they did when this
    // function returned NaN. Finite fields keep the classic formula, with 0 as
    // the backstop if the product itself overflows to Infinity.
    if (!card || typeof card !== 'object') return 0;
    if (!Number.isFinite(card.interval) || !Number.isFinite(card.ease) || !Number.isFinite(card.repetitions)) return 0;
    const raw = card.interval * card.ease * (1 + card.repetitions * 0.5);
    return Number.isFinite(raw) ? Math.max(1, raw) : 0;
  }

  function forgettingCurve(card, now, days, steps) {
    days = days || 30;
    steps = steps || 60;
    // A card that was never studied has zero retrievability at every point,
    // matching recallAt() in exam-sim.js, which returns 0 for the same card.
    // lastReview is null on a fresh card; a non-finite lastReview (NaN or
    // Infinity from corrupt storage) is treated the same way, exactly as
    // recallAt() guards it to zero recall. Studied cards keep the classic
    // R = exp(-t / S) curve below, unchanged.
    const studied = Boolean(card) && typeof card.lastReview === 'number' && Number.isFinite(card.lastReview);
    if (!studied) {
      const points = [];
      for (let i = 0; i <= steps; i++) {
        const t = (i / steps) * days;
        points.push({ t: Math.round(t * 100) / 100, retrievability: 0 });
      }
      return points;
    }
    const rawS = stabilityDays(card);
    // Guard non-finite stability (NaN ease/interval/repetitions) so the curve
    // never emits NaN retrievability; fall back to the minimum stability of 1.
    const S = Number.isFinite(rawS) && rawS > 0 ? rawS : 1;
    const rawSince = (now - card.lastReview) / DAY_MS;
    // Guard non-finite elapsed time (NaN now) so retrievability stays in [0, 1].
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
    // Non-array input (null, undefined, object, number, string) scores 0
    // instead of throwing or iterating garbage.
    if (!Array.isArray(cards) || cards.length === 0) return 0;
    let total = 0;
    for (const c of cards) {
      // Corrupt entries (null, primitives) contribute 0 but still count in the
      // denominator, the same as fresh cards.
      if (!c || typeof c !== 'object') continue;
      // Sanitize the fields so NaN or Infinity can never reach the factors.
      const repetitions = Number.isFinite(c.repetitions) ? c.repetitions : 0;
      if (repetitions <= 0) continue; // Fresh or corrupt cards contribute 0
      const ease = Number.isFinite(c.ease) ? c.ease : DEFAULT_EASE;
      const repFactor = Math.min(1, Math.max(0, repetitions / 5));
      const easeFactor = Math.min(1, Math.max(0, (ease - MIN_EASE) / (DEFAULT_EASE + 1 - MIN_EASE)));
      total += (repFactor * 0.6 + easeFactor * 0.4) * 100;
    }
    const score = total / cards.length;
    // Backstop: the sanitized factors above are always finite, but masteryScore
    // must never return NaN whatever the input.
    return Number.isFinite(score) ? Math.min(100, Math.max(0, Math.round(score))) : 0;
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
