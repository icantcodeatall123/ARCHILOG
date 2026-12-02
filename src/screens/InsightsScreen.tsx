// Insights: what the library holds and how far the tagging has got. Headline figures, a coverage
// meter list, two time charts, and ranked bars per facet (Bklit charts, one series each in the
// accent). Every chart has a table view; its rows open the matching images.
import { useNavigate } from "@tanstack/react-router";
import { EmptyState } from "./BrowseScreen";
import { titleCase } from "@/lib/titleCase";
import { useMemo, useState } from "react";
import type { FacetValueCount } from "@/ipc/types";
import { useIndexCounts, useLibraryStats } from "@/ipc/queries";
import { useReduceMotion } from "@/lib/motion";
import { cn } from "@/lib/utils";
import { strings } from "@/strings";
import { BarChart } from "@/components/charts/bar-chart";
import { Bar } from "@/components/charts/bar";
import { BarXAxis } from "@/components/charts/bar-x-axis";
import { BarYAxis } from "@/components/charts/bar-y-axis";
import { ChartTooltip } from "@/components/charts/chart-tooltip";
import { Grid } from "@/components/charts/grid";

const s = strings.insights;
const TOP = 8;

type Row = { id: string; label: string; count: number; clause?: string };

/** Leaves only for nested tag facets (a parent's count already includes its children). */
function leaves(values: FacetValueCount[]): FacetValueCount[] {
  const parents = new Set(values.map((v) => v.parentId).filter(Boolean));
  return values.filter((v) => !parents.has(v.id));
}

function topRows(values: FacetValueCount[], n = TOP): Row[] {
  return values
    .filter((v) => v.count > 0)
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))
    .slice(0, n)
    .map((v) => ({ id: v.id, label: v.label, count: v.count, clause: v.clause }));
}

export default function InsightsScreen() {
  const stats = useLibraryStats();
  const counts = useIndexCounts();
  const facet = (key: string) => counts.data?.find((f) => f.key === key)?.values ?? [];

  const st = stats.data;
  const buildings = facet("buildings").filter((v) => v.count > 0);
  const architects = facet("architects").filter((v) => v.count > 0);
  const decades: Row[] = facet("decade")
    .filter((v) => v.count > 0)
    .sort((a, b) => Number(a.id) - Number(b.id))
    .map((v) => ({ id: v.id, label: v.label, count: v.count, clause: v.clause }));
  const taken: Row[] = (st?.takenByYear ?? []).map((y) => ({ id: String(y.year), label: String(y.year), count: y.count }));

  if (st && st.images === 0) {
    return (
      // An empty library looks as empty here as it does everywhere else.
      <div className="flex h-full flex-col">
        <Header />
        <div className="min-h-0 flex-1">
          <EmptyState title={s.empty} hint={s.emptyHint} />
        </div>
      </div>
    );
  }

  return (
    <div className="al-scroll h-full">
      <Header>
        <dl className="flex flex-wrap gap-x-10 gap-y-4">
          <Figure label={s.images} value={st?.images} />
          <Figure label={s.snips} value={st?.snips} />
          <Figure label={s.buildings} value={counts.data ? buildings.length : undefined} />
          <Figure label={s.architects} value={counts.data ? architects.length : undefined} />
          <Figure label={s.favorites} value={st?.favorites} />
        </dl>
      </Header>
      <div className="space-y-14 px-6 pt-10 pb-16">

        {/* Coverage: three ratios against the same whole */}
        {st && (
          <section aria-labelledby="ins-coverage" className="max-w-3xl">
            <h2 id="ins-coverage" className="font-display text-md font-bold text-ink">
              {titleCase(s.coverage)}
            </h2>
            <ul className="mt-4 space-y-3.5">
              <Meter label={s.tagged} value={st.tagged} total={st.images} />
              <Meter label={s.withBuilding} value={st.withBuilding} total={st.images} />
              <Meter label={s.withBoxes} value={st.withBoxes} total={st.images} />
            </ul>
          </section>
        )}

        <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,440px),1fr))] gap-x-12 gap-y-14">
          <ChartSection id="decade" title={s.decade} hint={s.decadeHint} rows={decades} kind="columns" />
          <ChartSection id="taken" title={s.taken} hint={s.takenHint} rows={taken} kind="columns" />
        </div>

        <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,340px),1fr))] gap-x-12 gap-y-14">
          <ChartSection id="elements" title={s.elements} hint={s.topHint(TOP)} rows={topRows(leaves(facet("elements")))} kind="ranked" />
          <ChartSection id="materials" title={s.materials} hint={s.topHint(TOP)} rows={topRows(leaves(facet("materiality")))} kind="ranked" />
          <ChartSection id="styles" title={s.styles} hint={s.topHint(TOP)} rows={topRows(leaves(facet("styles")))} kind="ranked" />
          <ChartSection id="types" title={s.types} hint={s.topHint(TOP)} rows={topRows(leaves(facet("types")))} kind="ranked" />
          <ChartSection id="buildings" title={s.topBuildings} hint={s.topHint(TOP)} rows={topRows(buildings)} kind="ranked" />
          <ChartSection id="architects" title={s.topArchitects} hint={s.topHint(TOP)} rows={topRows(architects)} kind="ranked" />
          <ChartSection id="countries" title={s.countries} hint={s.topHint(TOP)} rows={topRows(facet("countries"))} kind="ranked" />
        </div>
      </div>
    </div>
  );
}

