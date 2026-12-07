export function renderTemplate(template: string, tokens: Readonly<Record<string, string | undefined>>) {
  const value = (token: string) => Object.hasOwn(tokens, token) ? tokens[token]?.trim() ?? "" : "";
  // Optional clauses, including their punctuation, can be wrapped in a token block.
  return template
    .replace(/\{\{#(\w+)\}\}([\s\S]*?)\{\{\/\1\}\}/g, (_, token: string, clause: string) => value(token) ? clause : "")
    .replace(/\{\{([^{}]*)\}\}/g, (_, token: string) => {
      const replacement = value(token.trim());
      return replacement.replaceAll(/\{\{[^{}]*\}\}/g, "");
    })
    .replace(/[ \t]+$/gm, "")
    .replace(/^[ \t]+/gm, "")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
