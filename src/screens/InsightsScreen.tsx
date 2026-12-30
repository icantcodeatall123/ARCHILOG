// Insights: what the library holds and how far the tagging has got. One chart leads (the works
// by decade); the rest is an index of ranked lists whose names open the matching images (D-122).
import { EmptyState } from "./BrowseScreen";
import { titleCase } from "@/lib/titleCase";
import { useMemo, useState } from "react";
import type { Domain, FacetValueCount } from "@/ipc/types";
import { useIndexCounts, useLibraryStats } from "@/ipc/queries";
import { useReduceMotion } from "@/lib/motion";
import { useScope } from "@/lib/scope";
import { cn } from "@/lib/utils";
import { strings } from "@/strings";
import { QueryLink } from "@/components/Links";
import { Count } from "@/components/ui/count";
import { BarChart } from "@/components/charts/bar-chart";
import { Bar } from "@/components/charts/bar";
import { BarXAxis } from "@/components/charts/bar-x-axis";
import { ChartTooltip } from "@/components/charts/chart-tooltip";
import { Grid } from "@/components/charts/grid";

const s = strings.insights;
const TOP = 8;
/** The lists of one half of the library (archilog_core::facets::facet_domain). */
const DOMAIN_LISTS: Record<string, Domain> = { elements: "architecture", materials: "architecture", types: "architecture", medium: "art", subjects: "art", movements: "art", museums: "art" };

type Row = { id: string; label: string; count: number; clause?: string };

/**
 * In a facet with groups, the tags right under the groups: "Window", whose count already includes
 * its bay and ribbon windows, not the groups and not each variant (D-134). A flat facet as it is.
 */
