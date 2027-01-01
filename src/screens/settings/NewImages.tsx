import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { api, errorMessage } from "@/ipc";
import { keys } from "@/ipc/keys";
import { useImportFolders, useSettings } from "@/ipc/queries";
import type { AppSettings, Domain } from "@/ipc/types";
import { isTauri } from "@/lib/platform";
import { titleCase } from "@/lib/titleCase";
import { cn } from "@/lib/utils";
import { useLocked, useOpenPremium } from "@/lib/premium";
import { strings } from "@/strings";
import { IconFolder, IconImage } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Input, Switch } from "@/components/ui/controls";
import { Tooltip } from "@/components/ui/tooltip";
import { chooseFolder } from "../ImportScreen";
import { Row, Section, useSave } from "./parts";

const s = strings.settings;

const FOLDER = { art: "artFolder", architecture: "architectureFolder" } as const;
const PATTERNS = {
  art: { folder: "artFolderPattern", file: "artFilePattern", by: "artist" },
  architecture: { folder: "architectureFolderPattern", file: "architectureFilePattern", by: "architect" },
} as const;
const usual = (domain: Domain) => `{${PATTERNS[domain].by}} - {title} ({year})`;
/** What only one photo has can't name a folder for them all. */
const FILE_ONLY = ["original", "n"];
const ART_ONLY = ["medium", "museum"];

/** What Plinth does with an image when it arrives (D-170), and with the files it imports (D-173). */
export function NewImages() {
  const settings = useSettings().data;
  const save = useSave();
  const byWork = settings?.fileByWork ?? true;
  // Pressing the button leaves the field first, and its pattern must be saved before files go by it.
  const saving = useRef<Promise<unknown>>(Promise.resolve());
  return (
    <>
      <Section id="new" title={s.sections.new}>
        <Row label={s.cropNewArt} hint={s.cropNewArtHint}>
          <Switch checked={settings?.cropNewArt ?? true} onChange={(v) => void save({ cropNewArt: v })} label={s.cropNewArt} />
        </Row>
      </Section>
      <Section id="imports" title={s.imports} intro={s.importsIntro}>
        <ImportFolder domain="architecture" label={s.importArchitecture} />
        <ImportFolder domain="art" label={s.importArt} />
        <Row label={s.fileByWork} hint={s.fileByWorkHint}>
          <Switch checked={byWork} onChange={(v) => void save({ fileByWork: v })} label={s.fileByWork} />
        </Row>
        {settings && byWork && (
          <>
            <Names domain="architecture" settings={settings} saving={saving} />
            <Names domain="art" settings={settings} saving={saving} />
            <ApplyNames saving={saving} />
          </>
        )}
      </Section>
    </>
  );
}

function ImportFolder({ domain, label }: { domain: Domain; label: string }) {
  const save = useSave();
  const own = useSettings().data?.[FOLDER[domain]];
  const folder = useImportFolders().data?.[domain];
  const change = async () => {
    const path = await chooseFolder(strings.importing.changeTo[domain], folder);
    if (path) await save({ [FOLDER[domain]]: path });
  };
  return (
    <Row label={label} hint={folder}>
      {own && (
        <Button variant="ghost" size="sm" aria-label={s.usualFolderFor[domain]} onClick={() => void save({ [FOLDER[domain]]: null })}>
          {s.usualFolder}
        </Button>
      )}
      <Button size="sm" aria-label={s.changeFolderFor[domain]} onClick={() => void change()} disabled={!isTauri()}>
        {s.changeFolder}
      </Button>
    </Row>
  );
}

type Part = "folder" | "file";
type Saving = React.RefObject<Promise<unknown>>;

