const MAX_LINES = 1500;
/** The longest escape that may still be waiting for its end at the edge of a chunk. */
const ESCAPE = /\u001b(?:\[([0-?]*)[ -/]*([@-~])|\][^\u0007\u001b]*(?:\u0007|\u001b\\)?|[()][0-9A-Za-z]|[=>78cDEHMNOZ])/y;

interface Row { cells: string[]; /** The shell ran out of width here, so the next row continues this line. */ wrapped: boolean }
export interface TerminalView { before: string; after: string }

/**
 * Terminal output as plain text around the cursor. Colors are dropped; the cursor moves that shells use to edit a command line are applied.
 * Rows that the shell wrapped at `cols` are joined again, so a narrow screen can wrap them at its own width. Full-screen programs (editors,
 * pagers) need the terminal on your computer.
 */
export function terminalView(data: string, { cols = Infinity, rows = 24 }: { cols?: number; rows?: number } = {}): TerminalView {
  const lines: Row[] = [{ cells: [], wrapped: false }];
  let row = 0, column = 0, top = 0;
  const line = (): Row => { while (lines.length <= row) lines.push({ cells: [], wrapped: false }); return lines[row]!; };
  const down = () => { row++; line(); top = Math.max(top, row - rows + 1); };
  const put = (char: string) => {
    if (column >= cols) { line().wrapped = true; column = 0; down(); }
    const { cells } = line();
    while (cells.length < column) cells.push(" ");
    cells[column++] = char;
  };
  const control = (parameters: string, code: string) => {
    const [first, second] = parameters.split(";").map((value) => Number.parseInt(value, 10) || 0), count = Math.max(1, first ?? 0);
    const edge = Math.min(column, cols - 1), { cells } = line();
    if (code === "A") row = Math.max(top, row - count);
    else if (code === "B") for (let step = 0; step < count && row < top + rows - 1; step++) { row++; line(); }
    else if (code === "C") column = Math.min(cols - 1, column + count);
    else if (code === "D") column = Math.max(0, edge - count);
    else if (code === "G") column = count - 1;
    else if (code === "H" || code === "f") { row = top + Math.min(rows, count) - 1; column = Math.max(1, second ?? 0) - 1; line(); }
    else if (code === "K") {
      if (first === 1 || first === 2) cells.fill(" ", 0, Math.min(cells.length, column + 1));
      if (!first || first === 2) { cells.length = Math.min(cells.length, first === 2 ? 0 : column); lines[row]!.wrapped = false; }
    } else if (code === "J" && (!first || first === 2)) {
      if (first === 2) row = top;
      lines.length = row + 1;
      lines[row] = { cells: first === 2 ? [] : cells.slice(0, column), wrapped: false };
    } else if (code === "P") cells.splice(column, count);
    else if (code === "@") cells.splice(column, 0, ...Array<string>(Math.min(count, 500)).fill(" "));
    else if (code === "X") for (let index = column; index < Math.min(cells.length, column + count); index++) cells[index] = " ";
  };
  for (let index = 0; index < data.length;) {
    if (data[index] === "\u001b") {
      ESCAPE.lastIndex = index;
      const match = ESCAPE.exec(data);
      // An escape cut off at the end of the output is completed by the next read.
      if (!match) { if (/^\u001b(?:\[[0-?]*[ -/]*)?$/.test(data.slice(index))) break; index++; continue; }
      if (match[2]) control(match[1]!, match[2]);
      index = ESCAPE.lastIndex;
      continue;
    }
    const char = String.fromCodePoint(data.codePointAt(index)!);
    index += char.length;
    // A terminal sends "\r\n"; an agent command's kept output has only "\n".
    if (char === "\n") { column = 0; down(); }
    else if (char === "\r") column = 0;
    else if (char === "\b") column = Math.max(0, Math.min(column, cols - 1) - 1);
    else if (char === "\t") { const next = Math.min(cols - 1, column + 8 - column % 8); while (column < next) put(line().cells[column] ?? " "); }
    else if (char >= " " && char !== "\u007f") put(char);
    if (lines.length > MAX_LINES * 2) { const drop = lines.length - MAX_LINES; lines.splice(0, drop); row -= drop; top = Math.max(0, top - drop); }
  }
  const render = (entry: Row, from = 0, to = entry.cells.length) => entry.cells.slice(from, to).join("");
  const end = (entry: Row, last: boolean) => last ? "" : entry.wrapped ? "" : "\n";
  let before = "", after = "";
  for (let index = Math.max(0, lines.length - MAX_LINES); index < lines.length; index++) {
    const entry = lines[index]!, last = index === lines.length - 1;
    const tidy = (text: string) => entry.wrapped ? text : text.trimEnd();
    if (index < row) before += tidy(render(entry)) + end(entry, last);
    else if (index === row) {
      before += render(entry, 0, column).padEnd(Number.isFinite(cols) ? Math.min(column, cols) : column);
      after += tidy(render(entry, column)) + end(entry, last);
    } else after += tidy(render(entry)) + end(entry, last);
  }
  return { before, after };
}

/** Finished output, such as one agent command's, as plain text. */
export function plainTerminal(data: string): string {
  const { before, after } = terminalView(data);
  return before.replace(/[ \t]+$/, "") + after;
}

/** Writes the session's own folder as `…/name`, in its full form and in the `~` form that prompts use. Other paths stay as they are. */
export function shortenFolder(text: string, folder: string | null): string {
  const name = folder?.split("/").filter(Boolean).at(-1);
  if (!folder || !name || !folder.startsWith("/") || folder.split("/").length < 4) return text;
  const home = folder.replace(/^\/(?:Users|home)\/[^/]+(?=\/)/, "~");
  return [...new Set([folder, home])].reduce((result, path) => result.replace(new RegExp(`(?<![\\w./~-])${path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w.-])`, "g"), () => `…/${name}`), text);
}

/** Adds a chunk read at `baseOffset` to what was already read up to `offset`; a gap means older output was dropped. */
export function appendChunk(current: { data: string; offset: number }, chunk: { data: string; baseOffset: number; nextOffset: number }, limit = 400_000): { data: string; offset: number } {
  const data = chunk.baseOffset > current.offset ? chunk.data : current.data + chunk.data;
  return { data: data.length > limit ? data.slice(-limit) : data, offset: chunk.nextOffset };
}
