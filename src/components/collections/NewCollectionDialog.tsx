import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { api } from "@/ipc";
import { useExecute } from "@/ipc/queries";
import { strings } from "@/strings";
import { Button } from "@/components/ui/button";
import { Input, Segmented } from "@/components/ui/controls";
import { Dialog } from "@/components/ui/dialog";

const s = strings.collections;

/** Create a manual collection, or a smart one from a search. */
export function NewCollectionDialog({ open, onOpenChange, query: initialQuery, title }: { open: boolean; onOpenChange: (o: boolean) => void; query?: string; title?: string }) {
  const execute = useExecute();
  const navigate = useNavigate();
  const [name, setName] = useState(title ?? "");
  const [kind, setKind] = useState<"manual" | "smart">(initialQuery ? "smart" : "manual");
  const [query, setQuery] = useState(initialQuery ?? "");
  const [error, setError] = useState<string | null>(null);
  const create = async () => {
    if (!name.trim()) return;
    if (kind === "smart") {
      const e = await api.checkQuery(query).catch(() => null);
      if (e) {
        setError(e.message);
        return;
      }
    }
    execute.mutate(
      { type: "createCollection", name: name.trim(), kind, query: kind === "smart" ? query.trim() : null },
      {
        onSuccess: (r) => {
          onOpenChange(false);
          const id = r.created[0];
          if (id) void navigate({ to: "/collection/$id", params: { id } });
        },
      },
    );
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={kind === "smart" && initialQuery ? s.saveSearch : s.new}>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          void create();
        }}
      >
        <label className="block">
          <span className="caps text-2xs text-ink-3">{s.name}</span>
          <Input autoFocus value={name} onChange={(e) => setName(e.target.value)} className="mt-1" />
        </label>
        {!initialQuery && (
          <Segmented<"manual" | "smart">
            label={s.kind}
            value={kind}
            onChange={setKind}
            options={[
              { value: "manual", label: s.manual },
              { value: "smart", label: s.smart },
            ]}
          />
        )}
        {kind === "smart" && (
          <label className="block">
            <span className="caps text-2xs text-ink-3">{s.query}</span>
            <Input
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setError(null);
              }}
              placeholder={strings.shell.searchPlaceholder}
              aria-invalid={!!error}
              className="mt-1"
            />
            {error ? <span className="mt-1 block text-sm text-danger">{error}</span> : <span className="mt-1 block text-sm text-ink-3">{s.smartHint}</span>}
          </label>
        )}
        <div className="flex justify-end gap-2 pt-2">
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            {s.cancel}
          </Button>
          <Button variant="primary" type="submit" disabled={!name.trim() || (kind === "smart" && !query.trim())}>
            {s.create}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
