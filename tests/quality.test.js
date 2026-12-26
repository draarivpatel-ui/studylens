'use strict';

// Regression tests for question quality, checked on every built-in topic. The
// leak and option checks here are written separately from the generator's own
// checkQuestion(), so a bug in that function cannot hide itself.

const { test, describe } = require('node:test');
const assert = require('node:assert');
const NLP = require('../src/nlp.js');
const Quiz = require('../src/quiz.js');
const ML = require('../src/ml-classifier.js');
const { getPreset, listPresets } = require('../src/presets.js');

const LEVELS = ['recall', 'comprehension', 'application', 'errorSpotting'];
// Passages the extraction rules were not written for: a student can paste anything.
const PASTED = require('./fixtures.json');
const PRESETS = listPresets().map((p) => ({ id: p.id, text: getPreset(p.id).text }));
const words = (s) => (s.toLowerCase().match(/[a-z0-9]+/g) || []);
const singular = (w) => w.replace(/ies$/, 'y').replace(/([^su])s$/, '$1');
const contentWords = (s) => words(s).filter((w) => w.length > 2 && !NLP.STOPWORDS.has(w)).map(singular);

const PASSAGES = [...PRESETS, ...Object.entries(PASTED).map(([id, text]) => ({ id: 'pasted ' + id, text }))];

for (const { id, text } of PASSAGES) {
  describe('Quiz quality: ' + id, () => {
    const model = ML.trainDistractorModel(text, NLP.extractKeyTerms(text, 30)); // shared to save time
    for (const perLevel of [3, 6]) {
      const quiz = Quiz.generateBloomQuiz(text, { perLevel, model });
      const all = LEVELS.flatMap((l) => quiz[l]);
      const label = ' (perLevel ' + perLevel + ')';

      test('no prompt shows its answer' + label, () => {
        for (const q of all) {
          const shown = words(q.question + ' ' + q.prompt).join(' ');
          assert.ok(!(' ' + shown + ' ').includes(' ' + words(q.answer).join(' ') + ' '), q.question + ' / ' + q.answer);
          const answerWords = contentWords(q.answer);
          if (answerWords.length <= 3) {
            const seen = new Set(contentWords(q.question + ' ' + q.prompt));
            for (const w of answerWords) assert.ok(!seen.has(w), '"' + w + '" leaks in: ' + q.prompt);
          }
        }
      });

      test('every question has exactly 4 different options and one is right' + label, () => {
        for (const q of all) {
          assert.strictEqual(q.options.length, 4, q.question);
          const distinct = new Set(q.options.map((o) => words(o).map(singular).join(' ')));
          assert.strictEqual(distinct.size, 4, q.options.join(' | '));
          assert.strictEqual(q.options.filter((o) => o === q.answer).length, 1);
          assert.strictEqual(q.distractors.length, 3);
          assert.ok(!q.distractors.includes(q.answer));
        }
      });

      test('no prompt is asked twice' + label, () => {
        const prompts = all.map((q) => q.question + '|' + q.prompt);
        assert.strictEqual(new Set(prompts).size, prompts.length);
      });

      test('zero multi-blank cloze questions' + label, () => {
        for (const q of all) {
          const blanks = ((q.question + ' ' + q.prompt).match(/_____/g) || []).length;
          assert.ok(blanks <= 1, 'multi-blank question (' + blanks + '): ' + q.prompt);
        }
      });
    }

    const quiz = Quiz.generateBloomQuiz(text, { perLevel: 3, model });

    test('all four levels are full', () => {
      for (const level of LEVELS) assert.strictEqual(quiz[level].length, 3, level);
    });

    test('recall questions use different sentences and different answers', () => {
      assert.strictEqual(new Set(quiz.recall.map((q) => q.sentenceIndex)).size, 3);
      assert.strictEqual(new Set(quiz.recall.map((q) => q.answer)).size, 3);
      assert.strictEqual(new Set(quiz.recall.map((q) => q.prompt)).size, 3);
    });

    test('the right description never names its own subject', () => {
      for (const q of quiz.comprehension) {
        const subject = q.question.match(/"([^"]+)"/)[1];
        assert.strictEqual(NLP.findPhrase(q.answer, subject).length, 0, q.answer);
      }
    });

    test('error-spotting notes differ from the passage by the swapped term', () => {
      for (const q of quiz.errorSpotting) {
        assert.ok(!text.includes(q.prompt), 'note was not changed');
        assert.ok(NLP.findPhrase(q.prompt, q.wrongTerm).length > 0);
        assert.ok(!q.options.includes(q.wrongTerm), 'the wrong term cannot also be an option');
        assert.strictEqual(q.correctTerm, q.answer);
      }
    });

    test('flashcards reach from the start of the text to the end', () => {
      const cards = Quiz.generateClozeCards(text, 20);
      const total = NLP.splitSentences(text).length;
      assert.strictEqual(cards.length, 20);
      assert.ok(new Set(cards.map((c) => c.index)).size >= Math.min(20, total) - 1, 'every sentence gets a card before any gets a second');
      assert.ok(cards[0].index <= 1);
      assert.ok(cards[19].index >= total - 2);
      assert.strictEqual(new Set(cards.map((c) => c.id)).size, 20);
    });

    test('no flashcard front shows its answer in any form and every card has exactly one exact-surface blank', () => {
      for (const c of Quiz.generateClozeCards(text, 60)) {
        const blanks = (c.front.match(/_____/g) || []).length;
        assert.strictEqual(blanks, 1, 'expected 1 blank, got ' + blanks + ' in ' + c.front);
        const hits = NLP.findPhrase(c.sentence, c.term);
        assert.strictEqual(hits.length, 1, 'expected 1 surface match for ' + c.term);
        assert.strictEqual(c.sentence.slice(hits[0].start, hits[0].end).toLowerCase(), c.term.toLowerCase());
        const seen = new Set(contentWords(c.front));
        for (const w of contentWords(c.back)) assert.ok(!seen.has(w), c.back + ' in ' + c.front);
      }
    });
  });
}

