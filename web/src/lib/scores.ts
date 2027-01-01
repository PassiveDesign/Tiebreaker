// The server's score parser (scores.py), for totals while typing. The server's result is the
// one stored. Both are held to web/tests/cases/scores.json.

export interface Score {
  text: string | null;
  total: number | null;
  terms: number;
  openEnded: boolean;
}

export const MAX_LENGTH = 500;

const NUMBER = String.raw`[0-9]{1,9}(?:\.[0-9]{1,3})?`;
// [sign] number { (+|-) [-] number } [+], with spaces allowed between the parts.
const SUM = new RegExp(`^ *(?:[+-] *)?${NUMBER}(?: *[+-] *(?:- *)?${NUMBER})*(?: *\\+)? *$`);
const PART = new RegExp(`${NUMBER}|[+-]`, "g");

export function parse(text: string | null): Score {
  if (text === null || !text.trim()) return { text: null, total: null, terms: 0, openEnded: false };
  if (text.length > MAX_LENGTH || !SUM.test(text)) {
    return { text, total: null, terms: 0, openEnded: false };
  }
  // Added up in whole thousandths, so that 1.1 and 2.2 make 3.3.
  let total = 0;
  let sign = 1;
  let terms = 0;
  let waiting = false;
  for (const part of text.match(PART) ?? []) {
    if (part === "+" || part === "-") {
      if (part === "-") sign = -sign;
      waiting = true;
    } else {
      total += sign * Math.round(Number(part) * 1000);
      sign = 1;
      terms += 1;
      waiting = false;
    }
  }
  return { text, total: total / 1000, terms, openEnded: waiting };
}
