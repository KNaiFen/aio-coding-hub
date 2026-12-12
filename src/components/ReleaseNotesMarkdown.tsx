import type { ReactNode } from "react";

const INLINE = /(`+)([^\n]+?)\1|\[([^\]\n]+)\]\(([^\s)]+)\)|\*\*([^*\n]+)\*\*|\*([^*\n]+)\*/g;
const HEADING = /^(#{1,4})[ \t]+(.+)$/;
const RULE = /^(?:-{3,}|\*{3,})$/;
const FENCE = /^ {0,3}`{3,}/;

function safeHref(value: string) {
  if (!/^(https?|mailto):/i.test(value)) return null;
  try {
    return new URL(value).href;
  } catch {
    return null;
  }
}

function inline(text: string, allowLinks = true): ReactNode[] {
  const nodes: ReactNode[] = [];
  let offset = 0;
  for (const match of text.matchAll(INLINE)) {
    const [token, , code, label, url, bold, italic] = match;
    const key = match.index!;
    nodes.push(text.slice(offset, key));
    if (code !== undefined) {
      nodes.push(<code key={key}>{code}</code>);
    } else if (label !== undefined) {
      const href = allowLinks ? safeHref(url) : null;
      nodes.push(href ? <a key={key} href={href}>{inline(label, false)}</a> : label);
    } else if (bold !== undefined) {
      nodes.push(<strong key={key}>{bold}</strong>);
    } else {
      nodes.push(<em key={key}>{italic}</em>);
    }
    offset = key + token.length;
  }
  nodes.push(text.slice(offset));
  return nodes;
}

function listItem(line: string) {
  if (RULE.test(line.trim())) return null;
  const match = /^( *)([-+*]|\d+[.)]) +(.+)$/.exec(line);
  return match && { indent: match[1].length, number: Number.parseInt(match[2], 10), text: match[3] };
}

export function ReleaseNotesMarkdown({ markdown }: { markdown: string }) {
  const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
  const blocks: ReactNode[] = [];
  let index = 0;

  function readList(first: NonNullable<ReturnType<typeof listItem>>, depth: number) {
    const key = index;
    const ordered = Number.isFinite(first.number);
    const items: ReactNode[] = [];
    for (let item = listItem(lines[index] ?? "");
      item && item.indent === first.indent && Number.isFinite(item.number) === ordered;
      item = listItem(lines[index] ?? "")) {
      const itemKey = index++;
      const nested: ReactNode[] = [];
      let next = listItem(lines[index] ?? "");
      while (next && next.indent > first.indent && depth < 5) {
        nested.push(readList(next, depth + 1));
        next = listItem(lines[index] ?? "");
      }
      items.push(<li key={itemKey}>{inline(item.text)}{nested}</li>);
    }
    return ordered ? <ol key={key} start={first.number}>{items}</ol> : <ul key={key}>{items}</ul>;
  }

  while (index < lines.length) {
    const key = index;
    const line = lines[index++];
    const trimmed = line.trim();
    if (!trimmed) continue;
    const heading = HEADING.exec(trimmed);
    if (heading) {
      const Tag = (["h1", "h2", "h3", "h4"] as const)[heading[1].length - 1];
      blocks.push(<Tag key={key}>{inline(heading[2])}</Tag>);
    } else if (FENCE.test(line)) {
      const code: string[] = [];
      while (index < lines.length && !/^ {0,3}`{3,}\s*$/.test(lines[index])) code.push(lines[index++]);
      index++;
      blocks.push(<pre key={key}><code>{code.join("\n")}</code></pre>);
    } else if (RULE.test(trimmed)) {
      blocks.push(<hr key={key} />);
    } else if (trimmed.startsWith(">")) {
      const quote = [trimmed.replace(/^>\s?/, "")];
      while (lines[index]?.trimStart().startsWith(">")) {
        quote.push(lines[index++].trimStart().replace(/^>\s?/, ""));
      }
      blocks.push(<blockquote key={key}>{inline(quote.join(" "))}</blockquote>);
    } else {
      const item = listItem(line);
      if (item) {
        index = key;
        blocks.push(readList(item, 0));
      } else {
        const paragraph = [trimmed];
        while (lines[index]?.trim() && !HEADING.test(lines[index].trim()) &&
          !RULE.test(lines[index].trim()) && !FENCE.test(lines[index]) &&
          !lines[index].trimStart().startsWith(">") && !listItem(lines[index])) {
          paragraph.push(lines[index++].trim());
        }
        blocks.push(<p key={key}>{inline(paragraph.join(" "))}</p>);
      }
    }
  }

  return <div className="prose prose-sm dark:prose-invert max-w-none px-3 py-2">{blocks}</div>;
}
