// Where a work stands: the countries offered in the country list, and the US states offered when
// the country is the United States. Names are the short English ones the starter catalog uses
// ("United States", "United Kingdom"), so a picked country and a catalog country are one value.

export const COUNTRIES: readonly string[] = [
  "Afghanistan", "Albania", "Algeria", "Andorra", "Angola", "Antigua and Barbuda", "Argentina", "Armenia", "Australia", "Austria", "Azerbaijan",
  "Bahamas", "Bahrain", "Bangladesh", "Barbados", "Belarus", "Belgium", "Belize", "Benin", "Bhutan", "Bolivia", "Bosnia and Herzegovina", "Botswana", "Brazil", "Brunei", "Bulgaria", "Burkina Faso", "Burundi",
  "Cabo Verde", "Cambodia", "Cameroon", "Canada", "Central African Republic", "Chad", "Chile", "China", "Colombia", "Comoros", "Costa Rica", "Côte d'Ivoire", "Croatia", "Cuba", "Cyprus", "Czechia",
  "Democratic Republic of the Congo", "Denmark", "Djibouti", "Dominica", "Dominican Republic",
  "Ecuador", "Egypt", "El Salvador", "Equatorial Guinea", "Eritrea", "Estonia", "Eswatini", "Ethiopia",
  "Fiji", "Finland", "France",
  "Gabon", "Gambia", "Georgia", "Germany", "Ghana", "Greece", "Greenland", "Grenada", "Guatemala", "Guinea", "Guinea-Bissau", "Guyana",
  "Haiti", "Honduras", "Hong Kong", "Hungary",
  "Iceland", "India", "Indonesia", "Iran", "Iraq", "Ireland", "Israel", "Italy",
  "Jamaica", "Japan", "Jordan",
  "Kazakhstan", "Kenya", "Kiribati", "Kosovo", "Kuwait", "Kyrgyzstan",
  "Laos", "Latvia", "Lebanon", "Lesotho", "Liberia", "Libya", "Liechtenstein", "Lithuania", "Luxembourg",
  "Macau", "Madagascar", "Malawi", "Malaysia", "Maldives", "Mali", "Malta", "Marshall Islands", "Mauritania", "Mauritius", "Mexico", "Micronesia", "Moldova", "Monaco", "Mongolia", "Montenegro", "Morocco", "Mozambique", "Myanmar",
  "Namibia", "Nauru", "Nepal", "Netherlands", "New Zealand", "Nicaragua", "Niger", "Nigeria", "North Korea", "North Macedonia", "Norway",
  "Oman",
  "Pakistan", "Palau", "Palestine", "Panama", "Papua New Guinea", "Paraguay", "Peru", "Philippines", "Poland", "Portugal",
  "Qatar",
  "Republic of the Congo", "Romania", "Russia", "Rwanda",
  "Saint Kitts and Nevis", "Saint Lucia", "Saint Vincent and the Grenadines", "Samoa", "San Marino", "São Tomé and Príncipe", "Saudi Arabia", "Senegal", "Serbia", "Seychelles", "Sierra Leone", "Singapore", "Slovakia", "Slovenia", "Solomon Islands", "Somalia", "South Africa", "South Korea", "South Sudan", "Spain", "Sri Lanka", "Sudan", "Suriname", "Sweden", "Switzerland", "Syria",
  "Taiwan", "Tajikistan", "Tanzania", "Thailand", "Timor-Leste", "Togo", "Tonga", "Trinidad and Tobago", "Tunisia", "Turkey", "Turkmenistan", "Tuvalu",
  "Uganda", "Ukraine", "United Arab Emirates", "United Kingdom", "United States", "Uruguay", "Uzbekistan",
  "Vanuatu", "Vatican City", "Venezuela", "Vietnam",
  "Yemen",
  "Zambia", "Zimbabwe",
];

export const UNITED_STATES = "United States";

