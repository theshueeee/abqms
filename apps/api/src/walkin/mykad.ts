/** Finds a MyKad number, printed as 950410-14-1234, and returns its 12 digits. */
export function parseMyKadNumber(text: string): string | null {
  const match = text.match(/(?<!\d)(\d{6})[-\s]{0,3}(\d{2})[-\s]{0,3}(\d{4})(?!\d)/);
  return match ? match.slice(1).join("") : null;
}

/**
 * The birth date (YYYY-MM-DD) in the first six digits, or null when they are not a real date.
 * The card prints no century, so a date that would be in the future belongs to the 1900s.
 */
function birthDateFromMyKad(digits: string, today: Date): string | null {
  const [year, month, day] = [digits.slice(0, 2), digits.slice(2, 4), digits.slice(4, 6)].map(Number);
  for (const century of [2000, 1900]) {
    const date = new Date(Date.UTC(century + year, month - 1, day));
    const isRealDate = date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
    if (isRealDate && date <= today) return date.toISOString().slice(0, 10);
  }
  return null;
}

/** Like parseMyKadNumber, but for scanned text: a number without a real birth date is a misread. */
export function findScannedMyKadNumber(text: string, today = new Date()): string | null {
  const digits = parseMyKadNumber(text);
  return digits && birthDateFromMyKad(digits, today) ? digits : null;
}

/** How many single-letter changes turn one text into the other. */
function editDistance(left: string, right: string): number {
  let previous = Array.from({ length: right.length + 1 }, (_, index) => index);
  for (let row = 1; row <= left.length; row += 1) {
    const current = [row];
    for (let column = 1; column <= right.length; column += 1) {
      current.push(Math.min(
        previous[column] + 1,
        current[column - 1] + 1,
        previous[column - 1] + (left[row - 1] === right[column - 1] ? 0 : 1),
      ));
    }
    previous = current;
  }
  return previous[right.length];
}

const STREET_WORDS = ["TAMAN", "JALAN", "KAMPUNG", "LORONG", "SIMPANG"];

/** Repairs one wrong letter in the words that most Malaysian addresses contain. */
function repairStreetWords(line: string): string {
  return line.replace(/[A-Z]{4,}/g, (word) => STREET_WORDS.find((known) => editDistance(word, known) <= 1) ?? word);
}

const NAME_LINK = "BIN|BINTI|BTE|A/L|A/P|S/O|D/O|ANAK";
const ADDRESS_LINE = /^\W*(\d.*[A-Z]{3}|(NO|LOT|UNIT|BLOK|BLOCK|JALAN|JLN|LORONG|LRG|KAMPUNG|KG|TAMAN|TMN|FLAT|PANGSAPURI|APARTMENT|FELDA|PERSIARAN|SEKSYEN|BATU)\b)/;
const CARD_WORDS = /\b(WARGANEGARA|PEMASTAUTIN|LELAKI|PEREMPUAN|MALAYSIA|PENGENALAN|MYKAD|IDENTITY|CARD)\b/;

/** The longest run of capitalised words, which drops the stray characters OCR adds around a name. */
function nameWords(line: string): string {
  const runs = line.match(/(?<![A-Za-z])(?:A\/[LP]|[SD]\/O|@|[A-Z][A-Z'’.-]+)(?:\s+(?:A\/[LP]|[SD]\/O|@|[A-Z][A-Z'’.-]+))*(?![A-Za-z])/g) ?? [];
  return runs.reduce((longest, run) => (run.length > longest.length ? run : longest), "").replace(/\s+/g, " ");
}

type PrintedName = { name: string; nextLine: number };

/** On a MyKad the name is printed below the number and above the address. */
function findName(lines: string[]): PrintedName | null {
  for (let index = 0; index < lines.length; index += 1) {
    if (ADDRESS_LINE.test(lines[index])) return null;
    if (CARD_WORDS.test(lines[index])) continue;
    const name = nameWords(lines[index]);
    if (!name.includes(" ") || name.length < 6) continue;
    // A long name continues on the next line, which then starts or follows a word such as BIN.
    const next = lines[index + 1] ?? "";
    const continues = new RegExp(`(^| )(${NAME_LINK})$`).test(name) || new RegExp(`^(${NAME_LINK}) `).test(next);
    const rest = continues && !ADDRESS_LINE.test(next) && !CARD_WORDS.test(next) ? nameWords(next) : "";
    return { name: `${name} ${rest}`.trim().slice(0, 120), nextLine: index + (rest ? 2 : 1) };
  }
  return null;
}

