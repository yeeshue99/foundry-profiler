#!/usr/bin/env node
/**
 * Build a Foundry-installable release archive.
 *
 * Produces:
 *   dist/module.zip   — the module files at the archive root
 *   dist/module.json  — a copy of the manifest (for the release page)
 *
 * Implemented as a self-contained, zero-dependency ZIP writer using Node's
 * built-in `zlib`. This avoids shelling out to `zip` / `Compress-Archive` and,
 * crucially, always writes forward-slash entry names so the archive extracts
 * correctly on every platform and in Foundry's package installer (Windows
 * PowerShell's Compress-Archive writes backslashes, which Foundry mishandles).
 *
 * Usage: node tools/package.mjs   (or: npm run package)
 */

import { readFileSync, writeFileSync, mkdirSync, rmSync, existsSync, readdirSync, statSync } from "node:fs";
import { deflateRawSync } from "node:zlib";
import { fileURLToPath } from "node:url";
import path from "node:path";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// Files/folders that ship to end users. Everything else (tests, tools, CI,
// node_modules, dist, .git) is intentionally excluded.
const INCLUDE = ["module.json", "README.md", "LICENSE", "scripts", "styles", "templates", "lang"];

let CRC_TABLE = null;
function crc32(buf) {
  if (!CRC_TABLE) {
    CRC_TABLE = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      CRC_TABLE[n] = c >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) crc = CRC_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function dosDateTime(d) {
  const time = ((d.getHours() & 0x1f) << 11) | ((d.getMinutes() & 0x3f) << 5) | ((d.getSeconds() >> 1) & 0x1f);
  const date = (((d.getFullYear() - 1980) & 0x7f) << 9) | (((d.getMonth() + 1) & 0xf) << 5) | (d.getDate() & 0x1f);
  return { time: time & 0xffff, date: date & 0xffff };
}

/** Recursively collect files under an INCLUDE entry as { abs, name } pairs. */
function collect(entry) {
  const out = [];
  const recurse = (p) => {
    const st = statSync(p);
    if (st.isDirectory()) {
      for (const name of readdirSync(p).sort()) recurse(path.join(p, name));
    } else {
      out.push({ abs: p, name: path.relative(ROOT, p).split(path.sep).join("/") });
    }
  };
  recurse(path.join(ROOT, entry));
  return out;
}

function buildZip(files) {
  const body = [];
  const central = [];
  let offset = 0;
  const { time, date } = dosDateTime(new Date());

  for (const f of files) {
    const data = readFileSync(f.abs);
    const comp = deflateRawSync(data);
    const crc = crc32(data);
    const nameBuf = Buffer.from(f.name, "utf8");

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); // local file header signature
    local.writeUInt16LE(20, 4); // version needed to extract
    local.writeUInt16LE(0x0800, 6); // general purpose flag: UTF-8 names
    local.writeUInt16LE(8, 8); // compression method: deflate
    local.writeUInt16LE(time, 10);
    local.writeUInt16LE(date, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(comp.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28); // extra field length
    body.push(local, nameBuf, comp);

    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0); // central directory header signature
    cd.writeUInt16LE(20, 4); // version made by
    cd.writeUInt16LE(20, 6); // version needed
    cd.writeUInt16LE(0x0800, 8); // flag: UTF-8
    cd.writeUInt16LE(8, 10); // method
    cd.writeUInt16LE(time, 12);
    cd.writeUInt16LE(date, 14);
    cd.writeUInt32LE(crc, 16);
    cd.writeUInt32LE(comp.length, 20);
    cd.writeUInt32LE(data.length, 24);
    cd.writeUInt16LE(nameBuf.length, 28);
    cd.writeUInt16LE(0, 30); // extra length
    cd.writeUInt16LE(0, 32); // comment length
    cd.writeUInt16LE(0, 34); // disk number start
    cd.writeUInt16LE(0, 36); // internal attributes
    cd.writeUInt32LE(0, 38); // external attributes
    cd.writeUInt32LE(offset, 42); // relative offset of local header
    central.push(cd, nameBuf);

    offset += local.length + nameBuf.length + comp.length;
  }

  const cdSize = central.reduce((n, b) => n + b.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); // end of central directory signature
  end.writeUInt16LE(files.length, 8); // entries on this disk
  end.writeUInt16LE(files.length, 10); // total entries
  end.writeUInt32LE(cdSize, 12);
  end.writeUInt32LE(offset, 16); // offset of central directory

  return Buffer.concat([...body, ...central, end]);
}

function main() {
  const manifest = JSON.parse(readFileSync(path.join(ROOT, "module.json"), "utf8"));

  const files = [];
  for (const entry of INCLUDE) {
    if (existsSync(path.join(ROOT, entry))) files.push(...collect(entry));
    else console.warn(`! skipping missing entry: ${entry}`);
  }

  const distDir = path.join(ROOT, "dist");
  mkdirSync(distDir, { recursive: true });
  const zipPath = path.join(distDir, "module.zip");
  rmSync(zipPath, { force: true });

  writeFileSync(zipPath, buildZip(files));
  writeFileSync(path.join(distDir, "module.json"), readFileSync(path.join(ROOT, "module.json")));

  console.log(`Packaged ${manifest.id} v${manifest.version} (${files.length} files) -> dist/module.zip`);
}

main();
