export type Cell = 0|1|2;
export type PuzzleShape = {width:number;height:number;solution:readonly (readonly number[])[]};
export type Puzzle = PuzzleShape & {id:string;title:string;subtitle:string;color:string};
export type GridState = {cells:Cell[];elapsedMs:number;solved:boolean;assisted:boolean};
type SavedGridFields = {cells:unknown;elapsedMs:number;assisted?:unknown};
type SolverCell = -1|0|1;

/** Pure, dependency-free nonogram rules. Cell values: 0 unknown, 1 ink, 2 cross. */
export function cluesForLine(line:readonly number[]) {
  const clues = [];
  let run = 0;
  for (const cell of line) {
    if (cell === 1) run++;
    else if (run) { clues.push(run); run = 0; }
  }
  if (run) clues.push(run);
  return clues.length ? clues : [0];
}

export function cluesForPuzzle(puzzle:PuzzleShape) {
  return {
    rows: puzzle.solution.map(cluesForLine),
    cols: Array.from({ length: puzzle.width }, (_, x) =>
      cluesForLine(puzzle.solution.map(row => row[x]))),
  };
}

export function createState(puzzle:PuzzleShape):GridState {
  return { cells: Array(puzzle.width * puzzle.height).fill(0), elapsedMs: 0, solved: false, assisted: false };
}

export function isSolved(puzzle:PuzzleShape, cells:unknown) {
  if (!Array.isArray(cells) || cells.length !== puzzle.width * puzzle.height) return false;
  return Array.from(cells).every((cell, index) =>
    [0, 1, 2].includes(cell) &&
    (cell === 1) === (puzzle.solution[Math.floor(index / puzzle.width)][index % puzzle.width] === 1));
}

export function applyCell(puzzle:PuzzleShape, state:GridState, index:number, value:Cell) {
  if (!Number.isInteger(index) || index < 0 || index >= puzzle.width * puzzle.height ||
      ![0, 1, 2].includes(value) || state.cells[index] === value) return false;
  state.cells[index] = value;
  state.solved = isSolved(puzzle, state.cells);
  return true;
}

/** Reject corrupt, incompatible or unbounded saves. Never trust a saved completion flag. */
// The public boundary accepts arbitrary input; the implementation validates every declared field.
export function validateSave(puzzle:PuzzleShape, raw:unknown):GridState|null {
  if (!raw || typeof raw !== 'object' || !Array.isArray((raw as SavedGridFields).cells) ||
      ((raw as SavedGridFields).cells as number[]).length !== puzzle.width * puzzle.height ||
      !Array.from((raw as SavedGridFields).cells as number[]).every(cell => Number.isInteger(cell) && cell >= 0 && cell <= 2) ||
      !Number.isFinite((raw as SavedGridFields).elapsedMs) || (raw as SavedGridFields).elapsedMs < 0 || (raw as SavedGridFields).elapsedMs > 315360000000 ||
      ((raw as SavedGridFields).assisted !== undefined && typeof (raw as SavedGridFields).assisted !== 'boolean')) return null;
  const cells = [...(raw as SavedGridFields).cells as Cell[]] as Cell[];
  return { cells, elapsedMs: Math.floor((raw as SavedGridFields).elapsedMs), solved: isSolved(puzzle, cells), assisted: (raw as SavedGridFields).assisted === true };
}

/** Enumerate line placements. Solver cells use -1 unknown, 0 empty, 1 filled. */
export function linePatterns(length:number, clues:readonly number[]): (0|1)[][] {
  const runs = clues.length === 1 && clues[0] === 0 ? [] : clues;
  if (!Number.isInteger(length) || length < 0 || length > 30 ||
      !runs.every(n => Number.isInteger(n) && n > 0)) return [];
  if (!runs.length) return [Array(length).fill(0)];
  const result:(0|1)[][] = [];
  function visit(runIndex:number, start:number, line:(0|1)[]) {
    const remaining = runs.slice(runIndex).reduce((a, b) => a + b, 0) + runs.length - runIndex - 1;
    for (let offset = start; offset <= length - remaining; offset++) {
      const next = [...line];
      next.fill(1, offset, offset + runs[runIndex]);
      if (runIndex === runs.length - 1) result.push(next);
      else visit(runIndex + 1, offset + runs[runIndex] + 1, next);
    }
  }
  visit(0, 0, Array(length).fill(0));
  return result;
}

/** Repeated line consensus only: no search, guessing, or access to the solution. */
export function solveByDeduction(width:number, height:number, rowClues:readonly (readonly number[])[], colClues:readonly (readonly number[])[]) {
  const cells:SolverCell[] = Array(width * height).fill(-1);
  const lines = [
    ...rowClues.map((clue, y) => ({ indexes: Array.from({ length: width }, (_, x) => y * width + x), patterns: linePatterns(width, clue) })),
    ...colClues.map((clue, x) => ({ indexes: Array.from({ length: height }, (_, y) => y * width + x), patterns: linePatterns(height, clue) })),
  ];
  let changed = true;
  let passes = 0;
  while (changed) {
    changed = false;
    passes++;
    for (const line of lines) {
      line.patterns = line.patterns.filter(pattern =>
        line.indexes.every((index, offset) => cells[index] === -1 || cells[index] === pattern[offset]));
      if (!line.patterns.length) return { solved: false, contradiction: true, cells, passes };
      line.indexes.forEach((index, offset) => {
        if (cells[index] === -1 && line.patterns.every(pattern => pattern[offset] === line.patterns[0][offset])) {
          cells[index] = line.patterns[0][offset];
          changed = true;
        }
      });
    }
  }
  return { solved: cells.every(cell => cell !== -1), contradiction: false, cells, passes };
}