/** How each state is printed on a card, and the first two digits of its postcodes. */
const STATES: [name: string, printed: RegExp, postcodes: number[]][] = [
  ["Kuala Lumpur", /PERSEKUTUAN\W*(KL|KUALA)|^W\W*P\W*KUALA/, [50, 51, 52, 53, 54, 55, 56, 57, 58, 59, 60]],
  ["Putrajaya", /^W.*PUTRAJAYA/, [62]],
  ["Labuan", /^W.*LABUAN/, [87]],
  ["Perlis", /^PERLIS/, [1, 2]],
  ["Kedah", /^KEDAH/, [5, 6, 7, 8, 9]],
  ["Pulau Pinang", /^(PULAU|P\W*) ?PINANG/, [10, 11, 12, 13, 14]],
  ["Kelantan", /^KELANTAN/, [15, 16, 17, 18]],
  ["Terengganu", /^TERENGGANU/, [20, 21, 22, 23, 24]],
  ["Pahang", /^PAHANG/, [25, 26, 27, 28, 39, 49, 69]],
  ["Perak", /^PERAK/, [30, 31, 32, 33, 34, 35, 36]],
  ["Selangor", /^SELANGOR/, [40, 41, 42, 43, 44, 45, 46, 47, 48, 63, 64, 68]],
  ["Negeri Sembilan", /^N.*SEMBILAN/, [70, 71, 72, 73]],
  ["Melaka", /^MELAKA/, [75, 76, 77, 78]],
  ["Johor", /^JOHOR/, [79, 80, 81, 82, 83, 84, 85, 86]],
  ["Sabah", /^SABAH/, [88, 89, 90, 91]],
  ["Sarawak", /^SARAWAK/, [93, 94, 95, 96, 97, 98]],
];

const stateOfPostcode = (postcode: string): string | null =>
  STATES.find(([, , prefixes]) => prefixes.includes(Number(postcode.slice(0, 2))))?.[0] ?? null;

/** The state printed below the postcode line or, when that is unreadable, the one the postcode belongs to. */
function findState(linesBelowPostcode: string[], postcode: string): string | null {
  for (const line of linesBelowPostcode.slice(0, 5)) {
    const letters = line.replace(/[^A-Z]/g, "");
    const printed = STATES.find(([, pattern]) => pattern.test(line))
      ?? STATES.find(([name]) => editDistance(letters, name.toUpperCase().replace(" ", "")) <= (name.length >= 8 ? 2 : 1));
    if (printed) return printed[0];
  }
  return stateOfPostcode(postcode);
}

type PrintedAddress = Pick<ScannedMyKad, "home_address" | "home_postcode" | "home_city" | "home_state">;

