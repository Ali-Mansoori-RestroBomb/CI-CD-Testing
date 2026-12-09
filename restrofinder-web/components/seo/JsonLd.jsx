// JSON-LD <script> emitter. Escapes `<` so a `</script>` inside any data value
// (e.g. a catalog-sourced restaurant name on the programmatic pages) cannot break
// out of the script context, plus U+2028/U+2029 which break inline scripts.
// See OWASP "JSON in HTML script context".
const LS = new RegExp("\\u2028", "g");
const PS = new RegExp("\\u2029", "g");

function safeJson(data) {
  return JSON.stringify(data)
    .replace(/</g, "\\u003c")
    .replace(LS, "\\u2028")
    .replace(PS, "\\u2029");
}

export default function JsonLd({ data }) {
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: safeJson(data) }} />;
}
