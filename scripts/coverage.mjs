import assert from 'node:assert/strict';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, readdirSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { chromium } from 'playwright';
import cov from 'istanbul-lib-coverage';
import instrument from 'istanbul-lib-instrument';
import ts from 'typescript';

const root = fileURLToPath(new URL('../', import.meta.url));
const temp = mkdtempSync(path.join(tmpdir(), 'quiet-grid-coverage-'));
try {
  await run();
} finally {
  rmSync(temp, { recursive: true, force: true });
}

async function run() {
  mkdirSync(path.join(temp, 'src'));
  mkdirSync(path.join(temp, 'tests'));
  writeFileSync(path.join(temp, 'package.json'), '{"type":"module"}');
  const read = (f) => readFileSync(path.join(root, f), 'utf8');
  const maps = {},
    generated = {};
  const files = readdirSync(path.join(root, 'src'))
    .filter((f) => f.endsWith('.ts'))
    .map((f) => 'src/' + f)
    .sort();
  assert.deepEqual(files, ['src/engine.ts', 'src/main.ts', 'src/puzzles.ts']);
  for (const f of files) {
    const opts = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext };
    const source = read(f),
      jsName = f.replace(/\.ts$/, '.js');
    assert.equal(
      ts.transpileModule(source, { fileName: f, compilerOptions: opts }).outputText.replace(/\r\n/g, '\n'),
      read(jsName).replace(/\r\n/g, '\n'),
    );
    const instrumenter = instrument.createInstrumenter({
      coverageVariable: '__quietGridCoverage__',
      parserPlugins: ['typescript'],
    });
    const code = instrumenter.instrumentSync(source, f);
    maps[f] = JSON.parse(JSON.stringify(instrumenter.lastFileCoverage()));
    const emitted = ts.transpileModule(code, { fileName: f, compilerOptions: opts, reportDiagnostics: true });
    assert.deepEqual(emitted.diagnostics, []);
    generated['/' + jsName] = emitted.outputText;
    writeFileSync(path.join(temp, jsName), emitted.outputText);
  }
  const enginePath = path.join(temp, 'engine.json');
  writeFileSync(
    path.join(temp, 'tests/engine.test.js'),
    read('tests/engine.test.js') +
      "\nimport {after} from 'node:test';\nimport {writeFileSync} from 'node:fs';\nafter(()=>writeFileSync(" +
      JSON.stringify(enginePath) +
      ',JSON.stringify(globalThis.__quietGridCoverage__)));\n',
  );
  console.error(execFileSync(process.execPath, ['--test', 'tests/engine.test.js'], { cwd: temp, encoding: 'utf8' }));
  const engine = JSON.parse(readFileSync(enginePath, 'utf8'));
  assert.deepEqual(Object.keys(engine).sort(), ['src/engine.ts', 'src/puzzles.ts']);
  const make = () => cov.createCoverageMap(structuredClone(maps));
  function check(coverage, f) {
    assert.equal(coverage.path, f);
    for (const k of ['statementMap', 'fnMap', 'branchMap'])
      assert.deepEqual(JSON.parse(JSON.stringify(coverage[k])), maps[f][k]);
  }
  function add(cov, data) {
    for (const [f, c] of Object.entries(data)) {
      check(c, f);
      const counts = cov.fileCoverageFor(f);
      for (const k of ['s', 'f', 'b']) {
        assert.deepEqual(Object.keys(c[k]), Object.keys(counts[k]));
        for (const id in c[k]) {
          if (k === 'b') {
            assert.equal(c[k][id].length, counts[k][id].length);
            c[k][id].forEach((n, i) => {
              counts[k][id][i] += n;
            });
          } else counts[k][id] += c[k][id];
        }
      }
    }
  }
  const engineMap = make();
  add(engineMap, engine);
  const s = createServer((req, res) => {
    const p = req.url;
    let mime = 'text/javascript';
    let body = generated[p];
    if (p === '/') {
      mime = 'text/html';
      body = read('index.html');
    }
    if (p === '/src/style.css')
      body =
        "const link=document.createElement('link');link.rel='stylesheet';link.href='/src/stylesheet.css';document.head.append(link);";
    if (p === '/src/stylesheet.css') {
      mime = 'text/css';
      body = read('src/style.css');
    }
    if (p === '/favicon.svg') {
      mime = 'image/svg+xml';
      body = read('public/favicon.svg');
    }
    if (body === undefined) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, { 'Content-Type': mime + '; charset=utf-8' }).end(body);
  });
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  const url = 'http://127.0.0.1:' + s.address().port;
  let browser;
  try {
    browser = await chromium.launch({ executablePath: process.env.QUIET_GRID_CHROMIUM });
    const page = await browser.newPage({ viewport: { width: 1440, height: 1050 } });
    page.setDefaultTimeout(8000);
    await page.route('**/*', (route) =>
      route
        .request()
        .url()
        .startsWith(url + '/')
        ? route.continue()
        : route.abort(),
    );
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.addInitScript(() => {
      // Fix the hint's random row/column and let the test advance the game's visible timer explicitly.
      Math.random = () => 0.42;
      let now = 100;
      Object.defineProperty(performance, 'now', { value: () => now });
      const setInterval = window.setInterval.bind(window);
      window.setInterval = (callback, delay, ...args) => {
        if (delay !== 1000) return setInterval(callback, delay, ...args);
        window.advanceQuietGridSecond = () => {
          now += 1000;
          callback(...args);
        };
        return 0;
      };
    });
    await page.addInitScript(() => {
      window.quietGridTones = [];
      class TestAudioContext {
        currentTime = 0;
        destination = {};
        createOscillator() {
          return { frequency: { value: 0 }, connect() {}, start() { window.quietGridTones.push(this.frequency.value); }, stop() {} };
        }
        createGain() { return { connect() {}, gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} } }; }
        close() {}
      }
      window.AudioContext = TestAudioContext;
      window.useLegacyQuietAudio = () => {
        window.AudioContext = undefined;
        window.webkitAudioContext = TestAudioContext;
      };
    });
    await page.goto(url + '/');
    const by = (id) => page.locator('#' + id),
      c = (i) => page.locator('[data-cell="' + i + '"]'),
      clue = (id) => page.locator('[data-line="' + id + '"]');
    const press = async (el, v) => assert.equal(await el.getAttribute('aria-pressed'), String(v));
    const marked = async (i, v) => assert.match(await c(i).getAttribute('aria-label'), new RegExp(v + '$'));
    await c(0).waitFor();
    assert.equal(await page.getByRole('gridcell').count(), 25);
    await page.evaluate(() => window.advanceQuietGridSecond());
    assert.equal(await by('timer').textContent(), '00:01');
    assert.equal(await clue('r0').getAttribute('aria-label'), 'Row 1 clues 1, 1');
    assert.equal(await clue('c2').getAttribute('aria-label'), 'Column 3 clues 4');
    await by('sound').check();
    await c(1).click();
    await c(3).click();
    assert.deepEqual(await page.evaluate(() => window.quietGridTones), [390, 390, 390]);
    await marked(1, 'filled');
    await press(clue('r0'), true);
    await by('undo').click();
    await marked(3, 'unknown');
    await press(clue('r0'), false);
    await by('redo').click();
    await marked(3, 'filled');
    await press(clue('r0'), true);
    await page.locator('[data-tool="2"]').click();
    await c(0).click();
    await marked(0, 'marked empty');
    await page.locator('[data-tool="0"]').click();
    await c(0).click();
    await marked(0, 'unknown');
    await by('auto-gray').uncheck();
    await press(clue('r0'), false);
    await clue('r0').click();
    await press(clue('r0'), true);
    await clue('r0').click();
    await press(clue('r0'), false);
    await by('auto-gray').check();
    await clue('r0').click();
    await press(clue('r0'), true);
    await by('check-errors').check();
    await page.locator('[data-tool="1"]').click();
    await c(0).click();
    await marked(0, 'marked empty');
    assert.equal(await by('status').textContent(), 'That square is empty. Marked \u00d7.');
    assert.equal(await by('assist-label').textContent(), 'Assisted');
    const tones = await page.evaluate(() => window.quietGridTones.length);
    // This invalid fill is already crossed, so it cannot change the drawing or replay audio.
    await c(0).press('Space');
    assert.equal(await page.evaluate(() => window.quietGridTones.length), tones);
    await by('check-errors').uncheck();
    for (const i of [6, 7, 8, 12, 16, 17, 18, 20, 21, 22, 23, 24]) await c(i).click();
    await by('solved-banner').waitFor();
    assert.equal(await by('revealed-name').textContent(), 'Little sprout');
    assert.equal(await by('collection-count').textContent(), '1 / 12');
    assert.equal(await page.evaluate(() => window.quietGridTones.at(-1)), 740);
    await c(1).click();
    await c(1).press('Space');
    await marked(1, 'filled');
    await page.evaluate(() => window.dispatchEvent(new Event('blur')));
    assert.equal(await by('pause-cover').isVisible(), false);
    await page.evaluate(() => {
      Object.defineProperty(document, 'hidden', { configurable: true, value: true });
      document.dispatchEvent(new Event('visibilitychange'));
      delete document.hidden;
    });
    assert.equal(await by('pause-cover').isVisible(), false);
    await by('sound').uncheck();
    await by('next').click();
    assert.equal(await by('collection-count').textContent(), '1 / 12');
    await by('hint').click();
    await by('confirm-hint').click();
    assert.equal(await by('assist-label').textContent(), 'Assisted');
    assert.equal(await page.locator('.cell.filled,.cell.marked').count(), 9);
    await by('restart').click();
    await page.getByRole('button', { name: 'Keep playing' }).click();
    assert.equal(await page.locator('.cell.filled,.cell.marked').count(), 9);
    await by('restart').click();
    await by('confirm-restart').click();
    assert.equal(await page.locator('.cell.filled,.cell.marked').count(), 0);
    assert.equal(await by('collection-count').textContent(), '1 / 12');
    await by('pause').click();
    await by('pause-cover').waitFor();
    assert.equal(await by('board').evaluate((e) => e.inert), true);
    await by('resume').click();
    await by('pause-cover').waitFor({ state: 'hidden' });
    await c(0).focus();
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('X');
    await page.keyboard.press('Space');
    await marked(1, 'marked empty');
    await page.keyboard.press('Control+z');
    await marked(1, 'unknown');
    await page.keyboard.press('Control+y');
    await marked(1, 'marked empty');
    await by('help').click();
    await by('modal').waitFor();
    await page.getByRole('button', { name: 'Close instructions' }).click();
    const ui = await page.evaluate(() => globalThis.__quietGridCoverage__);
    assert.deepEqual(Object.keys(ui).sort(), files);
    const uiMap = make();
    add(uiMap, ui);
    const merged = make();
    add(merged, engine);
    add(merged, ui);
    await page.reload();
    await c(0).waitFor();
    await marked(1, 'marked empty');
    assert.equal(await by('collection-count').textContent(), '1 / 12');
    assert.deepEqual(errors, []);
    // Include the restored instance, not only the first page's counters.
    await c(1).focus();
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('Shift+Enter');
    await marked(0, 'marked empty');
    await page.keyboard.press('Control+z');
    await marked(0, 'unknown');
    await page.keyboard.press('Control+Shift+z');
    await marked(0, 'marked empty');
    await page.keyboard.press('Escape');
    await by('pause-cover').waitFor();
    await page.keyboard.press('Escape');
    await by('pause-cover').waitFor({ state: 'hidden' });
    await c(2).click({ button: 'right' });
    await marked(2, 'marked empty');
    await c(2).click({ button: 'right' });
    await marked(2, 'unknown');
    await by('check-errors').check();
    await page.locator('[data-puzzle]').last().click();
    assert.equal(await by('assist-label').textContent(), 'Assisted');
    // A drag is one history entry, even when it crosses a square twice.
    await page.locator('[data-tool="2"]').click();
    const center = async (i) => {
      const { x, y, width, height } = await c(i).boundingBox();
      return [x + width / 2, y + height / 2];
    };
    await page.mouse.move(...await center(0));
    await page.mouse.down();
    await page.mouse.move(...await center(1));
    await page.mouse.move(...await center(0));
    await page.mouse.move(...await center(2));
    await page.mouse.up();
    for (const i of [0, 1, 2]) await marked(i, 'marked empty');
    await by('undo').click();
    for (const i of [0, 1, 2]) await marked(i, 'unknown');
    await by('redo').click();
    for (const i of [0, 1, 2]) await marked(i, 'marked empty');

    // While instructions are open, Escape closes the dialog without pausing the game.
    await by('guide-help').click();
    await by('modal').waitFor();
    await page.keyboard.press('Escape');
    await by('modal').waitFor({ state: 'hidden' });
    assert.equal(await by('board').evaluate((e) => e.inert), false);
    // Dispatch the browser lifecycle signal explicitly; headless tab focus is not portable.
    await page.evaluate(() => window.dispatchEvent(new Event('blur')));
    await by('pause-cover').waitFor();
    await by('resume').click();
    await by('pause-cover').waitFor({ state: 'hidden' });
    for (const i of [0, 1, 2]) await marked(i, 'marked empty');
    assert.deepEqual(errors, []);
    const restored = await page.evaluate(() => globalThis.__quietGridCoverage__);
    add(uiMap, restored);
    add(merged, restored);

    // Restored preferences, physical input guards and bounded history.
    await page.addInitScript(() => {
      const seed = sessionStorage.getItem('quiet-grid-test-seed');
      if (seed !== null) {
        localStorage.setItem('quiet-grid-v1', seed);
        sessionStorage.removeItem('quiet-grid-test-seed');
      }
    });
    await page.evaluate(() => sessionStorage.setItem('quiet-grid-test-seed', 'null'));
    await page.reload();
    await c(0).waitFor();
    const nullSave = await page.evaluate(() => globalThis.__quietGridCoverage__);
    add(uiMap, nullSave);
    add(merged, nullSave);
    await page.evaluate(() => sessionStorage.setItem('quiet-grid-test-seed', JSON.stringify({ active: 'forest-cap', autoGray: false })));
    await page.reload();
    await c(0).waitFor();
    assert.match(await by('puzzle-level').textContent(), /INTERMEDIATE/);
    assert.equal(await by('auto-gray').isChecked(), false);
    await by('board').evaluate(board => {
      // The focusin callback is assigned as a property, which Chromium need not
      // dispatch as an IDL event handler. Exercise its target handling directly.
      board.onfocusin({ target: board });
      board.onfocusin({ target: board.querySelector('[data-cell="2"]') });
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }));
    });
    assert.equal(await c(3).evaluate(cell => document.activeElement === cell), true);
    await by('auto-gray').focus();
    await page.keyboard.press('X');
    await press(page.locator('[data-tool="1"]'), true);
    await by('pause').click();
    await page.locator('body').press('x');
    await page.locator('body').press('Control+z');
    await page.locator('body').press('Control+y');
    await press(page.locator('[data-tool="1"]'), true);
    await by('resume').click();
    await c(0).dispatchEvent('pointerdown', { isPrimary: false, button: 0 });
    await c(0).click({ button: 'middle' });
    await marked(0, 'unknown');
    await page.evaluate(() => {
      Object.defineProperty(document, 'hidden', { configurable: true, value: true });
      document.dispatchEvent(new Event('visibilitychange'));
      delete document.hidden;
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await by('pause-cover').waitFor();
    await by('resume').click();
    await page.evaluate(() => window.useLegacyQuietAudio());
    await by('sound').check();
    await c(0).press('Space');
    await marked(0, 'filled');
    await c(0).press('Space');
    await marked(0, 'unknown');
    assert.deepEqual(await page.evaluate(() => window.quietGridTones), [390, 390, 390]);
    await by('sound').uncheck();
    await page.evaluate(() => {
      const cell = document.querySelector('[data-cell="0"]');
      for (let i = 0; i < 101; i++) cell.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true }));
    });
    await marked(0, 'filled');
    await page.evaluate(() => {
      const cell = document.querySelector('[data-cell="0"]');
      for (let i = 0; i < 100; i++) cell.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true, cancelable: true }));
    });
    assert.equal(await by('undo').isDisabled(), true);
    await marked(0, 'filled'); // The oldest three successful edits were dropped.
    assert.equal(await by('hint').isDisabled(), true);
    await by('hint').dispatchEvent('click');
    assert.equal(await by('modal').isVisible(), false);
    await page.locator('[data-puzzle]').first().evaluate(button => {
      button.dataset.puzzle = 'removed-puzzle';
      button.click();
    });
    assert.equal(await page.getByRole('gridcell').count(), 25);
    assert.match(await by('puzzle-level').textContent(), /BEGINNER/);
    const additional = await page.evaluate(() => globalThis.__quietGridCoverage__);
    add(uiMap, additional);
    add(merged, additional);
    assert.deepEqual(errors, []);

    const noStorage = await browser.newPage();
    try {
      await noStorage.route('**/*', route => route.request().url().startsWith(url + '/') ? route.continue() : route.abort());
      await noStorage.addInitScript(() => {
        Storage.prototype.getItem = () => { throw new Error('Storage unavailable'); };
        Storage.prototype.setItem = () => { throw new Error('Storage unavailable'); };
      });
      await noStorage.goto(url);
      await noStorage.locator('[data-puzzle]').nth(1).click();
      assert.match(await noStorage.locator('#status').textContent(), /Browser storage is unavailable/);
      await noStorage.locator('[data-tool="2"]').click();
      await noStorage.locator('[data-cell="0"]').click();
      assert.match(await noStorage.locator('[data-cell="0"]').getAttribute('aria-label'), /marked empty/);
      const blocked = await noStorage.evaluate(() => globalThis.__quietGridCoverage__);
      add(uiMap, blocked);
      add(merged, blocked);
    } finally {
      await noStorage.close();
    }
    const summarize = (m) => ({
      total: m.getCoverageSummary().toJSON(),
      files: Object.fromEntries(
        m
          .files()
          .sort()
          .map((f) => [f, m.fileCoverageFor(f).toSummary().toJSON()]),
      ),
    });
    const hits = (m) =>
      Object.fromEntries(
        m
          .files()
          .sort()
          .map((f) => {
            const file = m.fileCoverageFor(f);
            return [
              f,
              {
                lines: Object.fromEntries(Object.entries(file.getLineCoverage()).map(([id, count]) => [id, count > 0])),
                branches: Object.fromEntries(
                  Object.entries(file.b).map(([id, counts]) => [id, counts.map((count) => count > 0)]),
                ),
              },
            ];
          }),
      );
    const result = {
      engine: summarize(engineMap),
      ui: summarize(uiMap),
      merged: summarize(merged),
      hitMaps: { engine: hits(engineMap), ui: hits(uiMap), merged: hits(merged) },
      mode: 'report-only',
    };
    console.log(JSON.stringify(result, null, 2));
  } finally {
    try {
      await browser?.close();
    } finally {
      s.close();
    }
  }
}
