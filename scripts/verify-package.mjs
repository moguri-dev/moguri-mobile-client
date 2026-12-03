// Checks a packed tarball ships the built static client the phone gateway serves, and nothing else.
import { execFileSync } from "node:child_process";

const file = process.argv[2];
if (!file) { console.error("Usage: npm run verify:package -- <package.tgz>"); process.exit(2); }
let entries;
try {
  entries = execFileSync("tar", ["-tzf", file], { encoding: "utf8" }).split("\n").filter(Boolean).map((entry) => entry.replace(/^package\//, ""));
} catch (error) {
  console.error(`Could not list ${file}: ${error.message}`); process.exit(1);
}
const required = ["package.json", "dist/index.html", "dist/manifest.webmanifest", "dist/sw.js"];
const missing = required.filter((entry) => !entries.includes(entry));
if (!entries.some((entry) => /^dist\/assets\/.+\.js$/.test(entry))) missing.push("dist/assets/*.js");
const unexpected = entries.filter((entry) => !entry.startsWith("dist/") && !["package.json", "README.md", "LICENSE.md"].includes(entry));
const sourceMaps = entries.filter((entry) => entry.endsWith(".map"));
const problems = [...missing.map((e) => `missing ${e}`), ...unexpected.map((e) => `unexpected ${e}`), ...sourceMaps.map((e) => `source map ${e}`)];
if (problems.length) { console.error(`${file} is not a valid mobile client package:\n  ${problems.join("\n  ")}`); process.exit(1); }
console.log(`${file}: ${entries.length} files, built client present.`);
