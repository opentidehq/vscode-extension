# /// script
# requires-python = ">=3.11"
# dependencies = ["fonttools==4.69.1", "skia-pathops==0.9.2"]
# ///
"""The threat, objective and rule drawings as an icon font, `fonts/opentide.woff`.

VS Code takes no picture in a hover, a CodeLens or a list's label, only `$(name)` from an icon font, so
`contributes.icons` (contrib/core.json) names these glyphs. They are made from `images/objects/<kind>-dark.svg`:
lines become shapes, and the light fill is left out, since a glyph has one opacity.

    uv run scripts/icon-font.py     after a change to a drawing

The font carries the hash of its drawings, which test/scripts/icon-font.test.mjs compares.
"""

import hashlib
import re
import xml.etree.ElementTree as ET
from pathlib import Path

import pathops
from fontTools.fontBuilder import FontBuilder
from fontTools.misc.transform import Transform
from fontTools.pens.cu2quPen import Cu2QuPen
from fontTools.pens.transformPen import TransformPen
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.svgLib.path import parse_path

ROOT = Path(__file__).resolve().parent.parent
# The character of each glyph, as contrib/core.json names it.
GLYPHS = {"threat": 0xE001, "objective": 0xE002, "rule": 0xE003}
EM = 1024
SCALE = EM / 16


def outline(svg: str) -> pathops.Path:
    """The drawing as one shape, in the font's units: Skia is exact enough only at that size."""
    root = ET.fromstring(svg)
    # The grid's y goes down, a font's up.
    to_em = Transform(SCALE, 0, 0, -SCALE, 0, EM)
    out = pathops.Path()
    for element in root:
        # What a path does not say is the root's.
        style = {**root.attrib, **element.attrib}
        line = pathops.Path()
        parse_path(style["d"], TransformPen(line.getPen(), to_em))
        if style["fill"] != "none" and "fill-opacity" not in style:
            out = pathops.op(out, line, pathops.PathOp.UNION)
        width = float(style["stroke-width"]) * SCALE
        line.stroke(width, pathops.LineCap.ROUND_CAP, pathops.LineJoin.ROUND_JOIN, 4)
        # A font has no conics, which the round ends are.
        line.convertConicsToQuads(0.25)
        out = pathops.op(out, line, pathops.PathOp.UNION)
    return out


def main() -> None:
    sources = {kind: (ROOT / f"images/objects/{kind}-dark.svg").read_text("utf8") for kind in GLYPHS}
    # The colour is not in the font.
    drawn = "\n".join(re.sub(r"#[0-9A-F]{6}", "", sources[kind]) for kind in GLYPHS)
    digest = hashlib.sha256(drawn.encode()).hexdigest()

    glyphs = {".notdef": TTGlyphPen(None).glyph()}
    for kind, svg in sources.items():
        pen = TTGlyphPen(None)
        outline(svg).draw(Cu2QuPen(pen, 0.5))
        glyphs[kind] = pen.glyph()

    font = FontBuilder(EM, isTTF=True)
    font.setupGlyphOrder(list(glyphs))
    font.setupCharacterMap({code: kind for kind, code in GLYPHS.items()})
    font.setupGlyf(glyphs)
    font.setupHorizontalMetrics({name: (EM, getattr(glyph, "xMin", 0)) for name, glyph in glyphs.items()})
    font.setupHorizontalHeader(ascent=EM, descent=0)
    font.setupOS2(sTypoAscender=EM, sTypoDescender=0, sTypoLineGap=0, usWinAscent=EM, usWinDescent=0)
    font.setupNameTable({"familyName": "opentide", "styleName": "Regular", "version": f"drawings {digest}"})
    font.setupPost()
    # The same drawings give the same file.
    font.updateHead(created=0, modified=0)
    font.font.recalcTimestamp = False
    font.font.flavor = "woff"
    font.save(ROOT / "fonts/opentide.woff")


if __name__ == "__main__":
    main()