/** The two patterns of one side, with what they make of a well-known work. */
function Names({ domain, settings, saving }: { domain: Domain; settings: AppSettings; saving: Saving }) {
  const save = useSave();
  const own = PATTERNS[domain];
  // What is typed is saved when the field is left, and only if it can be used.
  const [draft, setDraft] = useState<Partial<Record<Part, string>>>({});
  const [last, setLast] = useState<Part>("file");
  const fields = { folder: useRef<HTMLInputElement>(null), file: useRef<HTMLInputElement>(null) };
  const value = (part: Part) => draft[part] ?? settings[own[part]];
  const [folder, file] = [value("folder"), value("file")];
  const example = useQuery({ queryKey: keys.nameExample(domain, folder, file), queryFn: () => api.nameExample(domain, folder, file), placeholderData: keepPreviousData, staleTime: Infinity });
  const e = example.data;
  const problem = { folder: e?.folderProblem ?? null, file: e?.fileProblem ?? null };

  const commit = async (part: Part) => {
    const typed = draft[part];
    if (typed === undefined) return;
    // Asked again: the last answer may be about an earlier letter.
    const now = await api.nameExample(domain, value("folder"), value("file"));
    if (part === "folder" ? now.folderProblem : now.fileProblem) return;
    await save({ [own[part]]: typed.trim() });
    setDraft((d) => ({ ...d, [part]: undefined }));
  };
  const insert = (token: string) => {
    const part = FILE_ONLY.includes(token) ? "file" : last;
    const field = fields[part].current;
    if (!field) return;
    const text = value(part);
    const [from, to] = [field.selectionStart ?? text.length, field.selectionEnd ?? text.length];
    setDraft((d) => ({ ...d, [part]: `${text.slice(0, from)}{${token}}${text.slice(to)}` }));
    requestAnimationFrame(() => {
      field.focus();
      field.setSelectionRange(from + token.length + 2, from + token.length + 2);
    });
  };
  const field = (part: Part, label: string, name: string) => (
    <label className="grid grid-cols-[4rem_minmax(0,1fr)] items-center gap-x-4">
      <span className="text-sm text-ink-2">{label}</span>
      <Input
        ref={fields[part]}
        aria-label={name}
        aria-invalid={!!problem[part]}
        aria-describedby={problem[part] ? `${domain}-${part}-problem` : undefined}
        value={value(part)}
        placeholder={part === "folder" ? s.noFolder : undefined}
        spellCheck={false}
        onFocus={() => setLast(part)}
        onChange={(ev) => setDraft((d) => ({ ...d, [part]: ev.target.value }))}
        onBlur={() => {
          saving.current = commit(part).catch((err) => toast.error(errorMessage(err)));
        }}
        onKeyDown={(ev) => {
          if (ev.key === "Enter") ev.currentTarget.blur();
          if (ev.key === "Escape" && draft[part] !== undefined) {
            ev.stopPropagation();
            setDraft((d) => ({ ...d, [part]: undefined }));
          }
        }}
      />
      {problem[part] && (
        <p id={`${domain}-${part}-problem`} role="alert" className="col-start-2 mt-1.5 text-sm text-danger">
          {problem[part]}
        </p>
      )}
    </label>
  );
  const changed = folder !== usual(domain) || file !== usual(domain);

  return (
    <div className="mt-6 border-t border-line pt-5">
      <div className="flex min-h-7 items-center justify-between gap-4">
        <h3 className="text-base font-medium text-ink">{titleCase(s.names[domain])}</h3>
        {changed && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setDraft({});
              void save({ [own.folder]: usual(domain), [own.file]: usual(domain) });
            }}
          >
            {s.usualNames}
          </Button>
        )}
      </div>
      <div className="mt-3 grid gap-x-10 gap-y-4 min-[1200px]:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div className="min-w-0 space-y-3">
          {field("folder", s.folderPattern, s.folderPatternFor[domain])}
          {field("file", s.filePattern, s.filePatternFor[domain])}
          <div className="flex flex-wrap gap-1.5 pl-[calc(4rem+16px)]">
            {Object.entries(s.tokens)
              .filter(([t]) => domain === "art" || !ART_ONLY.includes(t))
              .map(([t, meaning]) => {
                const token = t === "by" ? own.by : t;
                return (
                  <Tooltip key={t} label={meaning} hint={false}>
                    {/* Pressing it must not leave the field first: that would save half a pattern. */}
                    <button type="button" aria-label={s.insert(token)} onPointerDown={(ev) => ev.preventDefault()} onClick={() => insert(token)} className="rounded-sm bg-surface px-2 py-1 text-xs text-ink-2 hover:bg-hover hover:text-ink focus-visible:al-redring">
                      {token}
                    </button>
                  </Tooltip>
                );
              })}
          </div>
        </div>
        <Example folder={e?.folder ?? ""} files={e?.files ?? []} old={!!problem.folder || !!problem.file} />
      </div>
    </div>
  );
}

/** The folder and the first two files of a work, as Explorer would show them. */
function Example({ folder, files, old }: { folder: string; files: string[]; old: boolean }) {
  const levels = folder.split("\\").filter(Boolean);
  const line = "flex min-w-0 items-start gap-2 py-0.5 text-sm [&_svg]:mt-0.5 [&_svg]:shrink-0";
  return (
    <div className={cn("min-w-0 rounded-md bg-surface px-4 py-3 transition-opacity duration-[var(--al-dur-fast)]", old && "opacity-40")} aria-hidden={old}>
      {levels.map((level, i) => (
        <div key={i} className={cn(line, "text-ink")} style={{ paddingLeft: i * 20 }}>
          <IconFolder />
          <span className="min-w-0 [overflow-wrap:anywhere]">{level}</span>
        </div>
      ))}
      {files.map((f) => (
        <div key={f} className={cn(line, "text-ink-2")} style={{ paddingLeft: levels.length * 20 }}>
          <IconImage />
          <span className="min-w-0 [overflow-wrap:anywhere]">{f}</span>
        </div>
      ))}
    </div>
  );
}

function ApplyNames({ saving }: { saving: Saving }) {
  const [busy, setBusy] = useState(false);
  const locked = useLocked("cardImport");
  const openPremium = useOpenPremium();
  const apply = async () => {
    if (locked) return openPremium();
    setBusy(true);
    try {
      await saving.current;
      const r = await api.fileImported();
      toast(r.moved === 0 && r.stuck > 0 ? s.renameStuck(r.stuck) : s.renamed(r.moved), { description: r.moved > 0 && r.stuck > 0 ? s.renameStuck(r.stuck) : undefined });
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="mt-6 border-t border-line pt-5">
      <Button onClick={() => void apply()} disabled={busy}>
        {s.applyNames}
      </Button>
    </div>
  );
}
