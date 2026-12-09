/** Search excerpts may include page navigation, Markdown links and repeated headings. */
export function feedExcerpt(raw: string) {
  const abstract = raw.match(/(?:\bAbstract|摘要)\s*[:：]\s*([\s\S]+)/i)?.[1];
  // Older arXiv results can end before the abstract begins.
  if (!abstract && /arXiv:\d{4}\.\d+/.test(raw) && /\bAuthors:/i.test(raw)) return "";
  const section = abstract ?? raw;
  const content = section
    .replace(/\[([^\]]+)\]\([^\s)]+\)/g, "$1")
    .replace(/^(?:[^\n]*?)(?=(?:Welcome to v?\d|## (?:What's Changed|Highlights)))/i, "")
    .replace(/\s*(?:Open access|Submission history|Code and data|References)\s*$/i, "")
    .replace(/https?:\/\/[^\s)]+/g, "")
    .replace(/(?:^|\s)[#>]+\s*/g, " ")
    .replace(/[*_`]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (abstract && raw.length >= 640 && content.length <= 210 && !/[.!?。！？]$/.test(content))
    return content ? `${content.replace(/\s+\w+$/, "")}…` : "";
  if (content.length <= 210) return content;
  const prefix = content.slice(0, 207);
  const end = Math.max(prefix.lastIndexOf(". "), prefix.lastIndexOf("。"));
  if (end >= 100) return prefix.slice(0, end + 1);
  const space = prefix.lastIndexOf(" ");
  return `${space > 175 ? prefix.slice(0, space) : prefix}…`;
}

export function feedTitle(title: string) {
  return (
    title
      .replace(/^\[\d{4}\.\d+(?:v\d+)?\]\s*/, "")
      .replace(/^Release\s+(?=.+\s·\s.+\s·\sGitHub$)/, "")
      .replace(/\s·\s[^·]+\s·\sGitHub$/, "")
      .trim() || title
  );
}
