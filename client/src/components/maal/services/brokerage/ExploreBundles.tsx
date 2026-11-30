import type { ReactNode } from "react";
import { BUNDLE_THEMES } from "./bundle-themes";

export function ExploreBundles({ renderNotify }: { renderNotify: (themeName: string) => ReactNode }) {
  // HEL-158: replace with the Figma design once the file has frames.
  return (
    <section className="services-bundles" aria-labelledby="brokerage-bundle-themes">
      <h2 id="brokerage-bundle-themes" className="sr-only">Bundle themes</h2>
      <ul className="services-bundle-grid" role="list">
        {BUNDLE_THEMES.map(({ name, description, icon: Icon }) => (
          <li key={name} className="services-bundle-card">
            <span className="services-bundle-icon"><Icon aria-hidden="true" strokeWidth={1.6} /></span>
            <h3>{name}</h3>
            <p>{description}</p>
            {renderNotify(name)}
          </li>
        ))}
      </ul>
    </section>
  );
}
