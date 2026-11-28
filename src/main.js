import './style.css';
import { PUZZLES } from './puzzles.js';
import { cluesForLine, cluesForPuzzle, createState, applyCell, validateSave } from './engine.js';
const $ = (s) => document.querySelector(s);
const SAVE = 'quiet-grid-v1';
let storageWarning = false, saved = {};
try {
    saved = JSON.parse(localStorage.getItem(SAVE) || '{}') || {};
}
catch {
    storageWarning = true;
}
const sessions = {}, completed = {};
for (const p of PUZZLES) {
    sessions[p.id] = validateSave(p, saved.sessions?.[p.id]) || createState(p);
    if (sessions[p.id].solved)
        completed[p.id] = true;
}
let puzzle = PUZZLES.find(p => p.id === saved.active) || PUZZLES[0], state = sessions[puzzle.id], tool = 1, selected = 0, paused = false, history = [], future = [], stroke = null;
let autoGray = saved.autoGray !== false, checkErrors = false, volume = false, lastTick = performance.now(), dialog = null;
const manualClues = new Set();
function accrueTime(force = false) { const now = performance.now(); if (!paused && !dialog && !state.solved && (force || !document.hidden))
    state.elapsedMs += Math.max(0, now - lastTick); lastTick = now; }
const formatTime = (ms) => `${Math.floor(ms / 60000).toString().padStart(2, '0')}:${Math.floor(ms / 1000 % 60).toString().padStart(2, '0')}`;
function save() { try {
    localStorage.setItem(SAVE, JSON.stringify({ active: puzzle.id, sessions, autoGray }));
}
catch {
    storageWarning = true;
} }
function message(text) { $('#status').textContent = text; }
function countCompleted() { return Object.values(sessions).filter(s => s.solved).length; }
function sound() { if (!volume)
    return; try {
    const a = new (window.AudioContext || window.webkitAudioContext)(), o = a.createOscillator(), g = a.createGain();
    o.connect(g);
    g.connect(a.destination);
    o.frequency.value = state.solved ? 740 : 390;
    g.gain.setValueAtTime(.04, a.currentTime);
    g.gain.exponentialRampToValueAtTime(.001, a.currentTime + .1);
    o.start();
    o.stop(a.currentTime + .1);
    o.onended = () => a.close();
}
catch { } }
$('#app').innerHTML = `
<header class="header"><a class="brand" href="./" aria-label="Quiet Grid home"><span class="brand-mark"><i></i><i></i><i></i><i></i></span><span>quiet grid<span class="brand-sub">A PICTURE IN EVERY PUZZLE</span></span></a><div class="header-links"><button id="help" class="text-button">How to play <span>?</span></button><a href="https://intrepion.github.io/">↗ Kata Arcade</a></div></header>
<main><section class="intro"><div><div class="eyebrow">THE ART OF PAYING ATTENTION</div><h1>A little logic.<br class="mobile-br"> A lovely discovery.</h1><p>Follow the numbers. Fill the squares. Find the picture.</p></div><div class="collection-stat"><span id="collection-count">0 / 12</span><small>PICTURES DISCOVERED</small></div></section>
<div class="workspace"><aside class="collection panel"><div class="panel-heading"><span>THE COLLECTION</span><span>01</span></div><h2>Small wonders</h2><p>Twelve original pictures.<br>Take them at your own pace.</p><div id="puzzle-list"></div><div class="collection-foot"><span class="leaf">❧</span><span>No guessing needed.<br>Every puzzle has one solution.</span></div></aside>
<section class="puzzle-panel panel"><div class="puzzle-heading"><div><span class="eyebrow" id="puzzle-level"></span><h2 id="puzzle-title"></h2></div><div class="time-wrap"><span class="timer-label">TIME</span><span id="timer">00:00</span><button id="pause" class="icon-button" aria-label="Pause puzzle">Ⅱ</button></div></div><div id="puzzle-meta"><span class="mode-pill"><i></i> CLASSIC</span><span id="grid-size"></span><span id="assist-label">Unassisted</span></div>
<div class="board-area"><div id="board" aria-label="Nonogram puzzle"></div><div id="pause-cover" hidden><span>Take your time.</span><p>Your puzzle will be right here.</p><button id="resume" class="primary">Resume puzzle</button></div></div>
<div class="tools" role="group" aria-label="Drawing tools"><button data-tool="1" class="active"><span class="fill-symbol"></span>Fill <kbd>F</kbd></button><button data-tool="2"><span class="cross-symbol">×</span>Mark <kbd>X</kbd></button><button data-tool="0"><span>⌫</span>Erase <kbd>E</kbd></button><span class="tool-divider"></span><button id="undo" aria-label="Undo last stroke">↶</button><button id="redo" aria-label="Redo stroke">↷</button></div>
<div class="board-bottom"><span id="status" role="status" aria-live="polite">A full line is a lovely place to start.</span><button id="restart" class="text-button">Start over ↻</button></div>
<div id="solved-banner" hidden><div><span class="eyebrow">PICTURE DISCOVERED</span><h3 id="revealed-name"></h3><p id="solved-description"></p></div><button id="next" class="primary">Next puzzle →</button></div></section>
<aside class="guide"><div class="note-card"><span class="eyebrow">ONE SMALL RULE</span><h2>Numbers tell<br>a story.</h2><div class="example"><span>2</span><span>1</span><i class="ink"></i><i class="ink"></i><i>×</i><i class="ink"></i><i>×</i></div><p><strong>2, 1</strong> means two filled squares, a gap, then one filled square. Read clues in order.</p><a href="#" id="guide-help">Learn the logic <span>↗</span></a></div><div class="assist-card"><span class="eyebrow">MAKE YOURSELF COMFORTABLE</span><label><span>Auto-gray completed lines</span><input id="auto-gray" type="checkbox" ${autoGray ? 'checked' : ''}></label><label><span>Check incorrect fills</span><input id="check-errors" type="checkbox"></label><label><span>Soft sounds</span><input id="sound" type="checkbox"></label><button id="hint" class="hint-button">✧ Reveal one row + column</button><p>Hints and error checks mark a solve as assisted. No lives. No time penalties.</p></div><div class="shortcut-note"><span>QUICK CONTROLS</span><p>Click & drag to draw.<br>Right-click or Shift for ×.<br>Arrow keys move; Space draws.<br>Ctrl/⌘ Z undoes a stroke.</p></div></aside></div>
<footer><span>Made for a quieter kind of play.</span><span>Inspired by Classic Picross · Original puzzles & artwork</span><a href="https://github.com/intrepion/kata-inspired-by-picross-codex-dot">Source & research ↗</a></footer></main>
<dialog id="modal" aria-labelledby="modal-title"><div class="dialog-content" id="dialog-content"></div></dialog>`;
function renderList() { const groups = [5, 10, 15, 20]; $('#puzzle-list').innerHTML = groups.map(w => { const list = PUZZLES.filter(p => p.width === w); if (!list.length)
    return ''; return `<div class="puzzle-group"><div class="group-label"><span>${w} × ${list[0].height}</span><span>${w === 5 ? 'A gentle start' : w === 10 ? 'Find your rhythm' : w === 15 ? 'Look a little closer' : 'The long view'}</span></div><div class="puzzle-buttons">${list.map(p => `<button data-puzzle="${p.id}" class="${p.id === puzzle.id ? 'current' : ''} ${sessions[p.id].solved ? 'complete' : ''}" aria-label="Puzzle ${PUZZLES.indexOf(p) + 1}, ${p.width} by ${p.height}${sessions[p.id].solved ? ', solved' : ''}" ${p.id === puzzle.id ? 'aria-current="true"' : ''}><span>${sessions[p.id].solved ? '✓' : String(PUZZLES.indexOf(p) + 1).padStart(2, '0')}</span><small>${sessions[p.id].solved ? p.title : '???'}</small></button>`).join('')}</div></div>`; }).join(''); $('#collection-count').textContent = `${countCompleted()} / ${PUZZLES.length}`; document.querySelectorAll('[data-puzzle]').forEach(el => el.onclick = () => choose(el.dataset.puzzle)); }
