/** One label rolls up into another when its `group` parent is hovered or focused. CSS only. */
export function SwapLabel({ from, to }: { from: string; to: string }) {
  return (
    <span className="swap">
      <span>{from}</span>
      {/* Hidden from screen readers, so the link keeps one name. */}
      <span aria-hidden>{to}</span>
    </span>
  );
}