function firstLevel(values: FacetValueCount[]): FacetValueCount[] {
  const groups = new Set(values.filter((v) => !v.parentId).map((v) => v.id));
  return values.some((v) => v.parentId) ? values.filter((v) => v.parentId && groups.has(v.parentId)) : values;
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
  const scope = useScope();
  const people = scope === "art" ? s.artists : scope === "architecture" ? s.architectsOnly : s.architects;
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
      <div className="flex h-full flex-col">
        <Header />
        <div className="min-h-0 flex-1">
          <EmptyState title={s.empty} hint={s.emptyHint} />
        </div>
      </div>
    );
  }

  const lists: { id: string; title: string; rows: Row[] }[] = [
    { id: "elements", title: s.elements, rows: topRows(firstLevel(facet("elements"))) },
    { id: "materials", title: s.materials, rows: topRows(firstLevel(facet("materiality"))) },
    { id: "styles", title: s.styles, rows: topRows(firstLevel(facet("styles"))) },
    { id: "types", title: s.types, rows: topRows(firstLevel(facet("types"))) },
    { id: "medium", title: s.medium, rows: topRows(firstLevel(facet("medium"))) },
    { id: "subjects", title: s.subjects, rows: topRows(firstLevel(facet("subjects"))) },
    { id: "movements", title: s.movements, rows: topRows(firstLevel(facet("movements"))) },
    { id: "buildings", title: s.buildings, rows: topRows(buildings) },
    { id: "architects", title: people, rows: topRows(architects) },
    { id: "museums", title: s.museums, rows: topRows(facet("museums")) },
    { id: "countries", title: s.countries, rows: topRows(facet("countries")) },
    // A list that only the other half of the library fills is left out.
  ].filter((l) => l.rows.length > 0 || !(DOMAIN_LISTS[l.id] && DOMAIN_LISTS[l.id] !== (scope ?? "architecture")));

  return (
    <div className="al-scroll h-full">
      <Header>
        <dl className="flex flex-wrap gap-x-10 gap-y-4">
          <Figure label={s.images} value={st?.images} />
          <Figure label={s.snips} value={st?.snips} />
          <Figure label={s.buildings} value={counts.data ? buildings.length : undefined} />
          <Figure label={people} value={counts.data ? architects.length : undefined} />
          <Figure label={s.favorites} value={st?.favorites} />
        </dl>
      </Header>
      <div className="space-y-16 px-6 pt-10 pb-16">
        <div className="grid gap-x-16 gap-y-14 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
          <ChartSection id="decade" title={scope === "art" ? s.decadeArt : s.decade} rows={decades} lead />
          <div className="min-w-0 space-y-12">
            {st && (
              <section aria-labelledby="ins-coverage">
                <SectionHead id="coverage" title={s.coverage} />
                <ul className="mt-4 space-y-4">
                  <Meter label={s.tagged} value={st.tagged} total={st.images} />
                  <Meter label={s.withBuilding} value={st.withBuilding} total={st.images} />
                  <Meter label={s.withBoxes} value={st.withBoxes} total={st.images} />
                </ul>
              </section>
            )}
            <ChartSection id="taken" title={s.taken} rows={taken} />
          </div>
        </div>

        <div>
          <div className="border-t border-line pt-8 columns-[272px] gap-x-16">
            {lists.map((l) => (
              <Ranked key={l.id} {...l} />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

function Header({ children }: { children?: React.ReactNode }) {
  return (
    <header className="mx-6 flex flex-wrap items-end justify-between gap-x-12 gap-y-6 border-b border-line pt-7 pb-5">
      <div className="min-w-0">
        <h1 className="display text-3xl font-bold">{titleCase(s.title)}</h1>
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

function SectionHead({ id, title, children }: { id: string; title: string; children?: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4 border-b border-line pb-2.5">
      <div className="min-w-0">
        <h2 id={`ins-${id}`} className="font-display text-md font-bold text-ink">
          {titleCase(title)}
        </h2>
      </div>
      {children}
    </div>
  );
}

/** How far a job has got: the share in words, then a bar. Ink, not the accent: it is not the lead. */
function Meter({ label, value, total }: { label: string; value: number; total: number }) {
  const share = total > 0 ? value / total : 0;
  const pct = Math.round(share * 100);
  return (
    <li>
      <div className="flex items-baseline justify-between gap-4">
        <span className="text-base text-ink">{label}</span>
        <span className="tabular text-sm text-ink-3">
          {s.ofTotal(value, total)} <span className="ml-2 text-ink">{pct}%</span>
        </span>
      </div>
      <div role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={total} aria-valuenow={value} aria-valuetext={`${s.ofTotal(value, total)} (${pct}%)`} className="mt-2 h-1 overflow-hidden rounded-full bg-line">
        <div className="h-full rounded-full bg-ink" style={{ width: `${share * 100}%` }} />
      </div>
    </li>
  );
}

/** One facet's most pictured values: a name that opens its images, its count, and a thin bar. */
function Ranked({ id, title, rows }: { id: string; title: string; rows: Row[] }) {
  const max = rows[0]?.count ?? 0;
  return (
    <section aria-labelledby={`ins-${id}`} className="mb-12 break-inside-avoid">
      <SectionHead id={id} title={title} />
      {rows.length === 0 ? (
        <p className="py-4 text-sm text-ink-3">{s.noData}</p>
      ) : (
        <ol className="mt-2">
          {rows.map((r, i) => (
            <li key={r.id} className="py-1.5">
              <div className="flex items-baseline text-base">
                {r.clause ? (
                  <QueryLink query={r.clause} title={r.label} className="min-w-0 truncate text-ink-2">
                    {r.label}
                  </QueryLink>
                ) : (
                  <span className="min-w-0 truncate text-ink-2">{r.label}</span>
                )}
                <Count value={r.count} label={s.imagesN(r.count)} />
              </div>
              <div aria-hidden className={cn("mt-1.5 h-0.5 rounded-full", i === 0 ? "bg-ink" : "bg-line-strong")} style={{ width: `${max > 0 ? (r.count / max) * 100 : 0}%` }} />
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

/** A column chart with a table view. The lead chart is larger and marks its tallest column. */
function ChartSection({ id, title, rows, lead = false }: { id: string; title: string; rows: Row[]; lead?: boolean }) {
  const [table, setTable] = useState(false);
  return (
    <section aria-labelledby={`ins-${id}`} className="min-w-0">
      <SectionHead id={id} title={title}>
        {rows.length > 0 && (
          <button type="button" aria-pressed={table} aria-label={table ? s.showChart(title) : s.showTable(title)} onClick={() => setTable((t) => !t)} className="shrink-0 rounded-xs text-2xs text-ink-3 hover:text-ink">
            {table ? s.chart : s.table}
          </button>
        )}
      </SectionHead>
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
                    <QueryLink query={r.clause} title={r.label} className="text-ink">
                      {r.label}
                    </QueryLink>
                  ) : (
                    r.label
                  )}
                </td>
                <td className="tabular py-1.5 text-right text-ink-2">{r.count.toLocaleString()}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <Columns rows={rows} title={title} lead={lead} />
      )}
    </section>
  );
}

function Columns({ rows, title, lead }: { rows: Row[]; title: string; lead: boolean }) {
  const reduce = useReduceMotion();
  // The tallest column is its own series, so it can take the accent.
  const data = useMemo(() => {
    const peak = lead ? rows.reduce((best, r, i) => (r.count > rows[best]!.count ? i : best), 0) : -1;
    return rows.map((r, i) => ({ name: r.label, rest: i === peak ? 0 : r.count, peak: i === peak ? r.count : 0 }));
  }, [rows, lead]);
  const widest = lead ? 36 : 14;
  return (
    <figure aria-label={title} className="mt-3">
      <BarChart
        data={data}
        stacked
        aspectRatio="auto"
        className={lead ? "h-[320px]" : "h-[152px]"}
        margin={{ top: 12, right: 8, bottom: 28, left: 8 }}
        barWidth={Math.min(widest, Math.max(6, (lead ? 560 : 240) / Math.max(1, rows.length)))}
        animationDuration={reduce ? 0 : 700}
      >
        {lead && <Grid horizontal numTicksRows={4} strokeDasharray="" />}
        <Bar dataKey="rest" fill={lead ? "var(--chart-1)" : "var(--chart-2)"} lineCap={4} animate={!reduce} fadedOpacity={0.45} />
        <Bar dataKey="peak" fill="var(--al-accent)" lineCap={4} animate={!reduce} fadedOpacity={0.45} showValue={lead} valueLabelPosition="top" valueLabelColor="var(--al-on-accent)" />
        <BarXAxis maxLabels={lead ? 10 : 4} />
        <ChartTooltip
          showDatePill={false}
          content={({ point }) => (
            <div className="px-3.5 py-2.5">
              <div className="text-md font-medium text-ink">{(Number(point.rest ?? 0) + Number(point.peak ?? 0)).toLocaleString()}</div>
              <div className="mt-0.5 text-xs text-ink-3">{String(point.name)}</div>
            </div>
          )}
        />
      </BarChart>
    </figure>
  );
}
