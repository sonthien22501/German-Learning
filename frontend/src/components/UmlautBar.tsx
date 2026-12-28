const UMLAUT_CHARS = ["ä", "ö", "ü", "Ä", "Ö", "Ü", "ß"] as const;

interface UmlautBarProps {
  onInsert: (char: string) => void;
  disabled?: boolean;
}

export function UmlautBar({ onInsert, disabled = false }: UmlautBarProps) {
  return (
    <div
      className="flex flex-wrap items-center gap-2"
      role="group"
      aria-label="German special characters"
    >
      {UMLAUT_CHARS.map((char) => (
        <button
          key={char}
          className="bauhaus-btn-secondary ui-transition inline-flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center whitespace-nowrap rounded-md text-type-body font-medium disabled:cursor-not-allowed disabled:opacity-50"
          type="button"
          disabled={disabled}
          onMouseDown={(event) => {
            event.preventDefault();
          }}
          onClick={() => onInsert(char)}
          aria-label={char}
        >
          {char}
        </button>
      ))}
    </div>
  );
}
