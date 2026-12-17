import fs from "node:fs";
import path from "node:path";

export const NEWSLETTER_URL = "https://read.arthrokinetix.com";

const SUBSPECIALTIES: Record<string, string> = {
  "shoulder-elbow": "Shoulder & elbow",
  "sports-medicine": "Sports medicine",
  "foot-ankle": "Foot & ankle",
  "hand-upper-extremity": "Hand & upper extremity",
  "joint-replacement": "Joint replacement",
  trauma: "Trauma",
  spine: "Spine",
};

export const subspecialtyName = (slug: string) => SUBSPECIALTIES[slug] ?? slug;

export const formatDate = (iso: string) =>
  new Date(`${iso.slice(0, 10)}T12:00:00Z`).toLocaleDateString("en-US", {
    year: "numeric",
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  });

const escapeAttr = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

// Read an SVG from public/ for inlining (the sync script has already checked
// it has no scripts, event handlers or external references). The XML
// declaration is dropped and the root gets an accessible label.
export function inlineSvg(publicPath: string, label: string) {
  const svg = fs
    .readFileSync(path.join(process.cwd(), "public", publicPath), "utf8")
    .replace(/<\?xml[^>]*\?>\s*/, "");
  return svg.replace(/<svg\b/, `<svg role="img" aria-label="${escapeAttr(label)}"`);
}
