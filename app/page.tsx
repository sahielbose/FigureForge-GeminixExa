"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import MeshViewer, { MeshViewerModal } from "@/components/MeshViewer";
import type { CardResult, Genre, Market, PrintCheck } from "@/lib/types";
import type { Economics } from "@/lib/economics";

type StageState = { status: string; detail?: string; ms?: number };

const STAGES = [
  { id: "demand", label: "Demand", api: "Exa" },
  { id: "extract", label: "Extract", api: "Gemini" },
  { id: "supply", label: "Supply", api: "Apify · Etsy" },
  { id: "score", label: "Score", api: "code" },
  { id: "design", label: "Design", api: "Gemini" },
  { id: "generate", label: "Generate", api: "Hunyuan3D" },
  { id: "print", label: "Print + P&L", api: "trimesh" },
];

const money = (n: number | null | undefined) => (n == null ? "—" : `$${n.toFixed(2)}`);
const big = (n: number | null | undefined) => (n == null ? "—" : n.toLocaleString());

export default function Home() {
  const [category, setCategory] = useState("desk creatures");
  const [running, setRunning] = useState(false);
  const [stages, setStages] = useState<Record<string, StageState>>({});
  const [harvest, setHarvest] = useState<{ fetched: number; passages: number; droppedIp: string[] } | null>(null);
  const [extract, setExtract] = useState<{ genres: Genre[]; counts: Record<string, number> } | null>(null);
  const [markets, setMarkets] = useState<Market[]>([]);
  const [brief, setBrief] = useState<string>("");
  const [cards, setCards] = useState<CardResult[]>([]);
  const [logs, setLogs] = useState<string[]>([]);
  const [fatal, setFatal] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<number | null>(null);
  const [clock, setClock] = useState(0);
  const t0 = useRef(0);

  useEffect(() => {
    if (!running) return;
    const i = setInterval(() => setClock(Date.now() - t0.current), 100);
    return () => clearInterval(i);
  }, [running]);

  const run = useCallback(async () => {
    setRunning(true); setStages({}); setHarvest(null); setExtract(null); setMarkets([]);
    setBrief(""); setCards([]); setLogs([]); setFatal(null);
    t0.current = Date.now(); setClock(0);

    try {
      const res = await fetch("/api/run", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ category }),
      });
      const reader = res.body!.getReader();
      const dec = new TextDecoder();
      let buf = "";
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
          else if (ev.type === "harvest") setHarvest(ev.data);
          else if (ev.type === "extract") setExtract(ev.data);
          else if (ev.type === "market") setMarkets((m) => [...m.filter((x) => x.genre !== ev.data.genre), ev.data]);
          else if (ev.type === "concepts") { setBrief(ev.brief); setCards(ev.data.map((d: CardResult) => ({ ...d, meshUrl: null, print: null, economics: null }))); }
          else if (ev.type === "mesh") setCards((c) => c.map((x, i) => (i === ev.index ? { ...x, meshUrl: ev.meshUrl, conceptImageUrl: ev.conceptImageUrl } : x)));
          else if (ev.type === "mesh_error") setCards((c) => c.map((x, i) => (i === ev.index ? { ...x, meshError: ev.error } : x)));
          else if (ev.type === "print") setCards((c) => c.map((x, i) => (i === ev.index ? { ...x, print: ev.print as PrintCheck, economics: ev.economics as Economics } : x)));
          else if (ev.type === "log") setLogs((l) => [...l.slice(-60), ev.msg]);
          else if (ev.type === "fatal") setFatal(ev.error);
          else if (ev.type === "done") { setRunning(false); setClock(ev.elapsed); }
        }
      }
    } catch (e) {
      setFatal(`stream dropped: ${(e as Error).message} — completed stages are cached, press FORGE to resume`);
    }
    setRunning(false);
  }, [category]);

  return (
    <main className="min-h-screen bg-[#07090c] text-white">
      <div className="mx-auto max-w-[1800px] px-8 py-7">
        <header className="flex flex-wrap items-end justify-between gap-6">
          <div>
            <h1 className="text-5xl font-black tracking-tight">FIGURE<span className="text-cyan-300">FORGE</span></h1>
            <p className="mt-1 text-lg text-white/45">Real demand. Real market. Real margin.</p>
          </div>
          <div className="text-right">
            <div className="font-mono text-5xl tabular-nums text-white/85">{(clock / 1000).toFixed(1)}s</div>
            <div className="text-sm uppercase tracking-[0.25em] text-white/35">elapsed</div>
          </div>
        </header>

        <div className="mt-6 flex gap-4">
          <input
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && !running && run()}
            className="flex-1 rounded-2xl border border-white/12 bg-white/[0.04] px-7 py-5 text-3xl font-semibold outline-none placeholder:text-white/25 focus:border-cyan-300/60"
            placeholder="a category, e.g. desk creatures"
          />
          <button onClick={run} disabled={running}
            className="rounded-2xl bg-cyan-300 px-12 py-5 text-3xl font-black text-black transition hover:bg-cyan-200 disabled:opacity-40">
            {running ? "FORGING…" : "FORGE"}
          </button>
        </div>

        <div className="mt-6 grid grid-cols-7 gap-3">
          {STAGES.map((s, i) => {
            const st = stages[s.id];
            const on = st?.status === "running", done = st?.status === "done", err = st?.status === "error";
            return (
              <div key={s.id} className={`rounded-2xl border px-4 py-3 transition ${
                err ? "border-red-400/60 bg-red-500/10"
                : done ? "border-emerald-400/40 bg-emerald-400/[0.07]"
                : on ? "border-cyan-300/70 bg-cyan-300/[0.09]"
                : "border-white/10 bg-white/[0.02]"}`}>
                <div className="flex items-center justify-between">
                  <span className="font-mono text-[11px] text-white/35">{i + 1} · {s.api}</span>
                  {on && <span className="h-2.5 w-2.5 animate-ping rounded-full bg-cyan-300" />}
                  {done && <span className="text-emerald-300">✓</span>}
                  {err && <span className="text-red-300">!</span>}
                </div>
                <div className="mt-0.5 text-xl font-bold">{s.label}</div>
                <div className="mt-0.5 h-8 text-[12px] leading-tight text-white/50">{st?.detail ?? "idle"}</div>
                <div className="font-mono text-[11px] text-white/40">{done && st?.ms != null ? `${(st.ms / 1000).toFixed(1)}s` : on ? "running" : ""}</div>
              </div>
            );
          })}
        </div>

        {fatal && (
          <div className="mt-5 rounded-2xl border border-red-400/60 bg-red-500/10 px-6 py-4 text-xl text-red-200">
            <span className="font-bold">API ERROR — </span>{fatal}
          </div>
        )}

        {(harvest || extract) && (
          <div className="mt-5 flex flex-wrap items-center gap-2.5 text-[15px] text-white/45">
            {harvest && <Chip>{harvest.passages} passages / {harvest.fetched} results</Chip>}
            {extract && <Chip tone="good">{extract.counts.unmetWant} real wants kept</Chip>}
            {extract && <Chip tone="warn">{extract.counts.commerce} shop pages rejected</Chip>}
            {extract && extract.counts.buildLog > 0 && <Chip tone="warn">{extract.counts.buildLog} build logs rejected</Chip>}
            {harvest && harvest.droppedIp.length > 0 && (
              <Chip tone="ip">IP filtered: {harvest.droppedIp.length} ({harvest.droppedIp.slice(0, 3).map((f) => f.split(" @ ")[0]).join(", ")}…)</Chip>
            )}
            {markets.map((m) => (
              <Chip key={m.genre} tone={m.status === "ok" ? undefined : "warn"}>
                {m.genre}: {big(m.totalListings)} listings · {money(m.priceMedian)}
              </Chip>
            ))}
          </div>
        )}

        {brief && (
          <p className="mt-5 rounded-2xl border border-white/10 bg-white/[0.03] px-6 py-4 text-[19px] leading-snug text-white/75">
            <span className="mr-2 font-mono text-xs uppercase tracking-[0.2em] text-cyan-300">brief</span>{brief}
          </p>
        )}

        <div className="mt-6 grid grid-cols-1 gap-5 lg:grid-cols-3">
          {cards.map((c, i) => {
            const p = c.print, e = c.economics, s = c.scored;
            const bad = p && (!!p.error || !p.watertight);
            const fixed = p && !bad && p.repaired;
            const loss = e != null && e.netMargin <= 0;
            return (
              <article key={i} className="flex flex-col rounded-3xl border border-white/10 bg-white/[0.03] p-5">
                <div className="relative">
                  <MeshViewer
                    url={c.meshUrl}
                    status={c.meshError ? "failed" : "generating mesh"}
                    onExpand={c.meshUrl ? () => setExpanded(i) : undefined}
                  />
                  {bad && <Badge tone="warn">⚠ NOT WATERTIGHT</Badge>}
                  {p && !bad && <Badge tone="good">✓ PRINTABLE{fixed ? " · REPAIRED" : ""}</Badge>}
                </div>

                <div className="mt-3 flex items-baseline justify-between gap-3">
                  <h2 className="text-2xl font-black leading-tight">{c.concept.conceptName}</h2>
                  <div className="shrink-0 text-right">
                    <div className={`font-mono text-4xl font-black ${s?.gate ? "text-red-300" : "text-cyan-300"}`}>{s ? Math.round(s.score) : "—"}</div>
                    <div className="text-[10px] uppercase tracking-[0.18em] text-white/35">opportunity</div>
                  </div>
                </div>
                <div className="mt-0.5 text-base font-semibold uppercase tracking-wide text-white/45">{c.concept.genre}</div>

                {s && (
                  <div className="mt-2 rounded-lg bg-black/40 px-3 py-2 font-mono text-[10.5px] leading-relaxed text-white/45">
                    {s.gate ? <span className="text-red-300">GATED: {s.gate}</span>
                      : s.parts.map((x) => `${x.name} ${x.value.toFixed(2)}×${x.weight}`).join("  ")}
                    <span className="text-white/30">{"  "}· coverage {s.weightCoverage} · {s.version}</span>
                  </div>
                )}

                <p className="mt-2 line-clamp-2 text-sm leading-snug text-white/55">{c.concept.reasoning}</p>

                {c.evidence[0] && (
                  <blockquote className="mt-3 rounded-xl border-l-4 border-cyan-300 bg-cyan-300/[0.06] px-4 py-3">
                    <p className="line-clamp-3 text-base italic leading-snug text-white/90">“{c.evidence[0].quote}”</p>
                    <a href={c.evidence[0].url} target="_blank" rel="noreferrer"
                       className="mt-1.5 block truncate text-xs text-cyan-300 underline underline-offset-4">
                      {(() => { try { return new URL(c.evidence[0].url).hostname; } catch { return c.evidence[0].url; } })()}
                    </a>
                  </blockquote>
                )}

                <div className="mt-3 grid grid-cols-3 gap-2 text-center">
                  <Stat label="competing" value={big(c.market?.totalListings)} />
                  <Stat label="organic median" value={money(c.market?.priceMedian)} />
                  <Stat label="ads excluded" value={c.market ? String(c.market.adsExcluded) : "—"} />
                </div>
                <div className="mt-2 grid grid-cols-3 gap-2 text-center">
                  <Stat label="print time" value={p ? `${Math.round(p.printMinutes)}m` : "…"} />
                  <Stat label="filament" value={p ? `${p.grams.toFixed(1)}g` : "…"} />
                  <Stat label="all-in cost" value={e ? money(e.cogsTotal + e.feesTotal) : "…"} />
                </div>

                <div className={`mt-3 rounded-xl px-5 py-3 ${loss ? "bg-red-500/[0.12]" : "bg-emerald-400/[0.09]"}`}>
                  <div className="flex items-end justify-between">
                    <div>
                      <div className="text-[10px] uppercase tracking-[0.18em] text-white/40">sell at</div>
                      <div className="text-2xl font-black">{money(e?.price ?? c.concept.suggestedPrice)}</div>
                      {e && <div className="mt-0.5 text-[11px] text-white/40">+{money(e.shippingCharged)} shipping</div>}
                    </div>
                    <div className="text-right">
                      <div className="text-[10px] uppercase tracking-[0.18em] text-white/40">net margin</div>
                      <div className={`text-5xl font-black leading-none ${loss ? "text-red-300" : "text-emerald-300"}`}>
                        {e ? money(e.netMargin) : "…"}
                      </div>
                      {e && <div className="text-[11px] text-white/45">{(e.netMarginPct * 100).toFixed(1)}% · breakeven {money(e.breakevenPrice)}</div>}
                    </div>
                  </div>
                  {e && (
                    <div className="mt-2 border-t border-white/10 pt-2 text-[11px] text-white/40">
                      naive “price − filament” model claimed <s className="text-white/55">{money(e.naiveMargin)}</s> — off by {(e.naiveMargin / Math.max(e.netMargin, 0.01)).toFixed(1)}×
                    </div>
                  )}
                </div>

                <div className="mt-3">
                  <div className="text-[10px] uppercase tracking-[0.18em] text-white/35">listing title</div>
                  <p className="mt-1 line-clamp-2 text-base font-semibold leading-snug">{c.concept.listingTitle}</p>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {c.concept.tags?.map((t) => (
                      <span key={t} className="rounded-full bg-white/[0.07] px-2.5 py-0.5 text-xs text-white/65">{t}</span>
                    ))}
                  </div>
                </div>

                {c.meshError && <p className="mt-3 text-sm text-red-300">mesh error: {c.meshError}</p>}
              </article>
            );
          })}
        </div>

        {logs.length > 0 && (
          <details className="mt-7 rounded-2xl border border-white/10 bg-black/40 p-5">
            <summary className="cursor-pointer text-sm uppercase tracking-[0.2em] text-white/40">pipeline log</summary>
            <pre className="mt-3 max-h-56 overflow-auto font-mono text-xs leading-relaxed text-white/50">{logs.join("\n")}</pre>
          </details>
        )}
      </div>

      {expanded != null && cards[expanded]?.meshUrl && (
        <MeshViewerModal
          url={cards[expanded].meshUrl as string}
          title={cards[expanded].concept.conceptName}
          subtitle={cards[expanded].concept.genre}
          onClose={() => setExpanded(null)}
        />
      )}
    </main>
  );
}

function Chip({ children, tone }: { children: React.ReactNode; tone?: "good" | "warn" | "ip" }) {
  const c = tone === "good" ? "bg-emerald-400/10 text-emerald-200"
    : tone === "warn" ? "bg-amber-400/10 text-amber-200"
    : tone === "ip" ? "bg-fuchsia-400/10 text-fuchsia-200"
    : "bg-white/[0.06]";
  return <span className={`rounded-full px-4 py-1.5 ${c}`}>{children}</span>;
}

function Badge({ children, tone }: { children: React.ReactNode; tone: "good" | "warn" }) {
  return (
    <span className={`absolute right-3 top-3 rounded-lg px-3 py-1.5 text-sm font-black text-black ${tone === "good" ? "bg-emerald-400" : "bg-amber-400"}`}>
      {children}
    </span>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg bg-white/[0.05] px-2 py-2">
      <div className="text-xl font-bold tabular-nums">{value}</div>
      <div className="text-[9.5px] uppercase tracking-[0.14em] text-white/35">{label}</div>
    </div>
  );
}