/** The 50 states and the District of Columbia, with their postal codes. */
export const US_STATES: readonly (readonly [name: string, code: string])[] = [
  ["Alabama", "AL"], ["Alaska", "AK"], ["Arizona", "AZ"], ["Arkansas", "AR"], ["California", "CA"], ["Colorado", "CO"], ["Connecticut", "CT"], ["Delaware", "DE"],
  ["District of Columbia", "DC"], ["Florida", "FL"], ["Georgia", "GA"], ["Hawaii", "HI"], ["Idaho", "ID"], ["Illinois", "IL"], ["Indiana", "IN"], ["Iowa", "IA"],
  ["Kansas", "KS"], ["Kentucky", "KY"], ["Louisiana", "LA"], ["Maine", "ME"], ["Maryland", "MD"], ["Massachusetts", "MA"], ["Michigan", "MI"], ["Minnesota", "MN"],
  ["Mississippi", "MS"], ["Missouri", "MO"], ["Montana", "MT"], ["Nebraska", "NE"], ["Nevada", "NV"], ["New Hampshire", "NH"], ["New Jersey", "NJ"], ["New Mexico", "NM"],
  ["New York", "NY"], ["North Carolina", "NC"], ["North Dakota", "ND"], ["Ohio", "OH"], ["Oklahoma", "OK"], ["Oregon", "OR"], ["Pennsylvania", "PA"], ["Rhode Island", "RI"],
  ["South Carolina", "SC"], ["South Dakota", "SD"], ["Tennessee", "TN"], ["Texas", "TX"], ["Utah", "UT"], ["Vermont", "VT"], ["Virginia", "VA"], ["Washington", "WA"],
  ["West Virginia", "WV"], ["Wisconsin", "WI"], ["Wyoming", "WY"],
];

/** The inhabited US territories, offered after the states. */
export const US_TERRITORIES: readonly (readonly [name: string, code: string])[] = [
  ["American Samoa", "AS"], ["Guam", "GU"], ["Northern Mariana Islands", "MP"], ["Puerto Rico", "PR"], ["U.S. Virgin Islands", "VI"],
];

const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[.\s]+/g, " ").trim().toLowerCase();

/** Other ways a country is often written, to the name in the list. */
const COUNTRY_ALIASES: Record<string, string> = {
  usa: UNITED_STATES, us: UNITED_STATES, "u s": UNITED_STATES, "u s a": UNITED_STATES, "united states of america": UNITED_STATES, america: UNITED_STATES,
  uk: "United Kingdom", "great britain": "United Kingdom", britain: "United Kingdom", england: "United Kingdom", scotland: "United Kingdom", wales: "United Kingdom", "northern ireland": "United Kingdom",
  "czech republic": "Czechia", "ivory coast": "Côte d'Ivoire", "cape verde": "Cabo Verde", turkiye: "Turkey", "the netherlands": "Netherlands", holland: "Netherlands",
  "people's republic of china": "China", "republic of china": "Taiwan", "kingdom of the netherlands": "Netherlands", "kingdom of denmark": "Denmark",
  "state of palestine": "Palestine", "the bahamas": "Bahamas", "the gambia": "Gambia", "federated states of micronesia": "Micronesia", "republic of ireland": "Ireland", "holy see": "Vatican City",
  korea: "South Korea", "republic of korea": "South Korea", "russian federation": "Russia", swaziland: "Eswatini", burma: "Myanmar", "east timor": "Timor-Leste", macao: "Macau", uae: "United Arab Emirates",
};
const BY_FOLD = new Map(COUNTRIES.map((c) => [fold(c), c]));

/** A country as the list names it ("USA" → "United States"); a name not on the list is kept as written. */
export function canonicalCountry(country: string | null | undefined): string {
  const c = (country ?? "").trim();
  if (!c) return "";
  const f = fold(c);
  return BY_FOLD.get(f) ?? COUNTRY_ALIASES[f] ?? c;
}

export const isUnitedStates = (country: string | null | undefined) => canonicalCountry(country) === UNITED_STATES;

const STATE_BY_FOLD = new Map([...US_STATES, ...US_TERRITORIES].flatMap(([name, code]) => [[fold(name), name] as const, [fold(code), name] as const]));

/** A US state as the list names it ("CA" or "california" → "California"); anything else is kept as written. */
export function canonicalState(state: string | null | undefined): string {
  const s = (state ?? "").trim();
  return s ? (STATE_BY_FOLD.get(fold(s)) ?? s) : "";
}

/** "Fayetteville, Arkansas, United States": the parts that are known, smallest first. */
export function placeLine(p: { city?: string | null; region?: string | null; country?: string | null }): string {
  return [p.city, p.region, p.country].map((x) => x?.trim()).filter(Boolean).join(", ");
}
