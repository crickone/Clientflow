"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { Search, X } from "lucide-react";
import { Input } from "@/components/ui/Input";

export function ClientSearch() {
  const router = useRouter();
  const params = useSearchParams();
  const urlQ = params.get("q") ?? "";
  const [q, setQ] = useState(urlQ);

  // Keep input in sync when the user clicks "Clear" or navigates via link.
  useEffect(() => {
    setQ(urlQ);
  }, [urlQ]);

  useEffect(() => {
    if (q === urlQ) return;
    const id = setTimeout(() => {
      const next = new URLSearchParams(Array.from(params.entries()));
      if (q) next.set("q", q);
      else next.delete("q");
      router.replace(`/clients${next.size ? "?" + next.toString() : ""}`);
    }, 220);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q]);

  return (
    <div className="mdir-search" style={{ position: "relative" }}>
      <Search
        size={15}
        style={{
          position: "absolute",
          left: 14,
          top: "50%",
          transform: "translateY(-50%)",
          color: "var(--text-tertiary)",
          pointerEvents: "none",
        }}
      />
      <Input
        placeholder="Search name, phone or email"
        aria-label="Search"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        style={{ paddingLeft: 38, paddingRight: q ? 34 : 14, borderRadius: "var(--radius)" }}
      />
      {q && (
        <button
          type="button"
          aria-label="Clear search"
          onClick={() => setQ("")}
          style={{
            position: "absolute",
            right: 8,
            top: "50%",
            transform: "translateY(-50%)",
            background: "transparent",
            border: "none",
            color: "var(--text-tertiary)",
            cursor: "pointer",
            padding: 4,
            display: "inline-flex",
            borderRadius: "var(--radius)",
          }}
        >
          <X size={14} />
        </button>
      )}
    </div>
  );
}
