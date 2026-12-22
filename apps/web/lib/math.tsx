import katex from "katex";

/** Server-rendered formula. Input is fixed text in this repository, never user content. */
export function Formula({ tex, block = true, label }: { tex: string; block?: boolean; label: string }) {
  const html = katex.renderToString(tex, { displayMode: block, throwOnError: true, output: "htmlAndMathml" });
  const Tag = block ? "div" : "span";
  // role="img" lets the plain-language label stand for the whole formula.
  return <Tag role="img" className={block ? "my-6 overflow-x-auto" : undefined} aria-label={label} dangerouslySetInnerHTML={{ __html: html }} />;
}
