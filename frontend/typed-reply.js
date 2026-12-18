// Accept only HTML produced by the application's escaped Markdown renderer.
// Build the live DOM in reading order: future <li> elements (and their CSS
// markers) do not exist until their first character is ready to be displayed.
export async function typeReplyHtml(target, html, {
  alive = () => true, onProgress = () => {}, delay = 14,
  reducedMotion = globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false,
  pause = milliseconds => new Promise(done => setTimeout(done, milliseconds))
} = {}) {
  if (!alive() || !target.isConnected) return false;
  const template = target.ownerDocument.createElement("template");
  template.innerHTML = html;
  target.replaceChildren();
  if (reducedMotion) { target.append(template.content); onProgress(); return true; }
  const segmenter = typeof Intl.Segmenter === "function" ? new Intl.Segmenter("zh", { granularity: "grapheme" }) : null;
  let tick = 0;
  const current = () => alive() && target.isConnected;
  async function visit(source, parent) {
    if (!current()) return false;
    if (source.nodeType === 3) {
      const text = target.ownerDocument.createTextNode(""); parent.append(text);
      const characters = segmenter ? Array.from(segmenter.segment(source.nodeValue), part => part.segment) : Array.from(source.nodeValue);
      for (const character of characters) {
        if (!current()) return false;
        text.appendData(character);
        if (tick++ % 8 === 0) onProgress();
        await pause(delay);
      }
    } else if (source.nodeType === 1) {
      const node = source.cloneNode(false); parent.append(node);
      for (const child of source.childNodes) if (!await visit(child, node)) return false;
    }
    return current();
  }
  for (const node of template.content.childNodes) if (!await visit(node, target)) return false;
  onProgress();
  return current();
}
