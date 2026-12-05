// Line icons on a 20-unit square, drawn in the text colour so a tone or a state colours them.
const paths = {
  plus: "M10 4v12M4 10h12",
  close: "M5 5l10 10M15 5L5 15",
  check: "M4.5 10.5l3.5 3.5 7.5-8",
  chevron: "M6 8l4 4 4-4",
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
  library: "M4 3.5v13M7.5 3.5v13M11 4.5l3.5 12M3 16.5h14",
  chat: "M4 4.5h12v8.5H9l-3.5 3v-3H4z",
  shield: "M10 3l6 2.5v4c0 3.5-2.5 6.2-6 7.5-3.5-1.3-6-4-6-7.5v-4z",
  logout: "M8 4H4.5v12H8M12 6.5 15.5 10 12 13.5M15.5 10H8",
  refresh: "M15.5 8A6 6 0 1 0 16 12M16 4v4h-4",
  pencil: "M12.5 4.5l3 3L7 16H4v-3l8.5-8.5z",
  "arrow-up": "M10 16V4M5 9l5-5 5 5",
  people: "M7.5 9.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zM2.5 16c.5-2.8 2.5-4.5 5-4.5s4.5 1.7 5 4.5M13 4.8a2.5 2.5 0 0 1 0 4.4M14.5 11.8c1.5.6 2.6 2 3 4.2",
  lock: "M5 9h10v7.5H5zM7 9V6.5a3 3 0 0 1 6 0V9",
  quote: "M5 8.5h3.5V12c0 1.5-1 2.5-2.5 3M11.5 8.5H15V12c0 1.5-1 2.5-2.5 3",
  code: "M7 6l-4 4 4 4M13 6l4 4-4 4",
  clip: "M13.5 7l-5 5a1.5 1.5 0 0 0 2 2l5.5-5.5a3 3 0 0 0-4-4L6.5 10a4.5 4.5 0 0 0 6.5 6.5L16 13.5",
  diff: "M4 6.5h6M7 3.5v6M10 14.5h6",
} as const;

export type IconName = keyof typeof paths;

export function Icon({ name, size = 18 }: { name: IconName; size?: number }) {
  return (
    <svg className="icon" width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={paths[name]} />
    </svg>
  );
}
