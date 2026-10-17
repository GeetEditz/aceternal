/** Light loading state while a lazy route (3D office, run views) downloads. */
export function RouteLoading() {
  return (
    <div className="flex h-dvh items-center justify-center text-sm text-muted-foreground">
      <span className="animate-pulse">Loading…</span>
    </div>
  );
}
