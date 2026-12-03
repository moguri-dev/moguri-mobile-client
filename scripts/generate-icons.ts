// Renders the PWA PNG icons from public/icon.svg with Playwright's own Chromium (never the user's browser).
import { readFile, writeFile } from "node:fs/promises";
import { chromium } from "@playwright/test";

const svg = await readFile(new URL("../public/icon.svg", import.meta.url), "utf8");
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  const render = async (size: number, padding: number, background: string, file: string) => {
    await page.setViewportSize({ width: size, height: size });
    await page.setContent(`<body style="margin:0;width:${size}px;height:${size}px;display:grid;place-items:center;background:${background}">
      <div style="width:${size - padding * 2}px">${svg.replace("<svg ", '<svg style="width:100%;height:auto;display:block" ')}</div></body>`);
    await writeFile(new URL(`../public/${file}`, import.meta.url), await page.screenshot({ omitBackground: background === "transparent" }));
    console.log(`Wrote public/${file}`);
  };
  await render(192, 12, "#111015", "icon-192.png");
  await render(512, 32, "#111015", "icon-512.png");
  // Maskable icons keep the mark inside the central 80% safe zone.
  await render(512, 96, "#111015", "icon-maskable-512.png");
} finally {
  await browser.close();
}
