// A whole page that has nothing to show: it still has its one heading and names the tab.
import type { ReactNode } from "react";

import { Heading } from "./Heading";

export function EmptyPage({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="page">
      <Heading>{title}</Heading>
      {children}
    </div>
  );
}