// Preserve the browser’s original Web IDL number-to-string conversion for CSS custom properties.
function renderBoard() {
    const clues = cluesForPuzzle(puzzle);
    const w = puzzle.width, h = puzzle.height;
    $('#board').style.setProperty('--cols', w);
    $('#board').style.setProperty('--rows', h);
    $('#board').className = `size-${w}`;
    $('#board').innerHTML = `<div class="corner"><span>${String(PUZZLES.indexOf(puzzle) + 1).padStart(2, '0')}</span></div><div class="col-clues">${clues.cols.map((c, i) => `<button class="clue col-clue" data-line="c${i}" aria-label="Column ${i + 1} clues ${c.join(', ')}">${c.map(v => `<span>${v}</span>`).join('')}</button>`).join('')}</div><div class="row-clues">${clues.rows.map((r, i) => `<button class="clue row-clue" data-line="r${i}" aria-label="Row ${i + 1} clues ${r.join(', ')}">${r.map(v => `<span>${v}</span>`).join('')}</button>`).join('')}</div><div class="cells" role="grid" aria-label="Puzzle cells" aria-rowcount="${h}" aria-colcount="${w}">${Array.from({ length: w * h }, (_, i) => `<button class="cell ${(i % w + 1) % 5 === 0 ? 'fifth-col' : ''} ${(Math.floor(i / w) + 1) % 5 === 0 ? 'fifth-row' : ''}" role="gridcell" data-cell="${i}" aria-rowindex="${Math.floor(i / w) + 1}" aria-colindex="${i % w + 1}" tabindex="${i === selected ? 0 : -1}"></button>`).join('')}</div>`;
    $('#board').oncontextmenu = e => e.preventDefault();
    $('#board').onfocusin = e => { const cell = e.target.closest('[data-cell]'); if (cell)
        selected = Number(cell.dataset.cell); };
    $('#board').onpointerdown = e => { if (!e.isPrimary || ![0, 2].includes(e.button))
        return; endStroke(); const cell = e.target.closest('[data-cell]'); if (!cell)
        return; if (paused || dialog || state.solved)
        return; e.preventDefault(); const i = Number(cell.dataset.cell); selected = i; cell.focus({ preventScroll: true }); const value = e.button === 2 || e.shiftKey ? 2 : tool; stroke = { before: [...state.cells], value: state.cells[i] === value ? 0 : value, visited: new Set() }; paint(i); };
    $('#board').onpointermove = e => { const cell = document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-cell]'); if (cell && $('#board').contains(cell)) {
        const i = Number(cell.dataset.cell);
        highlight(i);
        if (stroke)
            paint(i);
    } };
    $('#board').onpointerleave = () => highlight(-1);
    $('#board').querySelectorAll('.clue').forEach(el => el.onclick = () => { if (autoGray || paused || state.solved)
        return; const k = el.dataset.line; manualClues.has(k) ? manualClues.delete(k) : manualClues.add(k); update(); });
    update();
}
function highlight(i) { const r = Math.floor(i / puzzle.width), c = i % puzzle.width; document.querySelectorAll('.clue').forEach(el => el.classList.toggle('highlight', el.dataset.line === `r${r}` || el.dataset.line === `c${c}`)); }
function endStroke() { if (!stroke)
    return; if (stroke.before.some((v, i) => v !== state.cells[i])) {
    history.push(stroke.before);
    if (history.length > 100)
        history.shift();
    future = [];
} stroke = null; update(); save(); }
document.addEventListener('pointerup', endStroke);
document.addEventListener('pointercancel', endStroke);
window.addEventListener('blur', () => { accrueTime(); endStroke(); if (!state.solved)
    paused = true; update(); });
