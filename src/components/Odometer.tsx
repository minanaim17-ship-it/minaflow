"use client";

type OdometerProps = {
  value: number;
  className?: string;
};

const DIGITS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];

export default function Odometer({ value, className = "" }: OdometerProps) {
  const safe = Number.isFinite(value) ? Math.trunc(value) : 0;
  const negative = safe < 0;
  const digits = String(Math.abs(safe)).split("");

  return (
    <span
      className={`mf-odometer inline-flex items-center tabular-nums ${className}`}
      aria-label={String(safe)}
      title={String(safe)}
    >
      {negative && (
        <span className="mf-odo-sep" aria-hidden="true">
          -
        </span>
      )}
      <span className="inline-flex items-center" aria-hidden="true">
        {digits.map((digit, index) => {
          const columnKey = digits.length - index;
          return (
            <span key={columnKey} className="mf-odo-digit">
              <span
                className="mf-odo-strip"
                style={{ transform: `translateY(-${Number(digit) * 10}%)` }}
              >
                {DIGITS.map((n) => (
                  <span key={n} className="mf-odo-cell">
                    {n}
                  </span>
                ))}
              </span>
            </span>
          );
        })}
      </span>
    </span>
  );
}
