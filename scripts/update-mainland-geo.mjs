// Source: DB-IP Country Lite, CC BY 4.0. Derivative: retain CN ranges only.
import { gunzipSync } from "node:zlib";
import { createHash } from "node:crypto";
import { mkdir, writeFile, rename } from "node:fs/promises";
import { addressNumber, compileMainlandRanges } from "../server/geofence.mjs";

const release = process.argv[2];
if (!/^20\d{2}-(0[1-9]|1[0-2])$/.test(release || "")) throw Error("Usage: node scripts/update-mainland-geo.mjs YYYY-MM");
const source = `https://download.db-ip.com/free/dbip-country-lite-${release}.csv.gz`;
const response = await fetch(source, { signal: AbortSignal.timeout(120000) });
if (!response.ok) throw Error("IP database download failed: " + response.status);
const compressed = Buffer.from(await response.arrayBuffer());
if (compressed.length > 20 * 1024 * 1024) throw Error("Unexpected database download size");
const csv = gunzipSync(compressed, { maxOutputLength: 100 * 1024 * 1024 }).toString("utf8");
const data = { country: "CN", release, source, sourceSha256: createHash("sha256").update(compressed).digest("hex"), license: "CC-BY-4.0", attribution: "IP Geolocation by DB-IP — https://db-ip.com/", modification: "Extracted CN IPv4/IPv6 address ranges; hex-encoded boundaries", v4: [], v6: [] };
for (const line of csv.split(/\r?\n/)) {
  if (!line.trim()) continue;
  const fields = line.split(",").map(cell => cell.replace(/^"|"$/g, ""));
  if (fields.length !== 3) throw Error("Unexpected country database CSV format");
  if (fields[2] !== "CN") continue;
  const start = addressNumber(fields[0]), end = addressNumber(fields[1]);
  if (!start || !end || start.family !== end.family) throw Error("Invalid country address range");
  const digits = start.family === 4 ? 8 : 32;
  data[start.family === 4 ? "v4" : "v6"].push([start.value.toString(16).padStart(digits,"0"), end.value.toString(16).padStart(digits,"0")]);
}
for (const rows of [data.v4,data.v6]) rows.sort((a,b) => a[0].localeCompare(b[0]));
if (data.v4.length < 100 || data.v6.length < 100) throw Error("Incomplete country database");
const matches = compileMainlandRanges(data);
if (!matches("39.106.66.43") || !matches("114.114.114.114") || matches("8.8.8.8") || matches("1.1.1.1")) throw Error("Country database sanity check failed");
const folder = new URL("../server/geo/", import.meta.url);
await mkdir(folder, { recursive: true });
const temporary = new URL("cn-ranges.json.next", folder);
await writeFile(temporary, JSON.stringify(data) + "\n");
await rename(temporary, new URL("cn-ranges.json", folder));
console.log(`Mainland database ${release}: ${data.v4.length} IPv4 and ${data.v6.length} IPv6 ranges`);
