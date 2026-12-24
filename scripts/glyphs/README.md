# Glyph files of the labels of maps

```sh
node scripts/glyphs.mjs --font NotoSans-Regular.ttf --license LICENSE --name noto-sans-regular --out glyphs
node scripts/glyphs.mjs --font NotoSans-Bold.ttf --license LICENSE --name noto-sans-bold --out glyphs
```

Writes `glyphs/<name>/<first>-<last>.pbf` and `glyphs/LICENSE`. Needs the development packages and the Chromium of Playwright. Neither the
fonts nor the `.pbf` files enter the repository: they are made when an image is built.

## Font

Noto Sans 2.015, from the tag `noto-monthly-release-2026.12.01` of <https://github.com/notofonts/notofonts.github.io>.
`glyphs.mjs` holds the addresses, at the commit of that tag, and the SHA-256 of each file: another file is refused.

Licence: OFL-1.1, no reserved font name (`fonts/LICENSE` of the same commit). A `.pbf` is a modified version of the font:
whoever distributes it must join this licence and its copyright line. The script copies them beside the files.

## Format

The public one of vector maps, made by node-fontnik:

- fields: [`glyphs.proto`](https://github.com/mapbox/node-fontnik/blob/dd14aa539c4888d557f1eb0d9ce6a530b5a18567/proto/glyphs.proto);
- size, border, cutoff and origin of `top`: [`glyphs.cpp`](https://github.com/mapbox/node-fontnik/blob/dd14aa539c4888d557f1eb0d9ce6a530b5a18567/src/glyphs.cpp);
- values of the field: [`glyph_foundry_impl.hpp`](https://github.com/mapbox/sdf-glyph-foundry/blob/522df438a9dd2049b3486f5fdbd2c866ed171ccc/include/mapbox/glyph_foundry_impl.hpp).

| Message | Fields |
| --- | --- |
| file | 1: font |
| font | 1: name, 2: range (`0-255`), 3: glyph, repeated |
| glyph | 1: id (code of the character), 2: bitmap, 3: width, 4: height, 5: left, 6: top, 7: advance; 5 and 6 are signed (zigzag) |

- An em is 24 pixels. `width` and `height` leave out the border of 3 pixels that the bitmap has on each side.
- `top` is the top of the drawing less the ascender of the font, in whole pixels: it is negative.
- The bitmap has one byte for each pixel: `255 - 256 × (distance / 8 + 0.25)`, the distance to the edge being negative
  inside. A map draws what is at least 0.75 × 255.
- A blank character, such as the space, has no bitmap.

Two differences from node-fontnik: `advance` is rounded to the nearest pixel, not down, which keeps a label closer to
its printed width; the invisible characters are blank, as in a browser. Some of them also have another `advance` than in
the font: 0 for the soft hyphen (U+00AD) instead of 8 and for U+2060 to U+2064 instead of 14, 6 for the line and paragraph
separators (U+2028, U+2029) instead of 14.

Ranges: 0 to 1279 and 7680 to 8447. A character that the font does not have is left out of its file and counted in the
output. The other ranges do not exist: a map that asks for one gets a 404.

## Same bytes

Two runs with the same Chromium give the same bytes. The headless shells 149, 151 and 161 of Playwright gave the same
ones too, but nothing promises it for the next. The complete Chromium 161 does not: a box moves by one pixel here and
there, and a value by 6 of 255 at most. After a change of Playwright, compare the files.