function paint(i) { accrueTime(); if (!stroke || stroke.visited.has(i) || state.solved)
    return; stroke.visited.add(i); let v = stroke.value; if (checkErrors && v === 1 && !puzzle.solution[Math.floor(i / puzzle.width)][i % puzzle.width]) {
    state.assisted = true;
    v = 2;
    message('That square is empty. Marked ×.');
} if (applyCell(puzzle, state, i, v)) {
    sound();
    if (state.solved) {
        message('Every square found its place. Beautifully done.');
        completed[puzzle.id] = true;
        renderList();
    }
    update();
} }
function update() { const w = puzzle.width, clues = cluesForPuzzle(puzzle); document.querySelectorAll('[data-cell]').forEach(el => { const i = Number(el.dataset.cell), v = state.cells[i]; el.classList.toggle('filled', v === 1); el.classList.toggle('marked', v === 2); el.textContent = v === 2 ? '×' : ''; el.setAttribute('aria-label', `Row ${Math.floor(i / w) + 1}, column ${i % w + 1}, ${v === 1 ? 'filled' : v === 2 ? 'marked empty' : 'unknown'}`); el.tabIndex = i === selected ? 0 : -1; }); document.querySelectorAll('.clue').forEach(el => { const axis = el.dataset.line[0], i = Number(el.dataset.line.slice(1)), line = axis === 'r' ? state.cells.slice(i * w, (i + 1) * w) : Array.from({ length: puzzle.height }, (_, r) => state.cells[r * w + i]); const expected = axis === 'r' ? clues.rows[i] : clues.cols[i]; const done = JSON.stringify(cluesForLine(line.map(v => v === 1 ? 1 : 0))) === JSON.stringify(expected); el.classList.toggle('done', autoGray ? done : manualClues.has(el.dataset.line)); el.setAttribute('aria-pressed', String(autoGray ? done : manualClues.has(el.dataset.line))); }); $('#timer').textContent = formatTime(state.elapsedMs); $('#pause-cover').hidden = !paused; $('#pause').textContent = paused ? '▶' : 'Ⅱ'; $('#pause').setAttribute('aria-label', paused ? 'Resume puzzle' : 'Pause puzzle'); $('#board').inert = paused; $('#undo').disabled = !history.length || paused; $('#redo').disabled = !future.length || paused; $('#hint').disabled = paused || !!dialog || state.cells.some(v => v !== 0) || state.solved; $('#assist-label').textContent = state.assisted ? 'Assisted' : 'Unassisted'; $('#puzzle-level').textContent = `PUZZLE ${String(PUZZLES.indexOf(puzzle) + 1).padStart(2, '0')} / ${puzzle.width === 5 ? 'BEGINNER' : puzzle.width === 10 ? 'INTERMEDIATE' : 'CHALLENGING'}`; $('#puzzle-title').textContent = state.solved ? puzzle.title : 'What will you discover?'; $('#grid-size').textContent = `${puzzle.width} × ${puzzle.height} squares`; $('#solved-banner').hidden = !state.solved; $('#revealed-name').textContent = puzzle.title; $('#solved-description').textContent = `${puzzle.subtitle} · ${formatTime(state.elapsedMs)} · ${state.assisted ? 'Assisted' : 'Unassisted'}`; $('#board').classList.toggle('solved', state.solved); $('#board').style.setProperty('--reveal', puzzle.color || '#398b64'); document.querySelectorAll('[data-tool]').forEach(el => { el.classList.toggle('active', Number(el.dataset.tool) === tool); el.setAttribute('aria-pressed', String(Number(el.dataset.tool) === tool)); }); }
function choose(id) { accrueTime(); endStroke(); save(); puzzle = PUZZLES.find(p => p.id === id) || PUZZLES[0]; state = sessions[puzzle.id]; if (checkErrors && !state.solved)
    state.assisted = true; history = []; future = []; manualClues.clear(); selected = 0; paused = false; lastTick = performance.now(); renderList(); renderBoard(); message(storageWarning ? 'Browser storage is unavailable; keep this tab open.' : 'A full line is a lovely place to start.'); save(); }
