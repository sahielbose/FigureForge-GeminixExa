"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import MeshViewer from "@/components/MeshViewer";
import type { CardResult, DemandResult, Market, PrintCheck } from "@/lib/types";

type StageId = "demand" | "supply" | "design" | "generate" | "print";
type StageState = { status: string; detail?: string; ms?: number };

const STAGES: { id: StageId; label: string; api: string }[] = [
  { id: "demand", label: "Demand", api: "Exa" },
  { id: "supply", label: "Supply", api: "Apify / Etsy" },
  { id: "design", label: "Score + Design", api: "gpt-4o" },
  { id: "generate", label: "Generate", api: "fal.ai 3D" },
  { id: "print", label: "Print Check", api: "trimesh" },
];

const money = (n: number | null | undefined) => (n == null ? "—" : `$${n.toFixed(2)}`);

export default function Home() {
  const [category, setCategory] = useState("desk creatures");
  const [running, setRunning] = useState(false);
  const [stages, setStages] = useState<Record<string, StageState>>({});
  const [demand, setDemand] = useState<DemandResult | null>(null);
  const [markets, setMarkets] = useState<Market[]>([]);
  const [cards, setCards] = useState<CardResult[]>([]);
  const [logs, setLogs] = useState<string[]>([]);
  const [fatal, setFatal] = useState<string | null>(null);
  const [clock, setClock] = useState(0);
  const t0 = useRef(0);

  useEffect(() => {
    if (!running) return;
    const i = setInterval(() => setClock(Date.now() - t0.current), 100);
    return () => clearInterval(i);
  }, [running]);

  const run = useCallback(async () => {
    setRunning(true); setStages({}); setDemand(null); setMarkets([]); setCards([]); setLogs([]); setFatal(null);
    t0.current = Date.now(); setClock(0);

    const res = await fetch("/api/run", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ category }),
    });
    const reader = res.body!.getReader();
    const dec = new TextDecoder();
    let buf = "";
    try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      const parts = buf.split("\n\n");
      buf = parts.pop() ?? "";
      for (const p of parts) {
        if (!p.startsWith("data: ")) continue;
        const ev = JSON.parse(p.slice(6));
        if (ev.type === "stage") setStages((s) => ({ ...s, [ev.stage]: { status: ev.status, detail: ev.detail, ms: ev.ms } }));
        else if (ev.type === "demand") setDemand(ev.data);
        else if (ev.type === "market") setMarkets((m) => [...m.filter((x) => x.genre !== ev.data.genre), ev.data]);
        else if (ev.type === "concepts") setCards(ev.data.map((d: CardResult) => ({ ...d, meshUrl: null, print: null, margin: null })));
        else if (ev.type === "mesh") setCards((c) => c.map((x, i) => (i === ev.index ? { ...x, meshUrl: ev.meshUrl } : x)));
        else if (ev.type === "mesh_error") setCards((c) => c.map((x, i) => (i === ev.index ? { ...x, meshError: ev.error } : x)));
        else if (ev.type === "print") setCards((c) => c.map((x, i) => (i === ev.index ? { ...x, print: ev.print as PrintCheck, margin: ev.margin } : x)));
        else if (ev.type === "log") setLogs((l) => [...l.slice(-40), ev.msg]);
        else if (ev.type === "fatal") setFatal(ev.error);
        else if (ev.type === "done") { setRunning(false); setClock(ev.elapsed); }
      }
    }
    } catch (e) {
      setFatal(`stream dropped: ${(e as Error).message} — every completed stage is cached, press FORGE to resume instantly`);
    }
    setRunning(false);
  }, [category]);

  return (
    <main className="min-h-screen bg-[#07090c] text-white">
      <div className="mx-auto max-w-[1700px] px-8 py-8">
        <header className="flex flex-wrap items-end justify-between gap-6">
          <div>
            <h1 className="text-5xl font-black tracking-tight">
              FIGURE<span className="text-cyan-300">FORGE</span>
            </h1>
            <p className="mt-1 text-lg text-white/45">Find it. Design it. Price it. Print it.</p>
          </div>
          <div className="text-right">
            <div className="font-mono text-5xl tabular-nums text-white/85">{(clock / 1000).toFixed(1)}s</div>
            <div className="text-sm uppercase tracking-[0.25em] text-white/35">elapsed</div>
          </div>
        </header>

        <div className="mt-7 flex gap-4">
          <input
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && !running && run()}
            placeholder="a category, e.g. desk creatures"
            className="flex-1 rounded-2xl border border-white/12 bg-white/[0.04] px-7 py-6 text-3xl font-semibold outline-none placeholder:text-white/25 focus:border-cyan-300/60"
          />
          <button
            onClick={run}
            disabled={running}
            className="rounded-2xl bg-cyan-300 px-12 py-6 text-3xl font-black text-black transition hover:bg-cyan-200 disabled:opacity-40"
          >
            {running ? "FORGING…" : "FORGE"}
          </button>
        </div>

        {/* stage rail */}
        <div className="mt-7 grid grid-cols-5 gap-4">
          {STAGES.map((s, i) => {
            const st = stages[s.id];
            const on = st?.status === "running";
            const done = st?.status === "done";
            const err = st?.status === "error";
            return (
              <div
                key={s.id}
                className={`rounded-2xl border px-5 py-4 transition ${
                  err ? "border-red-400/60 bg-red-500/10"
                  : done ? "border-emerald-400/40 bg-emerald-400/[0.07]"
                  : on ? "border-cyan-300/70 bg-cyan-300/[0.09]"
                  : "border-white/10 bg-white/[0.02]"
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-mono text-white/35">{i + 1} · {s.api}</span>
                  {on && <span className="h-3 w-3 animate-ping rounded-full bg-cyan-300" />}
                  {done && <span className="text-lg text-emerald-300">✓</span>}
                  {err && <span className="text-lg text-red-300">!</span>}
                </div>
                <div className="mt-1 text-2xl font-bold">{s.label}</div>
                <div className="mt-1 h-9 text-sm leading-tight text-white/50">{st?.detail ?? "idle"}</div>
                <div className="font-mono text-sm text-white/40">{st?.ms != null && done ? `${(st.ms / 1000).toFixed(1)}s` : on ? "running" : ""}</div>
              </div>
            );
          })}
        </div>

        {fatal && (
          <div className="mt-6 rounded-2xl border border-red-400/60 bg-red-500/10 px-6 py-5 text-xl text-red-200">
            <span className="font-bold">API ERROR — </span>{fatal}
          </div>
        )}

        {demand && (
          <div className="mt-6 flex flex-wrap items-center gap-3 text-base text-white/45">
            <span className="rounded-full bg-white/[0.06] px-4 py-1.5">{demand.sourcesScanned} sources scanned</span>
            {markets.map((m) => (
              <span key={m.genre} className={`rounded-full px-4 py-1.5 ${m.status === "ok" ? "bg-white/[0.06]" : "bg-amber-400/10 text-amber-200"}`}>
                {m.genre}: {m.status === "ok" ? `${m.listingCount} listings · ${money(m.priceMedian)}` : m.status}
              </span>
            ))}
            {demand.filtered.length > 0 && (
              <span className="rounded-full bg-fuchsia-400/10 px-4 py-1.5 text-fuchsia-200">
                IP filtered: {demand.filtered.length} ({demand.filtered.slice(0, 3).map((f) => f.split(" @ ")[0]).join(", ")}…)
              </span>
            )}
          </div>
        )}

        {/* cards */}
        <div className="mt-6 grid grid-cols-1 gap-5 lg:grid-cols-3">
          {cards.map((c, i) => {
            const p = c.print;
            const bad = p && (!!p.error || !p.watertight);
            const fixed = p && !bad && p.repaired;
            return (
              <article key={i} className="flex flex-col rounded-3xl border border-white/10 bg-white/[0.03] p-5">
                <div className="relative">
                  <MeshViewer url={c.meshUrl} status={c.meshError ? "failed" : "generating mesh"} />
                  {bad && (
                    <span className="absolute right-3 top-3 rounded-lg bg-amber-400 px-3 py-1.5 text-sm font-black text-black">
                      ⚠ NOT WATERTIGHT
                    </span>
                  )}
                  {p && !bad && (
                    <span className="absolute right-3 top-3 rounded-lg bg-emerald-400 px-3 py-1.5 text-sm font-black text-black">
                      ✓ PRINTABLE{fixed ? " · REPAIRED" : ""}
                    </span>
                  )}
                  {fixed && p?.repairMethod && p.repairMethod !== "none" && (
                    <span className="absolute bottom-3 right-3 rounded-md bg-black/70 px-2.5 py-1 font-mono text-[11px] text-white/60">
                      {p.repairMethod}
                    </span>
                  )}
                </div>

                <div className="mt-3 flex items-baseline justify-between gap-3">
                  <h2 className="text-2xl font-black leading-tight">{c.concept.conceptName}</h2>
                  <div className="shrink-0 text-right">
                    <div className="font-mono text-4xl font-black text-cyan-300">{Math.round(c.concept.opportunityScore)}</div>
                    <div className="text-[11px] uppercase tracking-[0.2em] text-white/35">opportunity</div>
                  </div>
                </div>
                <div className="mt-0.5 text-base font-semibold uppercase tracking-wide text-white/45">{c.concept.genre}</div>
                <p className="mt-1.5 line-clamp-2 text-sm leading-snug text-white/55">{c.concept.reasoning}</p>

                {c.evidence[0] && (
                  <blockquote className="mt-3 rounded-xl border-l-4 border-cyan-300 bg-cyan-300/[0.06] px-4 py-3">
                    <p className="line-clamp-3 text-base italic leading-snug text-white/90">“{c.evidence[0].quote}”</p>
                    <a href={c.evidence[0].url} target="_blank" rel="noreferrer" className="mt-1.5 block truncate text-xs text-cyan-300 underline underline-offset-4">
                      {new URL(c.evidence[0].url).hostname}
                    </a>
                  </blockquote>
                )}

                <div className="mt-3 grid grid-cols-3 gap-2 text-center">
                  <Stat label="Etsy listings" value={c.market.listingCount != null ? String(c.market.listingCount) : "—"} />
                  <Stat label="median price" value={money(c.market.priceMedian)} />
                  <Stat label="avg rating" value={c.market.avgRating != null ? `${c.market.avgRating}★` : "—"} />
                </div>

                <div className="mt-2 grid grid-cols-3 gap-2 text-center">
                  <Stat label="print time" value={p ? `${Math.round(p.printMinutes)}m` : "…"} />
                  <Stat label="filament" value={p ? `${p.grams.toFixed(1)}g` : "…"} />
                  <Stat label="material" value={p ? money(p.materialCost) : "…"} />
                </div>

                <div className="mt-3 flex items-end justify-between rounded-xl bg-emerald-400/[0.09] px-5 py-3">
                  <div>
                    <div className="text-[11px] uppercase tracking-[0.2em] text-white/40">list at</div>
                    <div className="text-2xl font-black">{money(c.concept.suggestedPrice)}</div>
                  </div>
                  <div className="text-right">
                    <div className="text-[11px] uppercase tracking-[0.2em] text-white/40">margin</div>
                    <div className="text-5xl font-black leading-none text-emerald-300">{c.margin != null ? money(c.margin) : "…"}</div>
                  </div>
                </div>

                <div className="mt-3">
                  <div className="text-[11px] uppercase tracking-[0.2em] text-white/35">listing title</div>
                  <p className="mt-1 line-clamp-2 text-base font-semibold leading-snug">{c.concept.listingTitle}</p>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {c.concept.tags?.map((t) => (
                      <span key={t} className="rounded-full bg-white/[0.07] px-2.5 py-0.5 text-xs text-white/65">{t}</span>
                    ))}
                  </div>
                </div>

                {c.meshError && <p className="mt-4 text-base text-red-300">mesh error: {c.meshError}</p>}
              </article>
            );
          })}
        </div>

        {logs.length > 0 && (
          <details className="mt-8 rounded-2xl border border-white/10 bg-black/40 p-5">
            <summary className="cursor-pointer text-sm uppercase tracking-[0.2em] text-white/40">pipeline log</summary>
            <pre className="mt-3 max-h-56 overflow-auto font-mono text-xs leading-relaxed text-white/50">{logs.join("\n")}</pre>
          </details>
        )}
      </div>
    </main>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg bg-white/[0.05] px-2 py-2">
      <div className="text-xl font-bold tabular-nums">{value}</div>
      <div className="text-[10px] uppercase tracking-[0.16em] text-white/35">{label}</div>
    </div>
  );
}
