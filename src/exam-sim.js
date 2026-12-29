/**
 * StudyLens AI - Exam-Day Retention Simulator
 * Plays the real SM-2 scheduler (sm2.js) forward, day by day, from copies of the
 * deck's cards up to an exam, and compares it with studying once and stopping.
 *
 * This is a deterministic planning model, not a measured memory trial:
 * - Recall between reviews is R(t) = exp(-t / S). S is SM2.stabilityDays, the
 *   same formula the app's forgetting curve uses, for every plan alike.
 * - The first study of a new card is graded 4 (Good).
 * - On later reviews the model's own recall chance decides how many cards are
 *   missed. Each card adds up its chance of a miss, and is graded 2 (a lapse)
 *   whenever that total reaches 1. Starting totals are spread evenly across the
 *   deck, so about 23 of every 100 cards at 77% recall lapse. No randomness.
 *   All other reviews are graded 4.
 * Pure functions. Cards passed in are never changed.
 */

(function (global) {
  'use strict';

  const SM2 = typeof module !== 'undefined' && module.exports ? require('./sm2.js') : global.StudyLens.sm2;

  const DAY_MS = 24 * 60 * 60 * 1000;
  const HORIZONS = [7, 14, 21, 30];
  const GAP_DAYS = 3;
  const PASS_GRADE = 4;
  const LAPSE_GRADE = 2;
  const SAMPLES_PER_DAY = 4;

  /** Finite number or a deterministic fallback, so NaN never propagates. */
  function finiteOr(value, fallback) {
    return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
  }

  /**
   * Defense-in-depth: a card with non-finite fields (NaN ease, interval,
   * repetitions, nextReview, lastReview, lapses) is clamped to safe finite
   * values before the simulator touches it, so NaN never reaches the UI.
   * Valid cards pass through unchanged, so modeled results are identical.
   */
  function sanitizeCard(card) {
    return {
      ...card,
      ease: Math.max(SM2.MIN_EASE, finiteOr(card.ease, SM2.DEFAULT_EASE)),
      interval: Math.max(0, finiteOr(card.interval, 0)),
      repetitions: Math.max(0, finiteOr(card.repetitions, 0)),
      nextReview: finiteOr(card.nextReview, 0),
      lastReview: typeof card.lastReview === 'number' && Number.isFinite(card.lastReview) ? card.lastReview : null,
      lapses: Math.max(0, finiteOr(card.lapses, 0)),
    };
  }

  /** Modeled recall chance of one card at a time. A card never studied is 0. */
  function recallAt(card, time) {
    if (card.lastReview === null || card.lastReview === undefined) return 0;
    const rawElapsed = (time - card.lastReview) / DAY_MS;
    const S = SM2.stabilityDays(card);
    // Guard non-finite card fields so a corrupt card models as zero recall
    // instead of propagating NaN into every retention figure.
    if (!Number.isFinite(rawElapsed) || !Number.isFinite(S) || S <= 0) return 0;
    const elapsed = Math.max(0, rawElapsed);
    return Math.exp(-elapsed / S);
  }

  /** Mean modeled recall chance over the deck, 0 to 1. */
  function deckRetention(cards, time) {
    if (cards.length === 0) return 0;
    return cards.reduce((sum, c) => sum + recallAt(c, time), 0) / cards.length;
  }

  /**
   * Plays one plan forward. Reviews happen on days 0 to horizon - 1 and the exam
   * is on day horizon, before any review.
   * studiesOn(day) says whether the student studies that day.
   */
  function simulatePlan(cards, now, horizon, studiesOn) {
    if (!Number.isInteger(horizon) || horizon < 1) throw new Error('Exam countdown must be a whole number of days');
    const n = cards.length;
    let deck = cards.map((c) => sanitizeCard(c));
    const missTotal = deck.map((c, i) => (i + 0.5) / n);
    const days = [];
    const points = [];

    for (let day = 0; day < horizon; day++) {
      const time = now + day * DAY_MS;
      const before = deckRetention(deck, time);
      const due = new Set(SM2.dueCards(deck, time).map((c) => c.id));
      const studied = studiesOn(day);
      const nextIntervals = {};
      let missed = 0;
      let firstStudies = 0;

      if (studied) {
        deck = deck.map((card, i) => {
          if (!due.has(card.id)) return card;
          let grade = PASS_GRADE;
          if (card.lastReview !== null && card.lastReview !== undefined) {
            missTotal[i] += 1 - recallAt(card, time);
            if (missTotal[i] >= 1 - 1e-9) {
              missTotal[i] -= 1;
              grade = LAPSE_GRADE;
              missed++;
            }
          } else {
            firstStudies++;
          }
          const next = SM2.review(card, grade, time);
          nextIntervals[next.interval] = (nextIntervals[next.interval] || 0) + 1;
          return next;
        });
      }

      const reviewed = studied ? due.size : 0;
      const after = deckRetention(deck, time);
      days.push({ day, due: due.size, reviewed, firstStudies, missed, recalled: reviewed - firstStudies - missed, before, after, nextIntervals });

      if (day > 0) points.push({ t: day, r: before });
      if (day === 0 || reviewed > 0) points.push({ t: day, r: after });
      for (let k = 1; k < SAMPLES_PER_DAY; k++) {
        const t = day + k / SAMPLES_PER_DAY;
        points.push({ t, r: deckRetention(deck, now + t * DAY_MS) });
      }
    }

    const examRetention = deckRetention(deck, now + horizon * DAY_MS);
    points.push({ t: horizon, r: examRetention });

    const peak = days.reduce((best, d) => (d.reviewed > best.reviewed ? d : best), days[0]);
    return {
      horizon,
      days,
      points,
      examRetention,
      weekAfterRetention: deckRetention(deck, now + (horizon + 7) * DAY_MS),
      lowestRetention: Math.min(...days.slice(1).map((d) => d.before), examRetention),
      totalReviews: days.reduce((sum, d) => sum + d.reviewed, 0),
      studyDays: days.filter((d) => d.reviewed > 0).length,
      peakLoad: peak.reviewed,
      peakDay: peak.day,
      cards: deck,
    };
  }

  /**
   * The missed streak starts on the first day after today that has cards due,
   * moved earlier when needed so that all of it falls before the exam. The gap
   * is clamped so it never extends past the exam day: reviews happen on days
   * 0 to horizon - 1, so the last skippable study day is horizon - 1. For very
   * short horizons the gap shrinks to fit instead of running past the exam.
   */
  function computeGap(onTime) {
    const horizon = onTime.horizon;
    const firstDue = onTime.days.find((d) => d.day > 0 && d.reviewed > 0);
    const latestStart = horizon - GAP_DAYS;
    let start = Math.max(1, Math.min(firstDue ? firstDue.day : 1, latestStart));
    let end = Math.min(start + GAP_DAYS - 1, horizon - 1);
    if (end < start) start = Math.max(0, end);
    return { start: Math.max(0, start), end: Math.max(0, end) };
  }

  /** All the plans the simulator shows, from the same cards and the same model. */
  function compareStudyPlans(cards, now, horizon) {
    const spaced = simulatePlan(cards, now, horizon, () => true);
    const gap = computeGap(spaced);
    return {
      horizon,
      cardCount: cards.length,
      gap,
      singlePass: simulatePlan(cards, now, horizon, (day) => day === 0),
      nightBefore: simulatePlan(cards, now, horizon, (day) => day === horizon - 1),
      spaced,
      missedStreak: simulatePlan(cards, now, horizon, (day) => day < gap.start || day > gap.end),
    };
  }

  const ExamSim = { HORIZONS, GAP_DAYS, PASS_GRADE, LAPSE_GRADE, recallAt, deckRetention, simulatePlan, compareStudyPlans };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = ExamSim;
  } else {
    global.StudyLens.examSim = ExamSim;
  }
})(typeof window !== 'undefined' ? window : globalThis);