describe('Quiz on short or odd text', () => {
  const inputs = ['', 'Hello.', 'The cat sat. The dog ran.', 'Photosynthesis is the process by which plants convert sunlight into energy.',
    'constructor __proto__ toString is the valueOf. The constructor makes the prototype.'];
  test('drops questions instead of showing broken ones', () => {
    for (const text of inputs) {
      const quiz = Quiz.generateBloomQuiz(text);
      for (const q of LEVELS.flatMap((l) => quiz[l])) assert.strictEqual(q.options.length, 4);
    }
    assert.deepStrictEqual(Quiz.generateBloomQuiz('Hello.').recall, []);
  });

  test('a card is never a blank with nothing around it', () => {
    assert.deepStrictEqual(Quiz.generateClozeCards('Hello.'), []);
  });
});

describe('matchNumber', () => {
  test('options agree with the subject, in both directions', () => {
    assert.strictEqual(Quiz.matchNumber('is a wave', true), 'are a wave');
    assert.strictEqual(Quiz.matchNumber('are waves', false), 'is waves');
    assert.strictEqual(Quiz.matchNumber('carries heat', true), 'carry heat');
    assert.strictEqual(Quiz.matchNumber('carry heat', false), 'carries heat');
    assert.strictEqual(Quiz.matchNumber('release stress', false), 'releases stress');
    assert.strictEqual(Quiz.matchNumber('passes through', true), 'pass through');
    assert.strictEqual(Quiz.matchNumber('formed early', true), 'formed early');
  });
});

