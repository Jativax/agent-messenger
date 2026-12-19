import { Fragment, type ReactNode } from "react";

const TOKEN = /(\*\*[^*]+\*\*|`[^`]+`|https?:\/\/[^\s)]+|@[\p{L}\p{N}_][\p{L}\p{N}_ ]{0,29})/gu;

function inline(text: string, names: string[]): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  for (const match of text.matchAll(TOKEN)) {
    const token = match[0];
    const at = match.index ?? 0;
    if (at > last) out.push(text.slice(last, at));
    if (token.startsWith("**")) out.push(<strong key={at}>{token.slice(2, -2)}</strong>);
    else if (token.startsWith("`")) out.push(<code key={at}>{token.slice(1, -1)}</code>);
    else if (token.startsWith("http")) out.push(<a key={at} href={token} target="_blank" rel="noreferrer noopener">{token}</a>);
    else {
      const name = names.find((n) => token.slice(1).toLowerCase().startsWith(n.toLowerCase()));
      if (name) {
        out.push(<span key={at} className="mention">@{token.slice(1, 1 + name.length)}</span>);
        out.push(token.slice(1 + name.length));
      } else out.push(token);
    }
    last = at + token.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

export function RichText({ text, names }: { text: string; names: string[] }) {
  const blocks = text.split(/```/);
  return (
    <>
      {blocks.map((block, i) =>
        i % 2 === 1 ? (
          <pre key={i}><code>{block.replace(/^\w*\n/, "")}</code></pre>
        ) : (
          <Fragment key={i}>
            {block.split("\n").map((line, j, all) => {
              const bullet = /^\s*[-*]\s+/.test(line);
              const content = inline(bullet ? line.replace(/^\s*[-*]\s+/, "") : line, names);
              return (
                <Fragment key={j}>
                  {bullet ? <span className="bullet">• {content}</span> : content}
                  {j < all.length - 1 && !bullet ? <br /> : null}
                </Fragment>
              );
            })}
          </Fragment>
        ),
      )}
    </>
  );
}

export function timeLabel(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  return d.toLocaleDateString([], { day: "numeric", month: "short" });
}
