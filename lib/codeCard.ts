/** Long code in a reply is shown as a closed file card, not as a wall of code in the chat. */
export const CODE_CARD_MIN_LINES = 16;

const EXTENSIONS: Record<string, string> = {
  typescript: "ts", ts: "ts", tsx: "tsx", javascript: "js", js: "js", jsx: "jsx", python: "py", py: "py",
  bash: "sh", shell: "sh", sh: "sh", zsh: "sh", html: "html", markup: "html", xml: "xml", svg: "svg", css: "css",
  scss: "scss", json: "json", yaml: "yml", yml: "yml", toml: "toml", sql: "sql", markdown: "md", md: "md",
  dart: "dart", java: "java", kotlin: "kt", swift: "swift", c: "c", cpp: "cpp", csharp: "cs", go: "go",
  rust: "rs", ruby: "rb", php: "php", diff: "diff", csv: "csv",
};

export function isFileCard(lineCount: number): boolean {
  return lineCount >= CODE_CARD_MIN_LINES;
}

const PATH = /^[\w@()\[\].\-/]{1,120}\.[A-Za-z0-9]{1,8}$/;

/** The file name written on the fence or in a first-line comment; otherwise a plain name for the language. */
export function codeFileName(code: string, lang: string, meta?: string): string {
  const fromMeta = (meta ?? "").trim().replace(/^(?:title|file|filename)=/i, "").replace(/^["']|["']$/g, "");
  if (PATH.test(fromMeta)) return fromMeta;
  const first = code.split("\n", 1)[0].trim();
  const comment = /^(?:\/\/|#|\/\*|<!--|--)\s*(?:file(?:name)?\s*:\s*)?(\S+?)\s*(?:\*\/|-->)?$/i.exec(first)?.[1];
  if (comment && PATH.test(comment)) return comment;
  const extension = EXTENSIONS[lang];
  return extension ? "code." + extension : "code.txt";
}
