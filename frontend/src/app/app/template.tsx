// Re-mounts on every route change -> subtle 240ms page transition (disabled under reduced motion).
export default function Template({ children }: { children: React.ReactNode }) {
  return <div className="page-enter">{children}</div>;
}
