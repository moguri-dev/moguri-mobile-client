import { describe, expect, it } from "vitest";
import { appendChunk, plainTerminal, shortenFolder, terminalView } from "../src/ui/terminal-text.ts";

describe("terminal output as plain text", () => {
  it("drops colors, cursor moves and window titles", () => {
    expect(plainTerminal("\u001b]0;generated title\u0007\u001b[1;32mfixture\u001b[0m $ ls\r\n\u001b[?2004hdemo.txt\r\n")).toBe("fixture $ ls\ndemo.txt\n");
  });
  it("lets a carriage return rewrite the line and a backspace remove a character", () => {
    expect(plainTerminal("progress 10%\rprogress 99%\r\ndone")).toBe("progress 99%\ndone");
    expect(plainTerminal("lss\b \b\r\n")).toBe("ls\n");
  });
  it("keeps only the newest lines", () => {
    const text = plainTerminal(Array.from({ length: 1600 }, (_, index) => `line ${index}`).join("\n"));
    expect(text.split("\n")).toHaveLength(1500);
    expect(text.endsWith("line 1599")).toBe(true);
  });
  it("appends a chunk, and starts over when older output was dropped", () => {
    expect(appendChunk({ data: "ab", offset: 2 }, { data: "cd", baseOffset: 2, nextOffset: 4 })).toEqual({ data: "abcd", offset: 4 });
    expect(appendChunk({ data: "ab", offset: 2 }, { data: "yz", baseOffset: 10, nextOffset: 12 })).toEqual({ data: "yz", offset: 12 });
    expect(appendChunk({ data: "abcd", offset: 4 }, { data: "ef", baseOffset: 4, nextOffset: 6 }, 3)).toEqual({ data: "def", offset: 6 });
  });
  it("applies the cursor moves a shell edits its command line with", () => {
    expect(terminalView("$ lx\u001b[D\u001b[Ks", { cols: 40 })).toEqual({ before: "$ ls", after: "" });
    expect(terminalView("$ git\u001b[3D", { cols: 40 })).toEqual({ before: "$ ", after: "git" });
    expect(terminalView("old screen\r\nmore\u001b[H\u001b[2J$ ", { cols: 40 }).before).toBe("$ ");
  });
  it("joins the rows a shell wrapped, so the phone wraps them at its own width", () => {
    expect(terminalView("abcdefghij\r\n$ ", { cols: 4 })).toEqual({ before: "abcdefghij\n$ ", after: "" });
    // zsh fills the row to end an unfinished line, then goes back to its start.
    expect(terminalView(`%${" ".repeat(9)}\r \r$ `, { cols: 10 }).before).toBe("$ ");
  });
  it("waits for the rest of an escape that a read cut off", () => {
    expect(terminalView("$ \u001b[3", { cols: 40 }).before).toBe("$ ");
  });
  it("shortens the session's folder in both of its forms and leaves other paths alone", () => {
    const folder = "/Users/sample/workspace/.worktrees/demo-branch";
    expect(shortenFolder(`sample ${folder} $ cat ~/workspace/.worktrees/demo-branch/a.ts`, folder)).toBe("sample …/demo-branch $ cat …/demo-branch/a.ts");
    expect(shortenFolder(`${folder}-two /srv${folder}`, folder)).toBe(`${folder}-two /srv${folder}`);
    expect(shortenFolder("/tmp/demo", "/tmp/demo")).toBe("/tmp/demo");
    expect(shortenFolder("unchanged", null)).toBe("unchanged");
  });
});
