// The icon font (fonts/opentide.woff, scripts/icon-font.py) and the names contrib/core.json gives its glyphs.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { inflateSync } from "node:zlib";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (path) => readFileSync(join(root, path), "utf8");
const KINDS = ["threat", "objective", "rule"];

/** A table of a WOFF 1.0 file: its directory starts at byte 44, 20 bytes a table. */
function table(woff, tag) {
  for (let at = 44; at < 44 + 20 * woff.readUInt16BE(12); at += 20) {
    if (woff.toString("latin1", at, at + 4) !== tag) continue;
    const [offset, packed, length] = [4, 8, 12].map((field) => woff.readUInt32BE(at + field));
    const bytes = woff.subarray(offset, offset + packed);
    return packed < length ? inflateSync(bytes) : bytes;
  }
  throw new Error(`no ${tag} table`);
}

/** The characters of a font whose cmap has one range (format 4: the segments' ends, a pad, their starts). */
function characters(cmap) {
  const at = cmap.readUInt32BE(8);
  assert.equal(cmap.readUInt16BE(at), 4, "cmap format");
  const segments = cmap.readUInt16BE(at + 6) / 2;
  const word = (index) => cmap.readUInt16BE(at + 14 + 2 * index);
  const out = [];
  for (let s = 0; s < segments - 1; s += 1)
    for (let code = word(segments + 1 + s); code <= word(s); code += 1) out.push(code);
  return out;
}

describe("the icon font", () => {
  const woff = readFileSync(join(root, "fonts", "opentide.woff"));
  const { icons } = JSON.parse(read("package.json")).contributes;

  it("is made from the drawings as they are: run `uv run scripts/icon-font.py` after a change to one", () => {
    const drawn = KINDS.map((kind) => read(`images/objects/${kind}-dark.svg`).replace(/#[0-9A-F]{6}/g, ""));
    const digest = createHash("sha256").update(drawn.join("\n")).digest("hex");
    // The Windows names are UTF-16.
    assert.ok(table(woff, "name").includes(Buffer.from(digest, "utf16le").swap16()), digest);
  });

  it("has a glyph for each icon the extension names, one a type, and ships", () => {
    assert.deepEqual(
      Object.keys(icons),
      KINDS.map((kind) => `opentide-${kind}`),
    );
    const named = Object.values(icons).map((icon) => {
      assert.ok(icon.description);
      assert.equal(icon.default.fontPath, "./fonts/opentide.woff");
      return Number.parseInt(icon.default.fontCharacter.slice(1), 16);
    });
    assert.deepEqual(named, characters(table(woff, "cmap")));
    assert.match(read(".vscodeignore"), /^!fonts\/\*\*$/m);
  });

  it("draws a type the same in the light and the dark theme", () => {
    const shape = (kind, theme) => read(`images/objects/${kind}-${theme}.svg`).replace(/#[0-9A-F]{6}/g, "");
    for (const kind of KINDS) assert.equal(shape(kind, "light"), shape(kind, "dark"), kind);
  });
});
