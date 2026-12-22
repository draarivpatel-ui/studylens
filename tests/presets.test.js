'use strict';

const { test, describe } = require('node:test');
const assert = require('node:assert');
const { PRESETS, listPresets, getPreset } = require('../src/presets.js');

// ---------------------------------------------------------------------------
// Presets tests
// ---------------------------------------------------------------------------

describe('PRESETS', () => {
  test('contains exactly 4 presets', () => {
    assert.strictEqual(Object.keys(PRESETS).length, 4);
  });

  test('contains the four required preset ids', () => {
    assert.ok(PRESETS['cellular-respiration']);
    assert.ok(PRESETS['neural-networks']);
    assert.ok(PRESETS['wwi-causes']);
    assert.ok(PRESETS['kinematics']);
  });

  test('each preset has id, title, subject, description, text', () => {
    for (const [key, preset] of Object.entries(PRESETS)) {
      assert.ok(preset.id, key + ' missing id');
      assert.ok(preset.title, key + ' missing title');
      assert.ok(preset.subject, key + ' missing subject');
      assert.ok(preset.description, key + ' missing description');
      assert.ok(preset.text, key + ' missing text');
    }
  });

  test('preset id matches its key', () => {
    for (const [key, preset] of Object.entries(PRESETS)) {
      assert.strictEqual(preset.id, key);
    }
  });

  test('each preset text is substantial (>500 chars)', () => {
    for (const [key, preset] of Object.entries(PRESETS)) {
      assert.ok(preset.text.length > 500, key + ' text too short: ' + preset.text.length);
    }
  });

  test('each preset text has multiple sentences', () => {
    for (const [key, preset] of Object.entries(PRESETS)) {
      const sentenceCount = (preset.text.match(/[.!?]\s+[A-Z]/g) || []).length + 1;
      assert.ok(sentenceCount >= 5, key + ' has too few sentences: ' + sentenceCount);
    }
  });

  test('cellular respiration preset covers key biology terms', () => {
    const text = PRESETS['cellular-respiration'].text.toLowerCase();
    assert.ok(text.includes('glucose'));
    assert.ok(text.includes('atp'));
    assert.ok(text.includes('glycolysis'));
    assert.ok(text.includes('krebs'));
    assert.ok(text.includes('mitochondria'));
  });

  test('neural networks preset covers key CS terms', () => {
    const text = PRESETS['neural-networks'].text.toLowerCase();
    assert.ok(text.includes('neuron'));
    assert.ok(text.includes('weight'));
    assert.ok(text.includes('backpropagation'));
    assert.ok(text.includes('gradient'));
    assert.ok(text.includes('activation'));
  });

  test('wwi causes preset covers key history terms', () => {
    const text = PRESETS['wwi-causes'].text.toLowerCase();
    assert.ok(text.includes('militarism'));
    assert.ok(text.includes('alliance'));
    assert.ok(text.includes('imperialism'));
    assert.ok(text.includes('nationalism'));
    assert.ok(text.includes('franz ferdinand'));
  });

  test('kinematics preset covers key physics terms', () => {
    const text = PRESETS['kinematics'].text.toLowerCase();
    assert.ok(text.includes('velocity'));
    assert.ok(text.includes('acceleration'));
    assert.ok(text.includes('displacement'));
    assert.ok(text.includes('projectile'));
    assert.ok(text.includes('gravity'));
  });

  test('subjects span STEM and History', () => {
    const subjects = Object.values(PRESETS).map((p) => p.subject);
    assert.ok(subjects.includes('Biology'));
    assert.ok(subjects.includes('Computer Science'));
    assert.ok(subjects.includes('History'));
    assert.ok(subjects.includes('Physics'));
  });
});

// ---------------------------------------------------------------------------
// listPresets tests
// ---------------------------------------------------------------------------

describe('listPresets', () => {
  test('returns array of 4 items', () => {
    const list = listPresets();
    assert.strictEqual(list.length, 4);
  });

  test('each item has id, title, subject, description', () => {
    for (const item of listPresets()) {
      assert.ok(item.id);
      assert.ok(item.title);
      assert.ok(item.subject);
      assert.ok(item.description);
    }
  });

  test('does not include full text (metadata only)', () => {
    for (const item of listPresets()) {
      assert.ok(!item.hasOwnProperty('text'));
    }
  });

  test('is deterministic', () => {
    assert.deepStrictEqual(listPresets(), listPresets());
  });
});

// ---------------------------------------------------------------------------
// getPreset tests
// ---------------------------------------------------------------------------

describe('getPreset', () => {
  test('returns the correct preset by id', () => {
    const preset = getPreset('kinematics');
    assert.strictEqual(preset.id, 'kinematics');
    assert.strictEqual(preset.subject, 'Physics');
  });

  test('returns undefined for unknown id', () => {
    assert.strictEqual(getPreset('nonexistent'), undefined);
  });

  test('returns the full text', () => {
    const preset = getPreset('cellular-respiration');
    assert.ok(preset.text.length > 500);
  });

  test('returns the same object reference (no copy)', () => {
    const a = getPreset('kinematics');
    const b = getPreset('kinematics');
    assert.strictEqual(a, b);
  });
});
