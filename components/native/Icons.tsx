import type { CSSProperties } from "react";

const paths = {
  upload: "M12 15V3m-5 5 5-5 5 5M4 14v4a3 3 0 0 0 3 3h10a3 3 0 0 0 3-3v-4",
  play: "M6 4.6a1.1 1.1 0 0 1 1.65-.96l12 7.4a1.1 1.1 0 0 1 0 1.92l-12 7.4A1.1 1.1 0 0 1 6 19.4Z",
  pause: "M6 4h4v16H6ZM14 4h4v16h-4Z",
  arrow: "M4 12h16m-7-7 7 7-7 7",
  diagonal: "M5 19 19 5M6 5h13v13",
  down: "m6 9 6 6 6-6",
  loop: "M4 11V9a4 4 0 0 1 4-4h12m-3-3 3 3-3 3m3 5v2a4 4 0 0 1-4 4H4m3 3-3-3 3-3",
  lock: "M7.5 10V7a4.5 4.5 0 0 1 9 0v3M6 10h12a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2ZM12 14v3",
  wave: "M2 10v4m4-8v12m4-15v18m4-14v10m4-12v14m4-9v4",
  music: "M9 18V6l12-3v12M9 9l12-3M9 18a3.5 2.8 0 1 1-7 0 3.5 2.8 0 1 1 7 0Zm12-3a3.5 2.8 0 1 1-7 0 3.5 2.8 0 1 1 7 0Z",
  mic: "M9 5a3 3 0 0 1 6 0v6a3 3 0 0 1-6 0ZM5 10v1a7 7 0 0 0 14 0v-1m-7 8v4m-4 0h8",
  x: "M6 6l12 12M6 18 18 6",
  check: "m4.5 12.5 5 5L20 6.5",
  plus: "M12 5v14M5 12h14",
  save: "M6 4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v17l-6-4-6 4Z",
  copy: "M9 9h12v12H9zM15 6V3H3v12h3",
  download: "M12 3v12m-5-5 5 5 5-5M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2",
  share: "M12 3v12m-5-7 5-5 5 5M7 11H4v10h16V11h-3",
  menu: "M3 7h18M3 16h18",
  restore: "M4 11a8 8 0 1 1 2 6M4 5v6h6",
  headphones: "M3 16v-4a9 9 0 1 1 18 0v4M3 14a2 2 0 0 1 2-2h2v8H5a2 2 0 0 1-2-2zm18 0a2 2 0 0 0-2-2h-2v8h2a2 2 0 0 0 2-2z",
  disk:"M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0ZM5.5 12a6.5 6.5 0 0 1 6.5-6.5M12 18.5a6.5 6.5 0 0 0 6.5-6.5",
  stop:"M5 5h14v14H5z",
  user:"M12 13a5 5 0 1 0 0-10 5 5 0 1 0 0 10Zm-9 8a9 9 0 0 1 18 0",
  back:"M20 12H4m7 7-7-7 7-7",
  tune:"M4 7h10m4 0h2M14 7a2 2 0 1 0 4 0 2 2 0 1 0-4 0ZM4 12h4m4 0h8M8 12a2 2 0 1 0 4 0 2 2 0 1 0-4 0ZM4 17h12m4 0h0M16 17a2 2 0 1 0 4 0 2 2 0 1 0-4 0Z",
  sparkles:"M12 3l1.7 4.7L18.5 9.5l-4.8 1.8L12 16l-1.7-4.7-4.8-1.8 4.8-1.8L12 3Zm6.5 11.5.9 2.3 2.3.9-2.3.9-.9 2.3-.9-2.3-2.3-.9 2.3-.9.9-2.3ZM5.5 15l.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7.7-1.8Z",
};
export type IconName = keyof typeof paths;
export function Icon({ name, size = 20, style }: { name: IconName; size?: number; style?: CSSProperties }) {
  const filled = ["play", "pause", "stop"].includes(name);
  return <svg className="tv-icon" width={size} height={size} viewBox="0 0 24 24" aria-hidden="true"
    style={style} fill={filled ? "currentColor" : "none"} stroke="currentColor" strokeWidth={filled ? 0 : 1.9}
    strokeLinecap="round" strokeLinejoin="round"><path d={paths[name]} /></svg>;
}