/** Title on the left; the library's counts (children) on the right, on the title's baseline. */
function Header({ children }: { children?: React.ReactNode }) {
  return (
    <header className="mx-6 flex flex-wrap items-end justify-between gap-x-12 gap-y-6 border-b border-line pt-7 pb-5">
      <div className="min-w-0">
        <h1 className="display text-3xl font-bold" style={{ letterSpacing: "var(--al-tracking-display)" }}>
          {titleCase(s.title)}
        </h1>
        <p className="mt-2 text-md text-ink-2">{s.intro}</p>
      </div>
      {children}
    </header>
  );
}

/** One count: the figure over its label (the label comes first in the markup, as the term). */
function Figure({ label, value }: { label: string; value: number | undefined }) {
  return (
    <div className="flex min-w-14 flex-col-reverse">
      <dt className="mt-1.5 text-sm text-ink-3">{titleCase(label)}</dt>
      <dd className="tabular text-xl leading-none font-medium text-ink">{value === undefined ? " " : value.toLocaleString()}</dd>
    </div>
  );
}

/** One ratio in the meter list: the fill is the accent, the track a lighter step of it. */
function Meter({ label, value, total }: { label: string; value: number; total: number }) {
  const pct = total > 0 ? Math.round((value / total) * 100) : 0;
  return (
    <li className="grid grid-cols-[120px_minmax(0,1fr)_auto] items-center gap-x-5">
      <span className="text-base text-ink">{label}</span>
      <div role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={total} aria-valuenow={value} aria-valuetext={`${s.ofTotal(value, total)} (${pct}%)`} className="h-2 overflow-hidden rounded-full bg-brand-tint">
        <div className="h-full rounded-full bg-brand" style={{ width: `${total > 0 ? (value / total) * 100 : 0}%` }} />
      </div>
      <span className="tabular text-sm text-ink-2">
        {s.ofTotal(value, total)} <span className="ml-2 text-ink-3">{pct}%</span>
      </span>
    </li>
  );
}

