/** A tooltip's readout: what is pointed at in bold, then the figure the mark does not show. */
export function Readout({ title, value }: { title: string; value: string }) {
  return (
    <>
      <strong>{title}</strong>
      {`\n${value}`}
    </>
  );
}
