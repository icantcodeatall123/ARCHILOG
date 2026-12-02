import { useMemo } from "react";
import { usePeople, useProjects } from "@/ipc/queries";
import { COUNTRIES, canonicalCountry } from "@/lib/places";
import { strings } from "@/strings";
import { Select } from "@/components/ui/controls";

/** How many of the most used countries head the list. */
const TOP = 5;

/**
 * The countries used most in the library, most first: each work and each person placed in a
 * country counts once for it (D-104). Ties go alphabetically.
 */
export function useTopCountries(limit = TOP): string[] {
  const projects = useProjects();
  const people = usePeople();
  return useMemo(() => {
    const counts = new Map<string, number>();
    const add = (c: string | null | undefined) => {
      const name = canonicalCountry(c);
      if (name) counts.set(name, (counts.get(name) ?? 0) + 1);
    };
    for (const p of projects.data ?? []) add(p.country);
    for (const p of people.data ?? []) add(p.country);
    return [...counts]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, limit)
      .map(([name]) => name);
  }, [projects.data, people.data, limit]);
}

/**
 * A country, picked from the list. The five used most in the library come first, so the usual
 * ones are at the top instead of a long scroll away; every country follows in alphabetical order.
 * Type the first letters to jump.
 */
export function CountrySelect({
  value,
  onChange,
  label = strings.tagging.country,
  autoFocus,
  wrapperClassName = "mt-1 w-full",
}: {
  value: string;
  onChange: (country: string) => void;
  label?: string;
  autoFocus?: boolean;
  wrapperClassName?: string;
}) {
  const s = strings.tagging;
  const top = useTopCountries();
  // A country written some other way before the list existed stays selectable, so it isn't lost.
  const extra = value && !COUNTRIES.includes(value) && !top.includes(value) ? value : null;
  return (
    <Select wrapperClassName={wrapperClassName} autoFocus={autoFocus} aria-label={label} value={value} onChange={(ev) => onChange(ev.target.value)}>
      <option value="">{s.chooseCountry}</option>
      {extra && <option value={extra}>{extra}</option>}
      {top.length > 0 && (
        <optgroup label={s.mostUsedCountries}>
          {top.map((c) => (
            <option key={`top:${c}`} value={c}>
              {c}
            </option>
          ))}
        </optgroup>
      )}
      <optgroup label={s.allCountries}>
        {COUNTRIES.map((c) => (
          <option key={c} value={c}>
            {c}
          </option>
        ))}
      </optgroup>
    </Select>
  );
}
