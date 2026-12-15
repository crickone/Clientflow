"use client";

import "./chat.css";
import { Fragment, useState, type ReactNode } from "react";
import { Check, Copy } from "lucide-react";

import { parseBlocks, parseInline, type Block, type Inline } from "./markdown";
import { InteractiveTable } from "./InteractiveTable";
import { WorkspaceWidget, WorkspaceWidgetPending } from "./WorkspaceWidget";
import { parseWidgetSpec } from "./widgetModel";
import { useSmoothText } from "./useSmoothText";

/** Second guard behind the parser: only http(s) or an in-app path starting with a single slash. */
function safeHref(href: string): boolean {
  return /^https?:\/\//i.test(href) || /^\/(?![/\\])/.test(href);
}

function CopyQuoteButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);

  async function onCopy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard unavailable (e.g. non-secure context) — ignore silently.
    }
  }

  return (
    <button
      type="button"
      className="ax-quote-copy"
      onClick={onCopy}
      aria-label={copied ? "Copied" : "Copy text"}
    >
      {copied ? <Check size={12} aria-hidden /> : <Copy size={12} aria-hidden />}
      <span>{copied ? "Copied" : "Copy"}</span>
    </button>
  );
}

/**
 * Adonis's answer as a document: headings, paragraphs, blockquotes, lists,
 * tables and code, 15.5px at 1.7 line height, no bubble. Built as React nodes
 * from the markdown parser (never raw HTML), so text Adonis quotes from a
 * customer cannot inject markup. While the answer streams, useSmoothText
 * reveals it at an even pace and each new word fades in (an `.ax-w` span
 * mounts once per word; keys are positional, so words already shown never
 * re-animate).
 */
export function AnswerDocument({ text, streaming = false }: { text: string; streaming?: boolean }) {
  const { text: shown, animating } = useSmoothText(text, streaming);
  const blocks = parseBlocks(shown);

  const words = (s: string, key: string): ReactNode => {
    if (!animating) return s;
    return s.split(/(\s+)/).map((w, i) => (w.trim() ? <span key={`${key}w${i}`} className="ax-w">{w}</span> : w));
  };

  const inline = (nodes: Inline[], key: string): ReactNode[] =>
    nodes.map((n, i) => {
      const k = `${key}i${i}`;
      switch (n.kind) {
        case "strong":
          return <strong key={k}>{words(n.text, k)}</strong>;
        case "em":
          return <em key={k}>{words(n.text, k)}</em>;
        case "code":
          return <code key={k}>{n.text}</code>;
        case "link": {
          if (!safeHref(n.href)) return <Fragment key={k}>{words(n.text, k)}</Fragment>;
          const external = /^https?:\/\//i.test(n.href);
          return (
            <a key={k} href={n.href} {...(external ? { target: "_blank", rel: "noreferrer" } : {})}>
              {n.text}
            </a>
          );
        }
        default:
          return <Fragment key={k}>{words(n.text, k)}</Fragment>;
      }
    });

  const renderBlocks = (list: Block[], prefix: string): ReactNode[] =>
    list.map((b, i) => {
      const key = `${prefix}b${i}`;
      switch (b.kind) {
        case "heading":
          return b.level === 3 ? <h4 key={key}>{inline(parseInline(b.text), key)}</h4> : <h3 key={key}>{inline(parseInline(b.text), key)}</h3>;
        case "paragraph":
          return (
            <p key={key}>
              {b.lines.map((line, j) => (
                <Fragment key={`${key}l${j}`}>
                  {j > 0 && <br />}
                  {inline(parseInline(line), `${key}l${j}`)}
                </Fragment>
              ))}
            </p>
          );
        case "blockquote":
          return (
            <blockquote key={key} className="ax-quote">
              {!streaming && <CopyQuoteButton text={b.rawText} />}
              <div className="ax-quote-body">{renderBlocks(b.blocks, `${key}q`)}</div>
            </blockquote>
          );
        case "list": {
          const items = b.items.map((item, j) => <li key={`${key}li${j}`}>{inline(parseInline(item), `${key}li${j}`)}</li>);
          return b.ordered ? (
            <ol key={key} start={b.start}>
              {items}
            </ol>
          ) : (
            <ul key={key}>{items}</ul>
          );
        }
        case "table":
          return (
            <InteractiveTable
              key={key}
              blockKey={key}
              header={b.header}
              rows={b.rows}
              renderCell={(cell, cellKey) => inline(parseInline(cell), cellKey)}
            />
          );
        case "code": {
          if (b.lang === "adonis-widget") {
            if (b.unclosed) return <WorkspaceWidgetPending key={key} />;
            const spec = parseWidgetSpec(b.text);
            if (spec) return <WorkspaceWidget key={key} spec={spec} />;
            if (streaming) return <WorkspaceWidgetPending key={key} />;
          }
          return (
            <pre key={key}>
              <code>{b.text}</code>
            </pre>
          );
        }
        case "rule":
          return <hr key={key} />;
      }
    });

  return <div className="ax-answer">{renderBlocks(blocks, "")}</div>;
}
