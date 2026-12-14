// Fails when i18n/th.json and i18n/en.json do not define the same keys.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const load = (lang) =>
  JSON.parse(readFileSync(fileURLToPath(new URL(`../../i18n/${lang}.json`, import.meta.url)), "utf8"));
const th = new Set(Object.keys(load("th")));
const en = new Set(Object.keys(load("en")));
const missing = [
  ...[...th].filter((k) => !en.has(k)).map((k) => `en.json is missing ${k}`),
  ...[...en].filter((k) => !th.has(k)).map((k) => `th.json is missing ${k}`),
];
if (missing.length > 0) {
  console.error(missing.join("\n"));
  process.exit(1);
}
console.log(`i18n ok: ${th.size} keys`);
