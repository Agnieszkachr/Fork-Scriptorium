// Czyszczenie HTML z haseł słowników (np. z pliku .scrdict od innej osoby).
// Zostaje tylko formatowanie; skrypty, obrazy, ramki, atrybuty zdarzeń i adresy URL są usuwane.
// Odnośniki do wersetów (<a class="ref" data-ref="Joh.3.16">) działają dalej.

const ALLOWED_TAGS = new Set([
  "DIV", "SPAN", "A", "B", "I", "EM", "STRONG", "U", "BR", "P", "SUB", "SUP", "SMALL", "UL", "OL", "LI",
]);
const CLASS_OK = /^[A-Za-z0-9_\- ]{1,60}$/;
const REF_OK = /^\w{1,6}\.\d{1,3}\.\d{1,3}$/;

function clean(node: Node, doc: Document): Node | null {
  if (node.nodeType === Node.TEXT_NODE) return doc.createTextNode(node.textContent ?? "");
  if (node.nodeType !== Node.ELEMENT_NODE) return null;
  const el = node as Element;
  const tag = el.tagName.toUpperCase();
  const frag = doc.createDocumentFragment();
  const kids = () => {
    for (const ch of Array.from(el.childNodes)) {
      const c = clean(ch, doc);
      if (c) frag.appendChild(c);
    }
  };
  if (!ALLOWED_TAGS.has(tag)) {
    // elementy niebezpieczne znikają razem z zawartością, pozostałe zostają jako sam tekst
    if (["SCRIPT", "STYLE", "IFRAME", "OBJECT", "EMBED", "SVG", "MATH", "LINK", "META", "FORM", "TEMPLATE"].includes(tag)) return null;
    kids();
    return frag;
  }
  const out = doc.createElement(tag.toLowerCase());
  const cls = el.getAttribute("class");
  if (cls && CLASS_OK.test(cls)) out.setAttribute("class", cls);
  if (tag === "A") {
    const ref = el.getAttribute("data-ref");
    if (ref && REF_OK.test(ref)) out.setAttribute("data-ref", ref);   // brak href - nic nie otwiera adresów
  }
  for (const ch of Array.from(el.childNodes)) {
    const c = clean(ch, doc);
    if (c) out.appendChild(c);
  }
  return out;
}

export function sanitizeHtml(html: string): string {
  if (!html) return "";
  const doc = new DOMParser().parseFromString(html, "text/html");   // nic się nie wykonuje w takim dokumencie
  const box = doc.createElement("div");
  for (const ch of Array.from(doc.body.childNodes)) {
    const c = clean(ch, doc);
    if (c) box.appendChild(c);
  }
  return box.innerHTML;
}