describe('checkQuestion', () => {
  const good = { question: 'Which term?', prompt: 'It splits glucose.', answer: 'Glycolysis', options: ['Glycolysis', 'Oxygen', 'Water', 'Light'] };
  test('accepts a good question', () => assert.deepStrictEqual(Quiz.checkQuestion(good), []));
  test('rejects a leaked answer, also as a plural', () => {
    assert.strictEqual(Quiz.checkQuestion({ ...good, prompt: 'Define: glycolysis' }).length, 1);
    assert.ok(Quiz.answerLeaks('Molecule', 'Two molecules join.'));
  });
  test('rejects one option, repeated options and a missing answer', () => {
    assert.ok(Quiz.checkQuestion({ ...good, options: ['Glycolysis'] }).length > 0);
    assert.ok(Quiz.checkQuestion({ ...good, options: ['Glycolysis', 'Cell', 'Cells', 'Light'] }).length > 0);
    assert.ok(Quiz.checkQuestion({ ...good, options: ['Heat', 'Oxygen', 'Water', 'Light'] }).length > 0);
  });
  test('rejects multi-blank prompts and mismatched surface forms', () => {
    assert.ok(Quiz.checkQuestion({
      ...good,
      prompt: 'One _____ yields two _____ of pyruvate.',
      answer: 'Molecule',
      options: ['Molecule', 'Oxygen', 'Water', 'Light'],
    }).length > 0);
    assert.ok(Quiz.checkQuestion({
      ...good,
      prompt: 'The reaction yields two _____ of pyruvate.',
      answer: 'Molecule',
      options: ['Molecule', 'Oxygen', 'Water', 'Light'],
      explanation: 'From the passage: "The reaction yields two molecules of pyruvate."',
    }).length > 0);
    assert.strictEqual(Quiz.makeCloze('One molecule yields two molecules of pyruvate.', 'molecule'), null);
    assert.strictEqual(Quiz.makeCloze('The reaction yields two molecules of pyruvate.', 'molecule'), null);
    assert.strictEqual(Quiz.makeCloze('The reaction yields one molecule of pyruvate.', 'molecule'), 'The reaction yields one _____ of pyruvate.');
  });
});

describe('Cause and effect direction', () => {
  const one = (s) => {
    const r = NLP.extractCausalRelations(s);
    assert.strictEqual(r.length, 1, s);
    return [r[0].cause, r[0].effect];
  };
  const none = (s) => assert.deepStrictEqual(NLP.extractCausalRelations(s), [], s);

  test('"X because Y": Y is the cause', () => {
    assert.deepStrictEqual(one('The plant wilted because it lacked water.'), ['it lacked water', 'The plant wilted']);
  });
  test('"Because Y, X": Y is the cause', () => {
    assert.deepStrictEqual(one('Because it rained, the ground was wet.'), ['it rained', 'the ground was wet']);
  });
  test('"X due to Y": Y is the cause', () => {
    assert.deepStrictEqual(one('The delay was due to heavy traffic.'), ['heavy traffic', 'The delay']);
  });
  test('"X as a result of Y": Y is the cause', () => {
    assert.deepStrictEqual(one('The bridge failed as a result of metal fatigue.'), ['metal fatigue', 'The bridge failed']);
  });
  test('"Y, therefore X", "Y leads to X" and "Y causes X": Y is the cause', () => {
    assert.deepStrictEqual(one('It was raining, therefore the ground was wet.'), ['It was raining', 'the ground was wet']);
    assert.deepStrictEqual(one('Friction leads to heat generation.'), ['Friction', 'heat generation']);
    assert.deepStrictEqual(one('Smoking causes lung disease.'), ['Smoking', 'lung disease']);
    assert.deepStrictEqual(one('Drought results in crop failure.'), ['Drought', 'crop failure']);
  });
  test('the nouns "causes" and "results" are not verbs', () => {
    none('The underlying causes stretched back decades.');
    none('Historians often summarize the long-term causes with an acronym.');
    none('Deep networks have achieved breakthrough results in image recognition.');
    none('The main causes of the war were complex.');
  });
  test('"due to" inside a name is not a relation', () => {
    none('The acceleration due to gravity is approximately 9.8 meters per second squared downward.');
  });
  test('connectives inside longer words are ignored', () => {
    none('The enthusiast arrived early.');
    none('Residue tourism grew.');
  });

  // Every relation in the built-in topics, read by hand.
  const expected = {
    'cellular-respiration': [
      ['each glucose yields two pyruvate molecules', 'the cycle turns twice per glucose molecule'],
      ['As electrons move down the chain, protons are pumped into the intermembrane space', 'an electrochemical gradient'],
      ['it only relies on glycolysis', 'Fermentation yields far less ATP than aerobic respiration'],
      ['proton leakage and transport costs', 'actual yields are closer to 30 to 32'],
    ],
    'neural-networks': [['it mitigates the vanishing gradient problem', 'ReLU has become the default for deep networks']],
    'wwi-causes': [
      ['General staffs developed elaborate mobilization plans that required rapid deployment', 'war more likely once a crisis began'],
      ['Germany invaded Belgium as part of the Schlieffen Plan', 'Britain to declare war on Germany on August 4'],
    ],
    kinematics: [
      ['no horizontal force acts on the projectile (ignoring air resistance)', 'The horizontal component of velocity remains constant'],
      ['gravitational acceleration', 'The vertical component changes'],
    ],
  };
  for (const { id, text } of PRESETS) {
    test('exact causes and effects in ' + id, () => {
      assert.deepStrictEqual(NLP.extractCausalRelations(text).map((r) => [r.cause, r.effect]), expected[id]);
    });
  }
});

