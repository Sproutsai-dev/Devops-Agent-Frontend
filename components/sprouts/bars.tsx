export function SproutsBars({ className = "" }: { className?: string }) {
  return (
    <span className={`sprouts-bars ${className}`} aria-label="Loading">
      <span />
      <span />
      <span />
      <span />
    </span>
  );
}