/** A chart with its title, and a table view of the same rows (rows open the images). */
function ChartSection({ id, title, hint, rows, kind }: { id: string; title: string; hint: string; rows: Row[]; kind: "columns" | "ranked" }) {
  const [table, setTable] = useState(false);
  const navigate = useNavigate();
  const open = (r: Row) => r.clause && void navigate({ to: "/browse", search: { q: r.clause, title: r.label } });
  return (
    <section aria-labelledby={`ins-${id}`} className="min-w-0">
      <div className="flex items-baseline justify-between gap-4 border-b border-line pb-2.5">
        <div className="min-w-0">
          <h2 id={`ins-${id}`} className="font-display text-md font-bold text-ink">
            {titleCase(title)}
          </h2>
          <p className="mt-0.5 text-xs text-ink-3">{hint}</p>
        </div>
        {rows.length > 0 && (
          <button type="button" aria-pressed={table} aria-label={table ? s.showChart(title) : s.showTable(title)} onClick={() => setTable((t) => !t)} className="shrink-0 rounded-xs text-2xs text-ink-3 hover:text-ink">
            {table ? s.chart : s.table}
          </button>
        )}
      </div>
      {rows.length === 0 ? (
        <p className="py-6 text-sm text-ink-3">{s.noData}</p>
      ) : table ? (
        <table className="mt-2 w-full text-sm">
          <thead className="sr-only">
            <tr>
              <th>{s.name}</th>
              <th>{s.count}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="border-b border-line last:border-b-0">
                <td className="py-1.5">
                  {r.clause ? (
                    <button type="button" className="rounded-xs text-left text-ink hover:text-brand" onClick={() => open(r)}>
                      {r.label}
                    </button>
                  ) : (
                    r.label
                  )}
                </td>
                <td className="tabular py-1.5 text-right text-ink-2">{r.count.toLocaleString()}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : kind === "ranked" ? (
        <RankedBars rows={rows} title={title} />
      ) : (
        <Columns rows={rows} title={title} />
      )}
    </section>
  );
}

function tooltip(point: Record<string, unknown>) {
  return (
    <div className="px-3.5 py-2.5">
      <div className="text-md font-medium text-ink">{Number(point.value).toLocaleString()}</div>
      <div className="mt-0.5 text-xs text-ink-3">{String(point.name)}</div>
    </div>
  );
}

/** Horizontal bars, largest first, one hue. The bars are capped at 14px; the band's rest is air. */
function RankedBars({ rows, title }: { rows: Row[]; title: string }) {
  const reduce = useReduceMotion();
  const data = useMemo(() => rows.map((r) => ({ name: r.label, value: r.count })), [rows]);
  return (
    <figure aria-label={title} className="mt-3">
      <BarChart
        data={data}
        orientation="horizontal"
        aspectRatio="auto"
        className={cn(rows.length > 4 ? "h-[248px]" : "h-[140px]")}
        margin={{ top: 4, right: 16, bottom: 8, left: 136 }}
        barWidth={14}
        barGap={0.35}
        animationDuration={reduce ? 0 : 700}
      >
        <Bar dataKey="value" fill="var(--chart-1)" lineCap={4} animate={!reduce} fadedOpacity={0.45} />
        <BarYAxis />
        <ChartTooltip showDatePill={false} content={({ point }) => tooltip(point)} />
      </BarChart>
    </figure>
  );
}

/** Columns over ordered bins (decades, years), one hue, solid hairline grid. */
function Columns({ rows, title }: { rows: Row[]; title: string }) {
  const reduce = useReduceMotion();
  const data = useMemo(() => rows.map((r) => ({ name: r.label, value: r.count })), [rows]);
  return (
    <figure aria-label={title} className="mt-3">
      <BarChart data={data} aspectRatio="auto" className="h-[232px]" margin={{ top: 12, right: 8, bottom: 28, left: 8 }} barWidth={Math.min(20, Math.max(6, 360 / Math.max(1, rows.length)))} animationDuration={reduce ? 0 : 700}>
        <Grid horizontal numTicksRows={4} strokeDasharray="" />
        <Bar dataKey="value" fill="var(--chart-1)" lineCap={4} animate={!reduce} fadedOpacity={0.45} />
        <BarXAxis maxLabels={8} />
        <ChartTooltip showDatePill={false} content={({ point }) => tooltip(point)} />
      </BarChart>
    </figure>
  );
}
