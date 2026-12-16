/** Shown while Claude is still writing the plan. The plan replaces this once it arrives. */
export function ProcessingCard() {
  return (
    <div className="ops-processing" role="status" aria-live="polite">
      <div className="ops-processing-orb" aria-hidden="true">
        <span />
        <span />
      </div>
      <div>
        <strong>Processing</strong>
        <div className="ops-processing-dots" aria-hidden="true">
          <i />
          <i />
          <i />
        </div>
      </div>
    </div>
  );
}
