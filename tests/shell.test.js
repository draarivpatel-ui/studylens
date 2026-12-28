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
    assert.strictEqual(loaded.length, 9);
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

  test('the cache is studylens-v6 and matches the ?v= version in index.html', async () => {
    assert.strictEqual(swVersion, '6');
    const w = loadWorker([]);
    await w.fire('install');
    assert.ok(w.names.has('studylens-v6'), 'install opens the studylens-v6 cache');
    assert.ok(w.added.some((u) => u.endsWith('?v=6')), 'precache URLs carry ?v=6');
    const pageVersions = [...new Set([...html.matchAll(/\?v=(\d+)"/g)].map((m) => m[1]))];
    assert.deepStrictEqual(pageVersions, ['6'], 'every ?v= in index.html is 6');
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
  const vars = (block) => Object.fromEntries([...block.matchAll(/--([a-z-]+):\s*(#[0-9a-f]{6})/g)].map((m) => [m[1], m[2]]));
  const themes = {
    light: vars(css.match(/:root \{([^}]*)\}/)[1]),
    dark: vars(css.match(/\[data-theme='dark'\] \{([^}]*)\}/)[1]),
  };
  const luminance = (hex) => {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
      .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const contrast = (a, b) => {
    const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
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
  }
  test('placeholder and graph edge rules preserve full opacity', () => {
    assert.match(css, /\.text-area::placeholder\s*\{[^}]*opacity:\s*1;/);
    assert.match(css, /\.graph-edge\s*\{[^}]*stroke:\s*var\(--graph-edge\);[^}]*stroke-opacity:\s*1;/);
  });
});
