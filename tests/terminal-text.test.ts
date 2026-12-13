import { describe, expect, it } from "vitest";
import { appendChunk, plainTerminal } from "../src/ui/terminal-text.ts";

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
});
