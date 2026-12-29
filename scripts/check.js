#!/usr/bin/env node
/**
 * StudyLens AI - Project Check Script
 * Validates: (1) JS syntax of all source files, (2) zero external runtime
 * URLs in shipped files, (3) .nojekyll exists and is 0 bytes, (4) required
 * files exist, (5) release rules: no unseeded randomness, no local paths, no
 * long dashes in the docs, one version number across the page and worker.
 * Exit code 0 = all checks pass. Exit code 1 = at least one failure.
 */

'use strict';

const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const ROOT = path.join(__dirname, '..');

let failures = 0;
let passes = 0;

function pass(msg) {
  passes++;
  console.log('  PASS  ' + msg);
}

function fail(msg) {
  failures++;
  console.log('  FAIL  ' + msg);
}

function section(name) {
  console.log('\n== ' + name + ' ==');
}

// ---------------------------------------------------------------------------
// Check 1: JavaScript syntax
// ---------------------------------------------------------------------------

section('Syntax Check');

const jsFiles = [
  'src/nlp.js',
  'src/ml-classifier.js',
  'src/storage.js',
  'src/sm2.js',
  'src/exam-sim.js',
  'src/export.js',
  'src/presets.js',
  'src/quiz.js',
  'app.js',
  'sw.js',
  'scripts/check.js',
];

for (const rel of jsFiles) {
  const full = path.join(ROOT, rel);
  if (!fs.existsSync(full)) {
    fail(rel + ' does not exist');
    continue;
  }
  try {
    execSync(`node --check "${full}"`, { stdio: 'pipe' });
    pass(rel + ' syntax OK');
  } catch (e) {
    fail(rel + ' syntax error: ' + e.stderr?.toString().trim() || e.message);
  }
}

// Also check test files
const testsDir = path.join(ROOT, 'tests');
if (fs.existsSync(testsDir)) {
  const testFiles = fs.readdirSync(testsDir).filter((f) => f.endsWith('.js'));
  for (const f of testFiles) {
    const full = path.join(testsDir, f);
    try {
      execSync(`node --check "${full}"`, { stdio: 'pipe' });
      pass('tests/' + f + ' syntax OK');
    } catch (e) {
      fail('tests/' + f + ' syntax error');
    }
  }
}

// ---------------------------------------------------------------------------
// Check 2: Zero external runtime URLs
// ---------------------------------------------------------------------------

section('Zero External Runtime URLs');

// Files shipped to the browser (runtime files)
const runtimeFiles = [
  'index.html',
  'styles.css',
  'app.js',
  'sw.js',
  'src/nlp.js',
  'src/ml-classifier.js',
  'src/storage.js',
  'src/sm2.js',
  'src/exam-sim.js',
  'src/export.js',
  'src/presets.js',
  'src/quiz.js',
];

