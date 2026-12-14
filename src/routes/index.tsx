import { createFileRoute } from "@tanstack/react-router";
import App from "../App";

const portalMeta = [
  { title: "Success Allies — Group Management Portal" },
  {
    name: "description",
    content:
      "Cooperative savings, meeting governance, digital receipts, and ledger accounting for Success Allies.",
  },
  { property: "og:title", content: "Success Allies — Group Management Portal" },
  {
    property: "og:description",
    content:
      "Cooperative savings, meeting governance, digital receipts, and ledger accounting for Success Allies.",
  },
  { property: "og:type", content: "website" },
  { name: "twitter:card", content: "summary_large_image" },
];

export const Route = createFileRoute("/")({
  ssr: false,
  head: () => ({ meta: portalMeta }),
  component: PortalRoute,
});

function PortalRoute() {
  return <App />;
}
