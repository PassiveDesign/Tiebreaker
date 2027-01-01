// The number keys of both kinds of scoring.

const KEYS = ["7", "8", "9", "+", "4", "5", "6", "−", "1", "2", "3", ".", "0"];

export function Pad({
  name,
  value,
  onChange,
  next,
  onNext,
}: {
  /** Whose number it is, for those who cannot see which field is open. */
  name: string;
  value: string;
  onChange: (value: string) => void;
  next: string;
  onNext: () => void;
}) {
  return (
    <div className="pad" role="group" aria-label={`Keys for ${name}`}>
      {KEYS.map((key) => (
        <button key={key} type="button" onClick={() => onChange(value + (key === "−" ? "-" : key))}>
          {key}
        </button>
      ))}
      <button
        type="button"
        aria-label="Delete the last character"
        onClick={() => onChange(value.slice(0, -1))}
      >
        ⌫
      </button>
      <button type="button" onClick={() => onChange("")}>
        C
      </button>
      <button type="button" className="wide" onClick={onNext}>
        {next}
      </button>
    </div>
  );
}
