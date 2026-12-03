import katex from "katex";

/** Server-rendered formula. Input is fixed text in this repository, never user content. */
export function Formula({ tex, block = true, label }: { tex: string; block?: boolean; label: string }) {
  const html = katex.renderToString(tex, { displayMode: block, throwOnError: true, output: "htmlAndMathml" });
  const Tag = block ? "div" : "span";
  return <Tag className={block ? "my-6 overflow-x-auto" : undefined} aria-label={label} dangerouslySetInnerHTML={{ __html: html }} />;
}
