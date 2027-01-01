// Numbers, days and names as they are shown and searched.

/** The day as written, never moved into another time zone. */
export function dayWords(day: string): string {
  return new Date(`${day}T00:00:00Z`).toLocaleDateString(undefined, {
    dateStyle: "long",
    timeZone: "UTC",
  });
}

/** Today by this phone's calendar, as YYYY-MM-DD. */
export function today(now = new Date()): string {
  const two = (value: number) => String(value).padStart(2, "0");
  return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
}

/** No capitals and no marks, as the server's search does it. */
export function fold(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replaceAll("ß", "ss")
    .replaceAll("ς", "σ")
    .replaceAll("æ", "ae")
    .replaceAll("ø", "o");
}

/** "58 % (7 of 12)", or a dash without a result. */
export function percent(rate: number | null, wins: number, counted: number): string {
  return rate === null ? "–" : `${Math.round(rate * 100)} % (${wins} of ${counted})`;
}

/** One decimal, or a dash. */
export function decimal(value: number | null): string {
  return value === null ? "–" : value.toFixed(1);
}

/** "1 play", "12 plays". */
export function count(number: number, one: string, many = `${one}s`): string {
  return `${number} ${number === 1 ? one : many}`;
}
