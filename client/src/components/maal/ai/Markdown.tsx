import type { ReactNode } from "react";
import { answerLink, parseTable, splitMoney, type MarkdownTable } from "../../../../../shared/ai-chats.mjs";

// Safe markdown for HelloMaal AI answers: headings, bullet and numbered lists,
// **bold**, *italic*, `code`, tables, links, rules and paragraphs. React nodes
// only (never innerHTML), so model output can't inject markup, and only links to
// trusted sites can be pressed. Dollar figures are wrapped
// in .mh-amount so privacy mode hides them like every other balance.
// Every block takes its direction from its own text (dir="auto", HEL-341), so an
// Arabic answer reads right to left and English is unchanged.

/** Text with each $ figure in a privacy span. */
export function Money({ text, k }: { text: string; k: string }) {
  return (
    <>
      {splitMoney(text).map((p, i) => (p.money
        ? <span key={`${k}m${i}`} className="mh-amount ai-money">{p.text}</span>
        : <span key={`${k}t${i}`}>{p.text}</span>))}
    </>
  );
}

function inline(text: string, keyBase: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /(\[[^\]\n]+\]\([^()\s]+\)|\*\*[^*]+\*\*|__[^_]+__|\*[^*\s][^*]*\*|_[^_\s][^_]*_|`[^`]+`)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let i = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(<Money key={`${keyBase}p${i}`} k={`${keyBase}p${i}`} text={text.slice(last, m.index)} />);
    const tok = m[0];
    const k = `${keyBase}-${i++}`;
    const link = /^\[([^\]]+)\]\((.+)\)$/.exec(tok);
    if (link) {
      const href = answerLink(link[2]);
      out.push(href
        ? <a key={k} href={href} target="_blank" rel="noopener noreferrer">{inline(link[1], k)}</a>
        : <span key={k}>{inline(link[1], k)}</span>);
    } else if (tok.startsWith("**") || tok.startsWith("__")) out.push(<strong key={k}><Money k={k} text={tok.slice(2, -2)} /></strong>);
    else if (tok.startsWith("`")) out.push(<code key={k}>{tok.slice(1, -1)}</code>);
    else out.push(<em key={k}><Money k={k} text={tok.slice(1, -1)} /></em>);
    last = m.index + tok.length;
  }
  if (last < text.length) out.push(<Money key={`${keyBase}end`} k={`${keyBase}end`} text={text.slice(last)} />);
  return out;
}

type Block =
  | { kind: "h"; level: 2 | 3 | 4; text: string }
  | { kind: "ul" | "ol"; items: string[] }
  | { kind: "hr" }
  | { kind: "table"; table: MarkdownTable }
  | { kind: "p"; text: string };

export function parseBlocks(src: string): Block[] {
  const lines = String(src || "").replace(/\r\n?/g, "\n").split("\n");
  const blocks: Block[] = [];
  let para: string[] = [];
  const flush = () => { if (para.length) { blocks.push({ kind: "p", text: para.join(" ") }); para = []; } };
  for (let at = 0; at < lines.length; at++) {
    const line = lines[at].trim();
    if (!line) { flush(); continue; }
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(line)) { flush(); blocks.push({ kind: "hr" }); continue; }
    const table = parseTable(lines, at);
    if (table) { flush(); blocks.push({ kind: "table", table }); at = table.next - 1; continue; }
    const h = /^(#{1,4})\s+(.*)$/.exec(line);
    if (h) {
      flush();
      const level = Math.min(4, Math.max(2, h[1].length + 1)) as 2 | 3 | 4;
      blocks.push({ kind: "h", level, text: h[2].replace(/\s*#+$/, "") });
      continue;
    }
    const ul = /^[-*•]\s+(.*)$/.exec(line);
    const ol = /^\d+[.)]\s+(.*)$/.exec(line);
    if (ul || ol) {
      flush();
      const kind = ul ? "ul" : "ol";
      const text = (ul || ol)![1];
      const prev = blocks[blocks.length - 1];
      if (prev && prev.kind === kind) prev.items.push(text);
      else blocks.push({ kind, items: [text] });
      continue;
    }
    para.push(line);
  }
  flush();
  return blocks;
}

export function AnswerText({ text }: { text: string }) {
  const blocks = parseBlocks(text);
  return (
    <div className="ai-md">
      {blocks.map((b, i) => {
        const k = `b${i}`;
        if (b.kind === "hr") return <hr key={k} />;
        if (b.kind === "h") {
          const Tag = (`h${b.level}` as "h2" | "h3" | "h4");
          return <Tag key={k} dir="auto">{inline(b.text, k)}</Tag>;
        }
        if (b.kind === "ul" || b.kind === "ol") {
          const List = b.kind;
          return <List key={k} dir="auto">{b.items.map((it, j) => <li key={j} dir="auto">{inline(it, `${k}-${j}`)}</li>)}</List>;
        }
        if (b.kind === "table") {
          const { head, align, rows } = b.table;
          return (
            <div key={k} className="ai-md-table" tabIndex={0} role="group" aria-label="Table">
              <table dir="auto">
                <thead><tr>{head.map((c, j) => <th key={j} scope="col" data-align={align[j]}>{inline(c, `${k}-h${j}`)}</th>)}</tr></thead>
                <tbody>{rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j} data-align={align[j]}>{inline(c, `${k}-${i}-${j}`)}</td>)}</tr>)}</tbody>
              </table>
            </div>
          );
        }
        if (b.kind === "p") return <p key={k} dir="auto">{inline(b.text, k)}</p>;
        return null;
      })}
    </div>
  );
}