describe('Concept merging', () => {
  test('stem folds plurals', () => {
    const pairs = { molecules: 'molecule', velocities: 'velocity', navies: 'navy', processes: 'process', boxes: 'box', ideas: 'idea', hypotheses: 'hypothesis' };
    for (const [plural, single] of Object.entries(pairs)) assert.strictEqual(NLP.stem(plural), single);
  });
  test('stem leaves singular words that end in s alone', () => {
    for (const w of ['glycolysis', 'loss', 'bias', 'process', 'mass', 'physics', 'series', 'nucleus', 'gas']) assert.strictEqual(NLP.stem(w), w);
  });
  test('singular and plural become one concept with both spellings listed', () => {
    const hits = NLP.extractKeyTerms(getPreset('cellular-respiration').text, 60).filter((k) => /^molecules?$/.test(k.term));
    assert.strictEqual(hits.length, 1);
    assert.deepStrictEqual(hits[0].variants, ['molecule', 'molecules']);
  });
  test('no topic lists the same stem twice', () => {
    for (const { id, text } of PRESETS) {
      const keys = NLP.extractKeyTerms(text, 100).map((k) => NLP.conceptKey(k.term));
      assert.strictEqual(new Set(keys).size, keys.length, id);
    }
  });
  test('words that always travel together are one concept, with their real casing', () => {
    const labels = (id) => NLP.extractKeyTerms(getPreset(id).text, 12).map((k) => k.label);
    assert.ok(labels('wwi-causes').includes('Austria-Hungary'));
    assert.ok(!labels('wwi-causes').includes('Hungary'));
    assert.ok(labels('cellular-respiration').includes('Krebs cycle'));
    assert.ok(labels('cellular-respiration').includes('ATP'));
  });
});

describe('Definition terms', () => {
  const terms = (s) => NLP.extractDefinitions(s).map((d) => d.term);
  test('pronoun-led and pointing phrases are not terms', () => {
    for (const s of ['These weights are the values that change.', 'This process is a key step.', 'It is a cell.', 'They are the enzymes.', 'When oxygen is a gas it spreads.']) {
      assert.deepStrictEqual(terms(s), [], s);
    }
  });
  test('the term stops at the first verb', () => {
    assert.deepStrictEqual(terms('Kinematics is the branch of physics that describes motion.'), ['Kinematics']);
    assert.deepStrictEqual(terms('Speed is the magnitude of velocity and is a scalar.'), ['Speed']);
  });
  test('passives and plain adjectives are not definitions', () => {
    assert.deepStrictEqual(terms('Pyruvate is converted into acetyl-CoA.'), []);
    assert.deepStrictEqual(terms('The efficiency of respiration is remarkable.'), []);
  });
  test('exact terms in every topic', () => {
    const found = Object.fromEntries(PRESETS.map(({ id, text }) => [id, terms(text)]));
    assert.deepStrictEqual(found, {
      'cellular-respiration': ['Cellular respiration'],
      'neural-networks': ['neural network', 'bias-variance tradeoff'],
      'wwi-causes': ['Militarism'],
      kinematics: ['Kinematics', 'Displacement', 'Distance', 'Velocity', 'Speed', 'Acceleration', 'Free fall'],
    });
  });
});
