'use strict';

// Checks on the files the browser loads: service worker, markup and colours.

const { test, describe } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const html = read('index.html');
const css = read('styles.css');
const app = read('app.js');

const vars = (block) => Object.fromEntries([...block.matchAll(/--([a-z-]+):\s*(#[0-9a-f]{6})/g)].map((m) => [m[1], m[2]]));
const luminance = (hex) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a, b) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

function loadWorker(cacheNames) {
  const handlers = {};
  const names = new Set(cacheNames);
  const added = [];
  const stored = new Map();
  const cache = {
    addAll: async (reqs) => { added.push(...reqs.map((r) => r.url)); },
    match: async (req) => stored.get(typeof req === 'string' ? req : req.url),
    put: async (req, res) => { stored.set(req.url, res); },
  };
  const self = {
    addEventListener: (type, fn) => { handlers[type] = fn; },
    skipWaiting() {},
    clients: { claim: async () => {} },
    location: { origin: 'https://site.test' },
  };
  const net = { fail: false, calls: [] };
  vm.runInNewContext(read('sw.js'), {
    self,
    URL,
    Promise,
    Request: class { constructor(url) { this.url = url; } },
    fetch: async (req) => {
      net.calls.push(req.url);
      if (net.fail) throw new Error('offline');
      return { ok: true, from: 'network', clone() { return { ok: true, from: 'cache' }; } };
    },
    caches: { open: async (n) => { names.add(n); return cache; }, keys: async () => [...names], delete: async (n) => names.delete(n) },
  });
  const fire = async (type, extra) => {
    const waits = [];
    let response;
    handlers[type]({ waitUntil: (p) => waits.push(p), respondWith: (p) => { response = p; }, ...extra });
    const result = await response;
    await Promise.all(waits);
    return result;
  };
  return { names, added, stored, net, fire };
}

const swSource = read('sw.js');
const swVersion = (swSource.match(/const VERSION = '(\d+)'/) || [])[1];

describe('Service worker', () => {
  test('activation deletes old StudyLens caches and leaves other apps alone', async () => {
    const current = 'studylens-v' + swVersion;
    const w = loadWorker(['studylens-v1', 'studylens-v2', current, 'other-app-v3', 'my-studylens-notes']);
    await w.fire('activate');
    assert.deepStrictEqual([...w.names].sort(), ['my-studylens-notes', 'other-app-v3', current].sort());
  });

  test('precaches every file index.html loads, with the same version', async () => {
    const w = loadWorker([]);
    await w.fire('install');
    const loaded = [...html.matchAll(/(?:src|href)="((?:src\/|app|styles)[^"]+)"/g)].map((m) => './' + m[1]);
    assert.strictEqual(loaded.length, 10);
    assert.deepStrictEqual([...w.added].sort(), ['./', './index.html', ...loaded].sort());
  });

  test('pages come from the network first and from the cache when offline', async () => {
    const w = loadWorker([]);
    const request = { method: 'GET', mode: 'navigate', url: 'https://site.test/studylens/' };
    assert.strictEqual((await w.fire('fetch', { request })).from, 'network');
    w.net.fail = true;
    assert.strictEqual((await w.fire('fetch', { request })).from, 'cache');
  });

  test('assets come from the cache once stored', async () => {
    const w = loadWorker([]);
    const request = { method: 'GET', mode: 'no-cors', url: 'https://site.test/studylens/app.js?v=' + swVersion };
    await w.fire('fetch', { request });
    assert.strictEqual((await w.fire('fetch', { request })).from, 'cache');
    assert.strictEqual(w.net.calls.length, 1);
  });

  test('other origins and non-GET requests are left alone', async () => {
    const w = loadWorker([]);
    assert.strictEqual(await w.fire('fetch', { request: { method: 'GET', url: 'https://else.test/x' } }), undefined);
    assert.strictEqual(await w.fire('fetch', { request: { method: 'POST', url: 'https://site.test/x' } }), undefined);
  });

  test('the cache is studylens-v17 and matches the ?v= version in index.html', async () => {
    assert.strictEqual(swVersion, '17');
    const w = loadWorker([]);
    await w.fire('install');
    assert.ok(w.names.has('studylens-v17'), 'install opens the studylens-v17 cache');
    assert.ok(w.added.some((u) => u.endsWith('?v=17')), 'precache URLs carry ?v=17');
    const pageVersions = [...new Set([...html.matchAll(/\?v=(\d+)"/g)].map((m) => m[1]))];
    assert.deepStrictEqual(pageVersions, ['17'], 'every ?v= in index.html is 17');
  });
});

describe('Forgetting curve honesty (P2 fix)', () => {
  test('a never-studied card is labeled as not yet studied with 0% retrievability', () => {
    // The curve for a fresh card is a flat 0% line; the chart must say so in
    // words so it is never misread as 100% recall for an unstudied card.
    assert.ok(app.includes('isNeverStudied'), 'app.js has an isNeverStudied helper');
    assert.ok(app.includes('Not yet studied: 0% retrievability'), 'app.js draws the not-yet-studied label');
    assert.ok(app.includes("' (not yet studied)'"), 'the curve title says not yet studied');
    // The label reuses .curve-label, whose --text-muted fill on the bg-elevated
    // curve card is verified at WCAG AA contrast in both themes by the
    // colour-contrast tests in this file.
    assert.match(css, /\.curve-label\s*\{[^}]*fill:\s*var\(--text-muted\);/);
  });
});

describe('Markup', () => {
  test('hidden elements stay hidden whatever their display rule', () => {
    assert.match(css, /\[hidden\]\s*\{\s*display:\s*none\s*!important;?\s*\}/);
  });

  test('every id the app looks up exists in the page', () => {
    const ids = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]));
    const used = [...app.matchAll(/\$\('([^']+)'\)/g)].map((m) => m[1]).filter((id) => id !== 'panel-');
    assert.ok(used.length > 30);
    for (const id of used) assert.ok(ids.has(id), id);
  });

  test('the demo has one step for each tab, in the same order', () => {
    const tabs = [...html.matchAll(/class="step-label">([^<]+)</g)].map((m) => m[1]);
    const block = app.slice(app.indexOf('const DEMO_STEPS'), app.indexOf('// DOM helpers'));
    const titles = [...block.matchAll(/title: '([^']+)'/g)].map((m) => m[1]);
    assert.strictEqual(titles.length, tabs.length);
    titles.forEach((t, i) => assert.ok(t.includes(tabs[i]) || (t === 'Concept Map' && tabs[i] === 'Graph'), t + ' / ' + tabs[i]));
    assert.ok(titles.every((t) => !/step\s*\d/i.test(t)), 'only the label counts steps');
    assert.strictEqual((block.match(/run\(\) \{/g) || []).length, tabs.length);
  });

  test('every workflow nav button has an explicit aria-label for mobile accessibility', () => {
    const buttons = [...html.matchAll(/<button class="step-btn[^"]*"[^>]*>/g)].map((m) => m[0]);
    assert.strictEqual(buttons.length, 6);
    buttons.forEach((tag, i) => {
      assert.match(tag, new RegExp('aria-label="Step ' + (i + 1) + ': [^"]+"'));
    });
  });

  test('mobile layout un-sticks header and step nav to prevent overlap', () => {
    const mobileBlock = css.slice(css.indexOf('@media (max-width: 720px)'));
    assert.match(mobileBlock, /\.site-header\s*\{\s*position:\s*static;/);
    assert.match(mobileBlock, /\.step-nav\s*\{\s*position:\s*static;\s*top:\s*auto;/);
  });

  test('mobile step nav shows text labels below numbers, not just bare numbers', () => {
    const mobileBlock = css.slice(css.indexOf('@media (max-width: 720px)'));
    // Labels must NOT be display:none on mobile; they stack below the number.
    assert.doesNotMatch(mobileBlock, /\.step-label\s*\{\s*display:\s*none;/);
    assert.match(mobileBlock, /\.step-label\s*\{[^}]*display:\s*block;/);
    assert.match(mobileBlock, /\.step-btn\s*\{[^}]*flex-direction:\s*column;/);
  });

  test('quiz tabs wrap or shrink on narrow screens so no label is truncated', () => {
    const narrowBlock = css.slice(css.indexOf('@media (max-width: 480px)'));
    assert.ok(narrowBlock.length > 0, 'a max-width:480px block exists for quiz tabs');
    // Either flex-wrap so tabs wrap to a second row, or reduced padding/font
    // so all four labels fit on one row. Both prevent mid-word truncation.
    const hasWrap = /\.quiz-tabs\s*\{[^}]*flex-wrap:\s*wrap;/.test(narrowBlock);
    const hasShrink = /\.quiz-tab\s*\{[^}]*padding:\s*0\.4rem\s+0\.6rem;[^}]*font-size:\s*0\.78rem;/.test(narrowBlock);
    assert.ok(hasWrap || hasShrink, 'quiz tabs wrap or shrink at 480px to avoid truncation');
  });

  test('concept map labels stay readable on mobile: scrollable container, larger min-width, bigger font', () => {
    const mobileBlock = css.slice(css.indexOf('@media (max-width: 720px)'));
    // At 390px the 800-unit viewBox scales to 0.405, shrinking 11px labels to
    // ~4.5px. The fix: horizontal scroll + min-width 640px (0.8 scale) + 14px
    // label font (renders at ~11px effective).
    assert.match(mobileBlock, /\.graph-container\s*\{[^}]*overflow-x:\s*auto;/, 'graph container scrolls horizontally on mobile');
    assert.match(mobileBlock, /#concept-graph\s*\{[^}]*min-width:\s*640px;/, 'concept graph has a 640px min-width on mobile');
    assert.match(mobileBlock, /\.graph-node-label\s*\{[^}]*font-size:\s*14px;/, 'graph node labels use 14px font on mobile');
    // The label Y offset in app.js must clear the circle at the larger font.
    assert.ok(app.includes("pos.y + radius + 18"), 'label Y offset accounts for larger mobile font');
  });

  test('the Analyze CTA stays above the fold on mobile: textarea height is capped', () => {
    const mobileBlock = css.slice(css.indexOf('@media (max-width: 720px)'));
    // The 12-row textarea pushes the Analyze button below an 844px viewport.
    // A fixed height cap keeps the primary CTA visible without scrolling.
    assert.match(mobileBlock, /\.text-area\s*\{[^}]*height:\s*220px;/, 'textarea height is capped on mobile');
  });

  test('mobile and coarse-pointer touch targets are at least 44x44px', () => {
    const touchBlock = css.slice(css.indexOf('@media (max-width: 640px), (pointer: coarse)'));
    assert.ok(touchBlock.length > 0, 'touch-target media query exists');
    assert.match(touchBlock, /min-height:\s*44px/);
    assert.match(touchBlock, /min-width:\s*44px/);
    // Every interactive selector must appear inside the touch block
    for (const sel of ['.btn', '.step-btn', '.quiz-tab', '.preset-chip', '.curve-pick', '.quiz-option', '.btn-rating', '#theme-toggle', '#demo-btn']) {
      assert.ok(touchBlock.includes(sel), 'missing ' + sel + ' in touch-target block');
    }
  });

  test('desktop interactive controls are at least 44px outside the touch media query', () => {
    const baseCss = css.slice(0, css.indexOf('@media'));
    const rule = (selector) => {
      const esc = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const m = baseCss.match(new RegExp(esc + '\\s*\\{([^}]*)\\}'));
      assert.ok(m, 'base rule exists for ' + selector);
      return m[1];
    };
    for (const sel of ['.step-btn', '#demo-btn', '.preset-chip']) {
      assert.match(rule(sel), /min-height:\s*44px/, sel + ' has a 44px minimum height on desktop');
    }
    const toggle = rule('#theme-toggle');
    assert.match(toggle, /min-height:\s*44px/, '#theme-toggle has a 44px minimum height on desktop');
    assert.match(toggle, /min-width:\s*44px/, '#theme-toggle has a 44px minimum width on desktop');
  });

  test('graph nodes are interactive and guided demo Escape listener is attached and cleaned up on document', () => {
    assert.ok(html.includes('id="graph-inspector"'));
    assert.ok(app.includes("group.setAttribute('tabindex', '0')"));
    assert.ok(app.includes("group.setAttribute('role', 'button')"));
    assert.ok(app.includes('renderGraphSelection'));
    assert.ok(app.includes("document.addEventListener('keydown', onDemoKeydown)"));
    assert.ok(app.includes("document.removeEventListener('keydown', onDemoKeydown)"));
  });

  test('every graph node renders a transparent .graph-hit circle for 44px+ touch targets', () => {
    // The hit circle is appended to every g.graph-node inside renderGraph.
    assert.ok(app.includes("hit.setAttribute('class', 'graph-hit')"), 'app.js creates a .graph-hit circle');
    assert.ok(app.includes("hit.setAttribute('fill', 'transparent')"), 'hit circle is transparent');
    assert.ok(app.includes("hit.setAttribute('r', '56')"), 'hit circle radius is 56 SVG units');
    // It must be appended inside the same per-node loop that builds g.graph-node,
    // so every node gets one. Check it appears before the visible circle append.
    const hitIdx = app.indexOf("group.appendChild(hit)");
    const circleIdx = app.indexOf("group.appendChild(circle)");
    assert.ok(hitIdx !== -1, 'hit circle is appended to the group');
    assert.ok(circleIdx !== -1, 'visible circle is appended to the group');
    assert.ok(hitIdx < circleIdx, 'hit circle sits behind the visible circle');
    // The CSS rule ensures the transparent fill still receives pointer events.
    assert.match(css, /\.graph-hit\s*\{[^}]*pointer-events:\s*all;/);
  });
});

describe('Colour contrast (WCAG AA 4.5:1 text & 3:1 non-text)', () => {
  const themes = {
    light: vars(css.match(/:root \{([^}]*)\}/)[1]),
    dark: vars(css.match(/\[data-theme='dark'\] \{([^}]*)\}/)[1]),
  };
  const pairs = [];
  for (const text of ['text', 'text-secondary', 'text-muted', 'accent']) {
    for (const back of ['bg', 'bg-elevated', 'bg-subtle', 'accent-subtle']) pairs.push([text, back]);
  }
  pairs.push(['on-accent', 'accent'], ['on-accent', 'accent-hover'], ['on-accent', 'success'], ['on-accent', 'danger'], ['placeholder', 'bg-elevated']);

  const nonTextPairs = [
    ['control-border', 'bg'],
    ['control-border', 'bg-elevated'],
    ['border-strong', 'bg-elevated'],
    ['graph-edge', 'bg-elevated'],
  ];

  test('the contrast formula is right', () => {
    assert.ok(Math.abs(contrast('#ffffff', '#000000') - 21) < 1e-9);
    assert.ok(contrast('#8a8578', '#faf9f7') < 4.5, 'the old muted colour must fail');
  });
  for (const [theme, v] of Object.entries(themes)) {
    test(theme + ' theme text and placeholder contrast >= 4.5:1', () => {
      for (const [fg, bg] of pairs) {
        const c = contrast(v[fg], v[bg]);
        assert.ok(c >= 4.5, fg + ' on ' + bg + ' is ' + c.toFixed(2));
      }
    });
    test(theme + ' theme input borders and graph edges >= 3.0:1 non-text contrast', () => {
      for (const [fg, bg] of nonTextPairs) {
        const c = contrast(v[fg], v[bg]);
        assert.ok(c >= 3.0, fg + ' on ' + bg + ' is ' + c.toFixed(2));
      }
    });
    test(theme + ' theme --warning contrast >= 4.5:1 on the forgetting-curve surfaces', () => {
      // --warning strokes the 0.9 retrievability reference line drawn inside
      // .curve-card (bg-elevated) on the page background (bg).
      for (const bg of ['bg', 'bg-elevated']) {
        const c = contrast(v.warning, v[bg]);
        assert.ok(c >= 4.5, 'warning on ' + bg + ' is ' + c.toFixed(2));
      }
    });
  }
  test('placeholder and graph edge rules preserve full opacity', () => {
    assert.match(css, /\.text-area::placeholder\s*\{[^}]*opacity:\s*1;/);
    assert.match(css, /\.graph-edge\s*\{[^}]*stroke:\s*var\(--graph-edge\);[^}]*stroke-opacity:\s*1;/);
  });
});

describe('Print stylesheet (one condensed page)', () => {
  const printStart = css.indexOf('@media print');
  const printBlock = printStart === -1 ? '' : css.slice(printStart);
  const printVars = vars(printBlock);
  // Comments are stripped so prose like "buttons" cannot false-match a selector.
  const printStripped = printBlock.replace(/\/\*[\s\S]*?\*\//g, ' ');
  // True when `sel` appears as a selector in a print rule whose body sets display: none !important.
  const isHidden = (sel) => {
    const esc = sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp('(^|[\\s,])' + esc + '([\\s,][^{}]*)?\\{[^}]*display:\\s*none\\s*!important').test(printStripped);
  };

  test('@media print exists and overrides both themes with one white-background palette', () => {
    assert.ok(printStart !== -1, 'styles.css contains an @media print block');
    // One shared block targets :root and [data-theme='dark'] together and sits
    // last in the file, so it wins over both theme palettes when printing.
    const shared = printBlock.match(/:root,\s*\[data-theme='dark'\]\s*\{([^}]*)\}/);
    assert.ok(shared, 'print palette targets :root and [data-theme=dark] together, so dark mode is overridden');
    assert.match(shared[1], /--bg:\s*#ffffff/);
    assert.match(shared[1], /--bg-elevated:\s*#ffffff/);
    assert.match(shared[1], /--text:\s*#111827/);
    assert.match(css, /@page\s*\{[^}]*margin:\s*0\.4in/, 'page margin is 0.4in for US Letter and A4');
  });

  test('print text and status colors are dark ink on white (>= 4.5:1)', () => {
    for (const fg of ['text', 'text-secondary', 'text-muted', 'accent', 'success', 'warning', 'danger']) {
      const c = contrast(printVars[fg], '#ffffff');
      assert.ok(c >= 4.5, 'print ' + fg + ' on white is ' + c.toFixed(2));
    }
  });

  test('print hides interactive chrome and heavy visuals', () => {
    for (const sel of ['.site-header', '.step-nav', '.demo-dock', '.panel-actions', '.toolbar-actions',
      '.flashcard-toolbar', '.quiz-tabs', '.preset-row', '.btn', 'input', 'textarea', '.text-area',
      '.graph-container', '.schedule-table-wrap', '.quiz-content', '.review-grid', '.exam-chart-wrap', '.mastery-bar']) {
      assert.ok(isHidden(sel), sel + ' is hidden when printing');
    }
    // Whole containers are hidden, never the content buttons directly, and
    // there is no generic button rule that would erase printed answers.
    assert.ok(!isHidden('.quiz-option'), 'no direct quiz-option hide rule');
    assert.ok(!isHidden('.curve-pick'), 'no direct curve-pick hide rule');
    assert.ok(!isHidden('button'), 'no generic button rule in the print hide list');
    assert.match(printBlock, /transition:\s*none\s*!important/, 'print kills transitions so no color renders half-faded');
  });

  test('print shows only the summary, concepts, flashcards and exam panels', () => {
    assert.match(printBlock, /\.panel\s*\{\s*display:\s*none\s*!important/, 'every panel is hidden by default when printing');
    assert.match(printBlock, /#panel-2,\s*#panel-4,\s*#panel-6\s*\{\s*display:\s*block\s*!important/, 'only panels 2, 4 and 6 print');
  });

  test('print caps concepts and flashcards and always shows flashcard answers', () => {
    assert.match(printBlock, /\.concept-card:nth-child\(n\+13\)\s*\{\s*display:\s*none\s*!important/, 'concept list is capped to the top 12');
    assert.match(printBlock, /\.flashcard:nth-child\(n\+7\)\s*\{\s*display:\s*none\s*!important/, 'flashcard list is capped to the top 6');
    assert.match(printBlock, /\.flashcard-back\s*\{[^}]*display:\s*block/, 'flashcard answers print without flipping');
    assert.match(printBlock, /-webkit-line-clamp:\s*2/, 'flashcard fronts are clamped to two lines');
    assert.match(printBlock, /\.summary-content\s*\{[^}]*max-height/, 'summary height is clamped so it cannot overflow');
    assert.match(printBlock, /break-inside:\s*avoid/, 'cards avoid page breaks');
  });

  test('print keeps the exam-day retention comparison and the disclaimer on the page', () => {
    assert.match(printBlock, /#exam-sim\s*\{[^}]*break-inside:\s*avoid/, 'exam simulator prints as one block');
    assert.match(printBlock, /\.exam-stats\s*\{[^}]*grid-template-columns:\s*repeat\(4/, 'exam stat tiles print in one row');
    assert.match(printBlock, /#exam-sim > summary\s*\{\s*display:\s*none\s*!important/, 'exam simulator chrome summary is hidden');
    assert.match(printBlock, /\.site-footer\s*\{[^}]*display:\s*block/, 'disclaimer footer prints');
  });
});

describe('Documentation and runtime hygiene (P1-1: no personal name in prose)', () => {
  // The live-demo and repo URLs are required for a contest submission, so they
  // are stripped before the prose is scanned for a personal name.
  const stripUrls = (text) => text.replace(/https?:\/\/\S+/g, '');
  const docs = [['README.md', read('README.md')], ['DEVPOST_SUBMISSION_PACK.md', read('DEVPOST_SUBMISSION_PACK.md')]];
  const runtimeFiles = ['index.html', 'app.js', 'sw.js', 'styles.css',
    'src/nlp.js', 'src/ml-classifier.js', 'src/sm2.js', 'src/exam-sim.js', 'src/export.js', 'src/storage.js', 'src/presets.js', 'src/quiz.js'];

  test('docs prose and AI disclosure name no personal name', () => {
    for (const [name, text] of docs) {
      const prose = stripUrls(text);
      assert.ok(!/aariv|patel/i.test(prose), name + ' prose must not contain a personal name');
    }
  });

  test('the AI disclosure states AI coding tools wrote most of the code and tests', () => {
    for (const [name, text] of docs) {
      assert.match(text, /AI coding tools wrote most of the code and tests\./, name + ' AI disclosure reads "AI coding tools wrote most of the code and tests."');
    }
  });

  test('the live page footer states AI coding tools wrote most of the code and tests', () => {
    assert.match(html, /AI coding tools wrote most of the code and tests\./, 'index.html footer AI disclosure reads "AI coding tools wrote most of the code and tests."');
  });

  test('runtime files carry no personal name, school, city, street, email or phone', () => {
    for (const f of runtimeFiles) {
      const text = stripUrls(read(f));
      assert.ok(!/aariv|patel/i.test(text), f + ' must not contain a personal name');
      assert.ok(!/\b\d{1,5}\s\w+\s(street|st|avenue|ave|road|rd|lane|ln|drive|dr)\b/i.test(text), f + ' must not contain a street address');
      assert.ok(!/[\w.]+@[\w.]+\.\w+/.test(text), f + ' must not contain an email address');
    }
  });
});

describe('el() DOM helper', () => {
  // app.js is an IIFE with no exports, so the function source is extracted and
  // evaluated against a minimal document mock, the same way sw.js is tested.
  const elMatch = app.match(/function el\([\s\S]*?\n  \}/);
  const makeEl = () => {
    assert.ok(elMatch, 'app.js defines function el(tag, className, textContent)');
    const sandbox = {
      document: {
        createElement: (tag) => ({ tagName: tag, className: '', textContent: null }),
      },
    };
    vm.runInNewContext(elMatch[0], sandbox);
    return sandbox.el;
  };

  test('el() renders 0 and empty string instead of dropping them', () => {
    const el = makeEl();
    assert.strictEqual(el('span', {}, 0).textContent, '0');
    assert.strictEqual(el('span', null, '').textContent, '');
  });

  test('el() renders strings and numbers, applies className, and still skips undefined and null', () => {
    const el = makeEl();
    assert.strictEqual(el('span', null, 'hello').textContent, 'hello');
    assert.strictEqual(el('span', null, 42).textContent, '42');
    assert.strictEqual(el('div', 'card', 'x').className, 'card');
    assert.strictEqual(el('span', null).textContent, null);
    assert.strictEqual(el('span', null, undefined).textContent, null);
    assert.strictEqual(el('span', null, null).textContent, null);
  });
});
