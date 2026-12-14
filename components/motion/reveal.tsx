/**
 * Layout wrapper only. Earlier versions animated opacity from 0, which left
 * below-fold sections blank in server HTML on slow phones (and in screenshots).
 * Motion is reserved for micro-interactions that never hide content.
 */
export function Reveal({
  children,
  className,
}: {
  children: React.ReactNode;
  delay?: number;
  className?: string;
}) {
  return <div className={className}>{children}</div>;
}
