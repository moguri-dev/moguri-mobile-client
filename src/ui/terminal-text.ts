const MAX_LINES = 1500;
// CSI, OSC (ended by BEL or ST), and the two-byte escapes shells emit for charsets and keypad modes.
const ESCAPES = /\u001b\[[0-?]*[ -/]*[@-~]|\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)?|\u001b[()][0-9A-Za-z]|\u001b[=>78cDEHMNOZ]/g;

/**
 * Terminal output as plain lines: colors and cursor moves are dropped, a carriage return rewrites the line and a backspace
 * removes one character. Full-screen programs (editors, pagers) need the terminal on your computer.
 */
export function plainTerminal(data: string): string {
  const lines: string[] = [""];
  let column = 0;
  for (const char of data.replace(ESCAPES, "")) {
    const row = lines.length - 1, line = lines[row]!;
    if (char === "\n") { lines.push(""); column = 0; }
    else if (char === "\r") column = 0;
    else if (char === "\b") column = Math.max(0, column - 1);
    else if (char === "\t") { const width = 8 - column % 8; lines[row] = line.slice(0, column).padEnd(column) + " ".repeat(width) + line.slice(column + width); column += width; }
    else if (char >= " " && char !== "\u007f") { lines[row] = line.slice(0, column).padEnd(column) + char + line.slice(column + 1); column++; }
  }
  return lines.slice(-MAX_LINES).map((line) => line.trimEnd()).join("\n");
}

/** Adds a chunk read at `baseOffset` to what was already read up to `offset`; a gap means older output was dropped. */
export function appendChunk(current: { data: string; offset: number }, chunk: { data: string; baseOffset: number; nextOffset: number }, limit = 400_000): { data: string; offset: number } {
  const data = chunk.baseOffset > current.offset ? chunk.data : current.data + chunk.data;
  return { data: data.length > limit ? data.slice(-limit) : data, offset: chunk.nextOffset };
}