// Patterns that indicate external runtime dependencies
const externalPatterns = [
  { pattern: /https?:\/\/(?!www\.w3\.org|localhost|127\.0\.0\.1)/gi, name: 'HTTP(S) URL' },
  { pattern: /cdn\./gi, name: 'CDN reference' },
  { pattern: /unpkg\./gi, name: 'unpkg reference' },
  { pattern: /jsdelivr\./gi, name: 'jsDelivr reference' },
  { pattern: /cdnjs\./gi, name: 'cdnjs reference' },
  { pattern: /googleapis\./gi, name: 'Google APIs reference' },
  { pattern: /fonts\.g/gi, name: 'Google Fonts reference' },
  { pattern: /@import\s+url\(['"]?https?:/gi, name: 'CSS @import of external URL' },
  { pattern: /<script[^>]+src=['"]https?:/gi, name: 'External script tag' },
  { pattern: /<link[^>]+href=['"]https?:/gi, name: 'External link tag' },
  { pattern: /fetch\(['"]https?:/gi, name: 'External fetch call' },
  { pattern: /XMLHttpRequest/gi, name: 'XMLHttpRequest usage' },
];

// Allowed URL patterns (SVG namespaces, localhost dev, documentation links in comments)
const allowedUrls = [
  'http://www.w3.org/2000/svg',       // SVG namespace (not a network request)
  'http://www.w3.org/1999/xhtml',     // XHTML namespace
  'http://localhost',                  // Local development
  'https://localhost',                 // Local development
  'https://teens-in-ai.devpost.com',  // Documentation reference (in docs only)
  'https://aariv.xyz/studylens/',     // Live URL (in docs only)
  'https://github.com/draarivpatel-ui/studylens', // Repo URL (in docs only)
];

for (const rel of runtimeFiles) {
  const full = path.join(ROOT, rel);
  if (!fs.existsSync(full)) {
    fail(rel + ' does not exist');
    continue;
  }

  const content = fs.readFileSync(full, 'utf8');
  const lines = content.split('\n');
  let fileClean = true;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    // Skip comment-only lines for URL checks (documentation references are fine)
    const trimmed = line.trim();
    const isComment = trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*');

    for (const { pattern, name } of externalPatterns) {
      // Reset regex lastIndex for global patterns
      pattern.lastIndex = 0;
      const matches = line.match(pattern);
      if (matches) {
        for (const m of matches) {
          // Check if this match is an allowed URL
          const isAllowed = allowedUrls.some((allowed) => m.includes(allowed) || line.includes(allowed));
          // SVG namespace references in JS are not network requests
          const isSvgNs = m.includes('w3.org');
          // Comment lines with URLs are documentation, not runtime loads
          if (!isAllowed && !isSvgNs && !isComment) {
            fail(rel + ':' + (i + 1) + ' contains ' + name + ': ' + m.trim());
            fileClean = false;
          }
        }
      }
    }
  }

  if (fileClean) {
    pass(rel + ' has zero external runtime URLs');
  }
}

// ---------------------------------------------------------------------------
// Check 3: .nojekyll exists and is 0 bytes
// ---------------------------------------------------------------------------

section('.nojekyll Check');

const nojekyllPath = path.join(ROOT, '.nojekyll');
if (!fs.existsSync(nojekyllPath)) {
  fail('.nojekyll does not exist');
} else {
  const stat = fs.statSync(nojekyllPath);
  if (stat.size === 0) {
    pass('.nojekyll exists and is 0 bytes');
  } else {
    fail('.nojekyll exists but is ' + stat.size + ' bytes (expected 0)');
  }
}

// ---------------------------------------------------------------------------
// Check 4: Required files exist
// ---------------------------------------------------------------------------

section('Required Files');

const requiredFiles = [
  'index.html',
  'styles.css',
  'app.js',
  'sw.js',
  'package.json',
  'README.md',
  'DEVPOST_SUBMISSION_PACK.md',
  '.nojekyll',
  'LICENSE',
  'src/nlp.js',
  'src/ml-classifier.js',
  'src/storage.js',
  'src/sm2.js',
  'src/exam-sim.js',
  'src/export.js',
  'src/presets.js',
  'src/quiz.js',
];

for (const rel of requiredFiles) {
  const full = path.join(ROOT, rel);
  if (fs.existsSync(full)) {
    pass(rel + ' exists');
  } else {
    fail(rel + ' is missing');
  }
}

// ---------------------------------------------------------------------------
// Check 5: Release rules
// ---------------------------------------------------------------------------

section('Release Rules');

const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const expect = (ok, good, bad) => (ok ? pass(good) : fail(bad));

const randomUse = runtimeFiles.filter((f) => /Math\s*\.\s*random/.test(read(f)));
expect(randomUse.length === 0, 'no unseeded randomness in runtime files', 'unseeded randomness in ' + randomUse.join(', '));

// The pattern is split so this file does not match itself.
const localPath = new RegExp('/' + 'Users/');
const everyFile = [...new Set([
  ...requiredFiles,
  'scripts/check.js',
  ...fs.readdirSync(testsDir).map((f) => 'tests/' + f),
])];
const withPaths = everyFile.filter((f) => localPath.test(read(f)));
expect(withPaths.length === 0, 'no local paths in ' + everyFile.length + ' project files', 'local path in ' + withPaths.join(', '));

for (const doc of ['README.md', 'DEVPOST_SUBMISSION_PACK.md']) {
  expect(!/[\u2013\u2014]/.test(read(doc)), doc + ' has no en or em dashes', doc + ' has an en or em dash');
}

const swVersion = (read('sw.js').match(/const VERSION = '(\d+)'/) || [])[1];
const pageVersions = [...new Set([...read('index.html').matchAll(/\?v=(\d+)"/g)].map((m) => m[1]))];
expect(
  swVersion !== undefined && pageVersions.length === 1 && pageVersions[0] === swVersion,
  'index.html and sw.js share version ' + swVersion,
  'version mismatch: sw.js ' + swVersion + ', index.html ' + pageVersions.join(', ')
);

// ---------------------------------------------------------------------------
// Summary
// ---------------------------------------------------------------------------

console.log('\n' + '='.repeat(50));
console.log('Checks passed: ' + passes);
console.log('Checks failed: ' + failures);
console.log('='.repeat(50));

if (failures > 0) {
  console.log('\nRESULT: FAILED');
  process.exit(1);
} else {
  console.log('\nRESULT: ALL CHECKS PASSED');
  process.exit(0);
}