function undo() { endStroke(); if (!history.length || paused)
    return; future.push([...state.cells]); state.cells = history.pop(); state.solved = false; renderList(); update(); save(); message('Last stroke undone.'); }
function redo() { endStroke(); if (!future.length || paused)
    return; history.push([...state.cells]); const next = future.pop(); state.cells = Array(next.length).fill(0); for (let i = 0; i < next.length; i++)
    applyCell(puzzle, state, i, next[i]); renderList(); update(); save(); }
function openDialog(html) { accrueTime(); endStroke(); dialog = $('#modal'); $('#dialog-content').innerHTML = html; dialog.showModal(); lastTick = performance.now(); dialog.querySelectorAll('[data-close]').forEach(el => el.onclick = () => dialog.close()); }
$('#modal').addEventListener('close', () => { dialog = null; lastTick = performance.now(); });
function showHelp() { openDialog(`<button class="dialog-close icon-button" data-close aria-label="Close instructions">×</button><span class="eyebrow">WELCOME TO QUIET GRID</span><h2 id="modal-title">A picture hidden in numbers.</h2><p>This is a Classic Picross-inspired nonogram. Fill squares to match the clues at the top and left. There is only one answer, and every puzzle can be solved with logic.</p><ol><li><strong>Read in order.</strong> Row clues go left to right. Column clues go top to bottom.</li><li><strong>Keep a gap.</strong> A clue of 2, 1 means a run of two filled squares, at least one empty square, then a run of one.</li><li><strong>Mark what is empty.</strong> Use × as a note. You do not need to mark every empty square to finish.</li><li><strong>Look for overlap.</strong> A 4 in a five-square line must fill the middle three squares, wherever it starts.</li></ol><h3>Your controls</h3><p>Click or drag to draw. Click a square of the same type to erase. Right-click or hold Shift for ×. F / X / E selects fill / mark / erase. Arrow keys move; Space or Enter draws. Ctrl/⌘ Z undoes, Ctrl/⌘ Y redoes. Escape pauses.</p><p class="fine">Auto-gray compares your current line with its clues, not the hidden answer. Turn it off to manually toggle clue lines. Optional error checks replace wrong fills with ×. Start-only row + column hints and error checks count as assistance. No lives, time limit, or penalties. Saves stay in this browser.</p><button class="primary" data-close>Let’s find a picture →</button>`); }
$('#help').onclick = showHelp;
$('#guide-help').onclick = e => { e.preventDefault(); showHelp(); };
$('#pause').onclick = () => { accrueTime(); endStroke(); paused = !paused; lastTick = performance.now(); update(); save(); };
$('#resume').onclick = () => { paused = false; lastTick = performance.now(); update(); };
$('#restart').onclick = () => { openDialog(`<span class="eyebrow">A FRESH SHEET</span><h2 id="modal-title">Start this puzzle over?</h2><p>This clears only the current puzzle’s marks and time. Your other puzzles stay saved.</p><div class="dialog-actions"><button data-close>Keep playing</button><button id="confirm-restart" class="primary">Start over</button></div>`); $('#confirm-restart').onclick = () => { sessions[puzzle.id] = createState(puzzle); dialog.close(); choose(puzzle.id); }; };
$('#hint').onclick = () => { if (paused || dialog || state.cells.some(v => v !== 0))
    return; openDialog(`<span class="eyebrow">A LITTLE HEAD START</span><h2 id="modal-title">Reveal a row and a column?</h2><p>One random row and column will be filled and marked correctly. This puzzle will be labeled assisted, even if you undo the hint.</p><div class="dialog-actions"><button data-close>Not now</button><button id="confirm-hint" class="primary">Reveal lines</button></div>`); $('#confirm-hint').onclick = () => { history.push([...state.cells]); future = []; state.assisted = true; const r = Math.floor(Math.random() * puzzle.height), c = Math.floor(Math.random() * puzzle.width); for (let i = 0; i < state.cells.length; i++) {
    if (Math.floor(i / puzzle.width) === r || i % puzzle.width === c)
        applyCell(puzzle, state, i, puzzle.solution[Math.floor(i / puzzle.width)][i % puzzle.width] ? 1 : 2);
} dialog.close(); renderList(); update(); save(); message(`Row ${r + 1} and column ${c + 1} revealed.`); }; };
$('#next').onclick = () => choose(PUZZLES[(PUZZLES.indexOf(puzzle) + 1) % PUZZLES.length].id);
$('#auto-gray').onchange = e => { autoGray = e.target.checked; manualClues.clear(); update(); save(); };
$('#check-errors').onchange = e => { checkErrors = e.target.checked; if (checkErrors && !state.solved) {
    state.assisted = true;
    save();
    update();
} };
$('#sound').onchange = e => { volume = e.target.checked; sound(); };
$('#undo').onclick = undo;
$('#redo').onclick = redo;
document.querySelectorAll('[data-tool]').forEach(el => el.onclick = () => { tool = Number(el.dataset.tool); update(); });
document.addEventListener('keydown', e => { if (dialog)
    return; const tag = e.target.tagName; if (['INPUT', 'SELECT', 'TEXTAREA'].includes(tag))
    return; if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
    e.preventDefault();
    e.shiftKey ? redo() : undo();
    return;
} if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
    e.preventDefault();
    redo();
    return;
} if (e.key === 'Escape') {
    e.preventDefault();
    $('#pause').click();
    return;
} if (paused)
    return; if (e.target.matches('[data-cell]'))
    selected = Number(e.target.dataset.cell); if (['f', 'x', 'e'].includes(e.key.toLowerCase())) {
    tool = { f: 1, x: 2, e: 0 }[e.key.toLowerCase()];
    update();
    return;
} const moves = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -puzzle.width, ArrowDown: puzzle.width }; if (e.key in moves) {
    e.preventDefault();
    const row = Math.floor(selected / puzzle.width), col = selected % puzzle.width;
    selected = e.key === 'ArrowLeft' ? row * puzzle.width + Math.max(0, col - 1) : e.key === 'ArrowRight' ? row * puzzle.width + Math.min(puzzle.width - 1, col + 1) : Math.max(0, Math.min(state.cells.length - 1, selected + moves[e.key]));
    update();
    $(`[data-cell="${selected}"]`).focus({ preventScroll: true });
    highlight(selected);
    return;
} if ((e.key === ' ' || e.key === 'Enter') && e.target.matches('[data-cell]')) {
    e.preventDefault();
    if (state.solved)
        return;
    const v = e.shiftKey ? 2 : tool;
    stroke = { before: [...state.cells], value: state.cells[selected] === v ? 0 : v, visited: new Set() };
    paint(selected);
    endStroke();
} });
setInterval(() => { accrueTime(); $('#timer').textContent = formatTime(state.elapsedMs); save(); }, 1000);
document.addEventListener('visibilitychange', () => { if (document.hidden) {
    accrueTime(true);
    endStroke();
    if (!state.solved)
        paused = true;
    save();
    update();
} lastTick = performance.now(); });
window.addEventListener('pagehide', () => { accrueTime(true); save(); });
choose(puzzle.id);