/** The address runs from below the name to the postcode line; without a postcode its end is unknown. */
function findAddress(lines: string[]): PrintedAddress | null {
  const postcodeLine = /^\W*(\d{5})\s+([A-Z][A-Z' .-]*[A-Z])(?![a-z])/;
  const end = lines.findIndex((line) => postcodeLine.test(line));
  if (end < 1) return null;
  const [, postcode, city] = lines[end].match(postcodeLine)!;
  const street = lines.slice(0, end)
    .filter((line) => !/^\W*ISLAM\W*$/.test(line) && (ADDRESS_LINE.test(line) || !CARD_WORDS.test(line)))
    .map((line) => repairStreetWords((line.match(/[A-Z0-9][A-Z0-9 /,.()#&'-]*(?![a-z])/g) ?? [])
      .reduce((longest, run) => (run.length > longest.length ? run : longest), "")
      .replace(/[^A-Z0-9)]+$/, "")))
    .filter((line) => /[A-Z]{3}/.test(line) || (/\d/.test(line) && line.length >= 4));
  if (street.length === 0) return null;
  return {
    home_address: street.join(", ").slice(0, 500),
    home_postcode: postcode,
    home_city: city.replace(/( [A-Z]{1,2})+$/, "").toLowerCase().replace(/(^|[ -])[a-z]/g, (start) => start.toUpperCase()).slice(0, 100),
    home_state: findState(lines.slice(end + 1), postcode),
  };
}

/** The name and address, each from the first pass over the card that shows it. */
function findPrintedDetails(text: string): { name: string | null; address: PrintedAddress | null } {
  const lines = text.split("\n").map((line) => line.trim()).filter(Boolean);
  const numberLines = lines.flatMap((line, index) => (parseMyKadNumber(line) ? [index] : []));
  let name: string | null = null;
  let address: PrintedAddress | null = null;
  numberLines.forEach((numberLine, pass) => {
    const below = lines.slice(numberLine + 1, numberLines[pass + 1]);
    const printedName = findName(below);
    const firstAddressLine = printedName?.nextLine ?? below.findIndex((line) => ADDRESS_LINE.test(line));
    name ??= printedName?.name ?? null;
    if (firstAddressLine >= 0) address ??= findAddress(below.slice(firstAddressLine));
  });
  return { name, address };
}

/** Only citizens' cards say WARGANEGARA; a permanent resident's says PEMASTAUTIN TETAP. */
function findNationality(text: string): "Malaysian" | null {
  if (/BUKAN|PEMAS|TETAP/.test(text)) return null;
  const printed = text.split("\n").map((line) => line.replace(/[^A-Z]/g, ""));
  return printed.some((line) => line.includes("WARGANEGARA") || editDistance(line, "WARGANEGARA") <= 4) ? "Malaysian" : null;
}

export type ScannedMyKad = {
  id_number: string | null;
  full_name: string | null;
  date_of_birth: string | null;
  gender: "Male" | "Female" | null;
  nationality: "Malaysian" | null;
  home_address: string | null;
  home_postcode: string | null;
  home_city: string | null;
  home_state: string | null;
};

const NOTHING_FOUND: ScannedMyKad = {
  id_number: null,
  full_name: null,
  date_of_birth: null,
  gender: null,
  nationality: null,
  home_address: null,
  home_postcode: null,
  home_city: null,
  home_state: null,
};

/** Reads the card's details. Without a believable ID number nothing else is trusted either. */
export function parseMyKad(text: string, today = new Date()): ScannedMyKad {
  const idNumber = findScannedMyKadNumber(text, today);
  if (!idNumber) return NOTHING_FOUND;
  const { name, address } = findPrintedDetails(text);
  const gender = Number(idNumber.at(-1)) % 2 === 1 ? "Male" : "Female"; // The last digit is odd for men.
  return {
    ...NOTHING_FOUND,
    id_number: idNumber,
    // The slash in A/L is often misread, as in "AR." or "AA.", which no name contains.
    full_name: name && gender === "Male" ? name.replace(/ (A[AIR]L?\.?|A[LM]\.) /, " A/L ") : name,
    date_of_birth: birthDateFromMyKad(idNumber, today),
    gender,
    nationality: findNationality(text),
    ...address,
  };
}

export type ScannedField = keyof ScannedMyKad;

/** The value closest to all the others, and whether every reading gave exactly that value. */
function agree<T extends string>(values: T[], readings: number): { value: T | null; sure: boolean } {
  const totalDistance = (value: T) => values.reduce((sum, other) => sum + editDistance(value, other), 0);
  const value = [...values].sort((left, right) => totalDistance(left) - totalDistance(right))[0] ?? null;
  return { value, sure: readings > 1 && values.filter((other) => other === value).length === readings };
}

/** Combines several readings of one card. Fields the readings disagree on are listed as unsure. */
export function combineReadings(texts: string[], today = new Date()): { card: ScannedMyKad; unsure: ScannedField[] } {
  const cards = texts.map((text) => parseMyKad(text, today)).filter((card) => card.id_number);
  // "AL" and "A." can be part of a name, so they only count as A/L when another reading shows A/L.
  if (cards.some((card) => card.full_name?.includes(" A/L "))) {
    for (const card of cards) card.full_name = card.full_name?.replace(/ (AL|A\.) /, " A/L ") ?? null;
  }
  const numbers = cards.map((card) => card.id_number!);
  const votes = (number: string) => numbers.filter((other) => other === number).length;
  const idNumber = [...numbers].sort((left, right) => votes(right) - votes(left))[0];
  if (!idNumber) return { card: NOTHING_FOUND, unsure: [] };

  // A single reading has nothing to confirm it, and one wrong digit is another person's number.
  const unsure: ScannedField[] = numbers.length > 1 && votes(idNumber) === numbers.length ? [] : ["id_number"];
  // The birth date and gender come from the number, so they must come from the number that was chosen.
  const card = { ...cards.find((candidate) => candidate.id_number === idNumber)! };
  for (const field of ["full_name", "home_address", "home_postcode", "home_city", "home_state"] as const) {
    const { value, sure } = agree(cards.flatMap((candidate) => candidate[field] ?? []), cards.length);
    card[field] = value;
    if (value && !sure) unsure.push(field);
  }
  // All readings can misread the same digit; a postcode from another state gives that away.
  if (card.home_postcode && stateOfPostcode(card.home_postcode) !== card.home_state && !unsure.includes("home_postcode")) {
    unsure.push("home_postcode");
  }
  // A wrong town usually means a wrong postcode too, so the address is checked as a whole.
  if (unsure.some((field) => field.startsWith("home_"))) {
    for (const field of ["home_address", "home_postcode", "home_city", "home_state"] as const) {
      if (card[field] && !unsure.includes(field)) unsure.push(field);
    }
  }
  card.nationality = cards.some((candidate) => candidate.nationality) ? "Malaysian" : null;
  return { card, unsure };
}
