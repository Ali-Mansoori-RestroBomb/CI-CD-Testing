// Test-only helpers for inspecting PDFKit-generated PDF buffers.
// The leading `_` signals "test-only / not for production import".
import zlib from 'node:zlib';

// PDFKit emits content streams as FlateDecode-compressed bytes containing TJ
// operators. A single rendered string can be split into multiple hex literals
// inside one TJ array because PDFKit injects per-glyph kerning offsets, e.g.
// `[<475354205265706f72> -20 <74> 0] TJ` is "GST Repor" + (kerning) + "t".
//
// To verify rendered text we:
//   1. Walk every `stream ... endstream` block in the PDF.
//   2. Inflate each one (or fall back to raw bytes if not zlib-compressed).
//   3. For every TJ array, concatenate the hex of all `<...>` entries inside
//      that one array — kerning numbers in between are skipped — to recover
//      the full string PDFKit drew.
//   4. Hex-encode the needle and check for substring containment.
//
// We also still match needles fully contained in a single hex literal
// (covered by the per-array concatenation, which collapses to that one entry
// when there's only one).
export function pdfContainsText(buf, needle) {
  const needleHex = Buffer.from(needle, 'latin1').toString('hex').toLowerCase();
  const text = buf.toString('latin1');
  const streamRe = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
  for (const sMatch of text.matchAll(streamRe)) {
    const raw = Buffer.from(sMatch[1], 'latin1');
    let inflated;
    try {
      inflated = zlib.inflateSync(raw).toString('latin1');
    } catch {
      inflated = raw.toString('latin1');
    }

    // Each TJ array is `[ ... ] TJ`. We concatenate the hex of all `<...>`
    // entries inside one array before searching.
    const tjArrayRe = /\[([\s\S]*?)\]\s*TJ/g;
    for (const aMatch of inflated.matchAll(tjArrayRe)) {
      const inner = aMatch[1];
      const hexParts = [...inner.matchAll(/<([0-9a-fA-F\s]+)>/g)].map(
        (m) => m[1].replace(/\s+/g, '').toLowerCase(),
      );
      if (hexParts.length === 0) continue;
      const joined = hexParts.join('');
      if (joined.includes(needleHex)) return true;
    }

    // Fallback: also check standalone `(...) Tj` operators which PDFKit
    // doesn't emit by default but other PDF tooling might.
    const tjRe = /\(([^)]*)\)\s*Tj/g;
    for (const tMatch of inflated.matchAll(tjRe)) {
      if (tMatch[1].includes(needle)) return true;
    }
  }
  return false;
}
