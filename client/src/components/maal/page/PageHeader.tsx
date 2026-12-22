import "./page.css";

/** The page's heading for screen readers. The visible title sits above the floating header (app/PageTop.tsx). */
export function PageHeader({ title }: { title: string }) {
  return <h1 className="sr-only">{title}</h1>;
}
