// Line icons on a 20-unit square, drawn in the text colour so a tone or a state colours them.
const paths = {
  plus: "M10 4v12M4 10h12",
  minus: "M4 10h12",
  "more-vertical": "M10 5.75a.75.75 0 1 1 0-1.5.75.75 0 0 1 0 1.5zM10 10.75a.75.75 0 1 1 0-1.5.75.75 0 0 1 0 1.5zM10 15.75a.75.75 0 1 1 0-1.5.75.75 0 0 1 0 1.5z",
  trash: "M4 6h12M8 6V4.5h4V6M5.75 6l.75 10h7l.75-10M8.5 9v4.5M11.5 9v4.5",
  close: "M5 5l10 10M15 5L5 15",
  check: "M4.5 10.5l3.5 3.5 7.5-8",
  "chevron-right": "M8 6l4 4-4 4",
  back: "M12 5l-5 5 5 5",
  more: "M5.75 10a.75.75 0 1 1-1.5 0 .75.75 0 0 1 1.5 0zM10.75 10a.75.75 0 1 1-1.5 0 .75.75 0 0 1 1.5 0zM15.75 10a.75.75 0 1 1-1.5 0 .75.75 0 0 1 1.5 0z",
  folder: "M3 5.5h5l1.5 2H17v8.5H3z",
  doc: "M6 3.5h5.5L15 7v9.5H6zM11.5 3.5V7H15",
  note: "M5 3.5h10v13H5zM7.5 7.5h5M7.5 10.5h5M7.5 13.5h3",
  mail: "M3 5h14v10H3zM3 5.5l7 5.5 7-5.5",
  sheet: "M3.5 4.5h13v11h-13zM3.5 8.5h13M3.5 12h13M8.5 4.5v11",
  table: "M3.5 4.5h13v11h-13zM3.5 8.5h13M8.5 8.5v7",
  upload: "M10 13.5V3.5M6 7.5l4-4 4 4M4 16.5h12",
  search: "M9 15a6 6 0 1 0 0-12 6 6 0 0 0 0 12zM13.5 13.5 17 17",
  chat: "M4 4.5h12v8.5H9l-3.5 3v-3H4z",
  logout: "M8 4H4.5v12H8M12 6.5 15.5 10 12 13.5M15.5 10H8",
  refresh: "M15.5 8A6 6 0 1 0 16 12M16 4v4h-4",
  pencil: "M12.5 4.5l3 3L7 16H4v-3l8.5-8.5z",
  "arrow-up": "M10 16V4M5 9l5-5 5 5",
  people: "M7.5 9.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zM2.5 16c.5-2.8 2.5-4.5 5-4.5s4.5 1.7 5 4.5M13 4.8a2.5 2.5 0 0 1 0 4.4M14.5 11.8c1.5.6 2.6 2 3 4.2",
  lock: "M5 9h10v7.5H5zM7 9V6.5a3 3 0 0 1 6 0V9",
  quote: "M5 8.5h3.5V12c0 1.5-1 2.5-2.5 3M11.5 8.5H15V12c0 1.5-1 2.5-2.5 3",
  clip: "M13.5 7l-5 5a1.5 1.5 0 0 0 2 2l5.5-5.5a3 3 0 0 0-4-4L6.5 10a4.5 4.5 0 0 0 6.5 6.5L16 13.5",
  compose: "M15 3.5l1.5 1.5-6.5 6.5H8.5V10zM10 4.5H4.5v11h11V10",
  download: "M10 3.5v10M6 9.5l4 4 4-4M4 16.5h12",
  book: "M3.5 4.5c2.2-.8 4.4-.6 6.5.8 2.1-1.4 4.3-1.6 6.5-.8v11c-2.2-.8-4.4-.6-6.5.8-2.1-1.4-4.3-1.6-6.5-.8zM10 5.3v11",
  alert: "M10 3.5l7 12.5H3zM10 8.5v3.5M10 14.3v.1",
  list: "M7.5 6H16M7.5 10H16M7.5 14H16M4 6h.01M4 10h.01M4 14h.01",
  archive: "M3.5 4.5h13v3h-13zM4.5 7.5v8h11v-8M8 10.5h4",
} as const;

export type IconName = keyof typeof paths;

/** A library item's icon: a folder, or its file's kind by extension. */
export function iconOf(node: { kind: "folder" | "document"; name: string }): IconName {
  if (node.kind === "folder") return "folder";
  const ext = node.name.slice(node.name.lastIndexOf(".") + 1).toLowerCase();
  if (ext === "md") return "note";
  if (ext === "eml") return "mail";
  if (ext === "xlsx" || ext === "xls" || ext === "csv") return "sheet";
  return "doc";
}

/** The same icon as markup, for HTML built outside React (rendered Markdown). */
export function iconHtml(name: IconName, size = 14): string {
  return `<svg class="icon" width="${size}" height="${size}" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${paths[name]}"/></svg>`;
}

export function Icon({ name, size = 18 }: { name: IconName; size?: number }) {
  return (
    <svg className="icon" width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={paths[name]} />
    </svg>
  );
}
