import { useState } from "react";
import { titleCase } from "@/lib/titleCase";
import { api } from "@/ipc";
import type { JobProgress } from "@/ipc/types";
import { cn } from "@/lib/utils";
import { strings } from "@/strings";
import { PopoverContent, PopoverRoot, PopoverTrigger } from "@/components/ui/popover";

/** The jobs indicator in the top bar; opens a panel with progress, pause, and cancel. */
export function JobsButton({ jobs }: { jobs: JobProgress[] }) {
  const [open, setOpen] = useState(false);
  const active = jobs.filter((j) => j.status === "running" || j.status === "queued" || j.status === "paused");
  const total = active.reduce((a, j) => a + j.total, 0);
  const done = active.reduce((a, j) => a + j.done, 0);
  const pct = total > 0 ? Math.min(1, done / total) : 0;
  const failed = jobs.reduce((a, j) => a + j.errors, 0);
  // Nothing running and nothing wrong: the top bar shows nothing (no "Up to date").
  if (active.length === 0 && failed === 0) return null;
  return (
    <PopoverRoot open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" aria-label={strings.shell.jobs} className="flex items-center gap-2 py-1 text-xs text-ink-2 hover:text-ink">
          <span className="relative block h-1 w-10 overflow-hidden rounded-full bg-line">
            <span className={cn("absolute inset-y-0 left-0 bg-brand", active.length === 0 && "bg-line-strong")} style={{ width: `${active.length ? Math.max(4, pct * 100) : 100}%` }} />
          </span>
          <span className={cn("tabular", active.length === 0 && "text-danger")}>{active.length ? `${Math.round(pct * 100)}%` : strings.jobs.errors(failed)}</span>
        </button>
      </PopoverTrigger>
      <PopoverContent open={open} align="end" className="w-max max-w-[min(36rem,calc(100vw-32px))] min-w-[380px] p-0">
        <h2 className="border-b border-line px-5 py-3.5 font-display text-md font-bold text-ink">{titleCase(strings.jobs.title)}</h2>
        {jobs.length === 0 ? (
          <p className="px-5 py-8 text-base text-ink-3">{strings.jobs.none}</p>
        ) : (
          <ul className="al-scroll max-h-[360px]">
            {jobs.map((j) => (
              <JobRow key={j.id} job={j} />
            ))}
          </ul>
        )}
      </PopoverContent>
    </PopoverRoot>
  );
}

function JobRow({ job }: { job: JobProgress }) {
  const s = strings.jobs;
  const running = job.status === "running" || job.status === "queued";
  const pct = job.total > 0 ? job.done / job.total : 0;
  return (
    <li className="border-b border-line px-5 py-4 last:border-b-0">
      <div className="flex items-baseline justify-between gap-3">
        <span className="truncate text-base text-ink">{job.label}</span>
        <span className="shrink-0 text-2xs text-ink-3">{s.statuses[job.status] ?? job.status}</span>
      </div>
      <div className="mt-2.5 h-1 overflow-hidden rounded-full bg-line">
        <div className="h-full rounded-full bg-brand" style={{ width: `${Math.round(pct * 100)}%` }} />
      </div>
      <div className="tabular mt-1.5 flex flex-wrap gap-x-3 text-xs text-ink-3">
        <span>{s.progress(job.done, job.total)}</span>
        {job.filesPerSecond != null && job.filesPerSecond > 0 && <span>{s.rate(job.filesPerSecond)}</span>}
        {job.cloudOnly > 0 && <span>{s.cloud(job.cloudOnly)}</span>}
        {job.errors > 0 && <span className="text-danger">{s.errors(job.errors)}</span>}
        {job.message && <span>{job.message}</span>}
      </div>
      {(running || job.status === "paused") && (
        <div className="mt-3 flex gap-5">
          <button type="button" className="text-2xs text-ink-2 hover:text-ink" onClick={() => void api.controlJob(job.id, job.status === "paused" ? "resume" : "pause")}>
            {job.status === "paused" ? s.resume : s.pause}
          </button>
          <button type="button" className="text-2xs text-ink-2 hover:text-danger" onClick={() => void api.controlJob(job.id, "cancel")}>
            {s.cancel}
          </button>
        </div>
      )}
    </li>
  );
}
