import '@/dashboard/usageEmpty.css';

/** A period with nothing to show: one card saying so, in place of the view's content. */
export function UsageEmpty() {
  return (
    <section className="card usage-empty">
      <p className="empty">No usage in this period.</p>
    </section>
  );
}
