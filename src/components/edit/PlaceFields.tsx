import { COUNTRIES, US_STATES, US_TERRITORIES, canonicalCountry, canonicalState, isUnitedStates } from "@/lib/places";
import { strings } from "@/strings";
import { Input, Select } from "@/components/ui/controls";

export type Place = { country: string; region: string; city: string };

/** A place as the fields show it: the country and a US state as the lists name them. */
export function placeOf(p: { country?: string | null; region?: string | null; city?: string | null }): Place {
  const country = canonicalCountry(p.country);
  return { country, region: isUnitedStates(country) ? canonicalState(p.region) : (p.region ?? "").trim(), city: p.city ?? "" };
}

/** The place as a work input: empty fields are cleared. */
export const placeInput = (p: Place) => ({ country: p.country.trim() || null, region: p.region.trim() || null, city: p.city.trim() || null });

function Label({ children }: { children: React.ReactNode }) {
  return <span className="caps text-2xs text-ink-3">{children}</span>;
}

/**
 * Country, then state and city: every form that places a work starts with these. The country is
 * picked from the list (type its first letters to jump). For the United States the state is
 * picked too; elsewhere it is free text, since a region means different things in different
 * countries.
 */
export function PlaceFields({ value, onChange, autoFocus }: { value: Place; onChange: (p: Place) => void; autoFocus?: boolean }) {
  const s = strings.tagging;
  const us = isUnitedStates(value.country);
  // A country written some other way before the list existed stays selectable, so it isn't lost.
  const extraCountry = value.country && !COUNTRIES.includes(value.country) ? value.country : null;
  const extraState = us && value.region && ![...US_STATES, ...US_TERRITORIES].some(([n]) => n === value.region) ? value.region : null;
  return (
    <>
      <label className="col-span-2 block">
        <Label>{s.country}</Label>
        <Select
          wrapperClassName="mt-1 w-full"
          autoFocus={autoFocus}
          aria-label={s.country}
          value={value.country}
          // A state from one country means nothing in another.
          onChange={(ev) => onChange({ ...value, country: ev.target.value, region: ev.target.value === value.country ? value.region : "" })}
        >
          <option value="">{s.chooseCountry}</option>
          {extraCountry && <option value={extraCountry}>{extraCountry}</option>}
          {COUNTRIES.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </Select>
      </label>
      <label className="block min-w-0">
        <Label>{us ? s.state : s.region}</Label>
        {us ? (
          <Select wrapperClassName="mt-1 w-full" aria-label={s.state} value={value.region} onChange={(ev) => onChange({ ...value, region: ev.target.value })}>
            <option value="">{s.chooseState}</option>
            {extraState && <option value={extraState}>{extraState}</option>}
            <optgroup label={s.states}>
              {US_STATES.map(([name]) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </optgroup>
            <optgroup label={s.territories}>
              {US_TERRITORIES.map(([name]) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </optgroup>
          </Select>
        ) : (
          <Input className="mt-1" aria-label={s.region} value={value.region} spellCheck={false} onChange={(ev) => onChange({ ...value, region: ev.target.value })} />
        )}
      </label>
      <label className="block min-w-0">
        <Label>{s.city}</Label>
        <Input className="mt-1" aria-label={s.city} value={value.city} spellCheck={false} onChange={(ev) => onChange({ ...value, city: ev.target.value })} />
      </label>
    </>
  );
}
