"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { X } from "lucide-react";

import { SHORTCUTS, resolveShortcut } from "@/lib/shortcuts";

function isTyping(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el) return false;
  const tag = el.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || el.isContentEditable;
}

/** Mounted once in the Shell. Chords time out after a second. */
export function Shortcuts() {
  const router = useRouter();
  const [help, setHelp] = useState(false);
  const prev = useRef<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || isTyping(e.target)) return;
      if (document.querySelector("dialog[open]:not(.shortcuts)")) return;
      const r = resolveShortcut(prev.current, e.key);
      if (timer.current) clearTimeout(timer.current);
      prev.current = null;
      if (r.kind === "pending") {
        prev.current = r.key;
        timer.current = setTimeout(() => (prev.current = null), 1000);
      } else if (r.kind === "go") {
        e.preventDefault();
        setHelp(false);
        router.push(r.href);
      } else if (r.kind === "help") {
        e.preventDefault();
        setHelp((h) => !h);
      } else if (r.kind === "search") {
        e.preventDefault();
        window.dispatchEvent(new Event("console:search"));
      }
    };
    const onOpenHelp = () => setHelp(true);
    window.addEventListener("keydown", onKey);
    window.addEventListener("console:shortcuts", onOpenHelp);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("console:shortcuts", onOpenHelp);
      if (timer.current) clearTimeout(timer.current);
    };
  }, [router]);

  useEffect(() => {
    const d = dialog.current;
    if (!d) return;
    if (help && !d.open) d.showModal();
    if (!help && d.open) d.close();
  }, [help]);

  return (
    <dialog
      ref={dialog}
      className="dlg shortcuts"
      onClose={() => setHelp(false)}
      onClick={(e) => {
        if (e.target === dialog.current) setHelp(false);
      }}
    >
      <div className="dlg-body">
        <div className="dlg-head">
          <h2 className="dlg-title">Keyboard shortcuts</h2>
          <button type="button" className="dlg-close" aria-label="Close" onClick={() => setHelp(false)}>
            <X size={16} strokeWidth={1.8} />
          </button>
        </div>
        <ul className="keys">
          {SHORTCUTS.map((s) => (
            <li key={s.keys}>
              <span>{s.label}</span>
              <span className="keys-chord">
                {s.keys.split(" ").map((k, i) => (
                  <kbd key={i}>{k}</kbd>
                ))}
              </span>
            </li>
          ))}
        </ul>
      </div>
    </dialog>
  );
}
