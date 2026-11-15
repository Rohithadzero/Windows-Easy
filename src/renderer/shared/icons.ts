// 24×24 stroke icons as SVG path data, drawn with Path2D into the label atlas
// and as inline SVG in the main window. Generic glyphs (no brand logos).

export const ICONS: Record<string, string> = {
  image: 'M4 5h16v14H4z M4 16l5-5 4 4 3-3 4 4 M15.5 9.2a1.4 1.4 0 1 0 0-.01',
  video: 'M3 6h13v12H3z M16 10l5-3v10l-5-3',
  audio: 'M9 18V5l11-2v13 M9 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0z M20 16a3 3 0 1 1-6 0 3 3 0 0 1 6 0z',
  pdf: 'M6 2h9l5 5v15H6z M15 2v5h5 M8.5 17v-4h1.6a1.2 1.2 0 0 1 0 2.4H8.5 M13 13v4h1a2 2 0 0 0 0-4z M17.5 17v-4h2 M17.5 15h1.6',
  text: 'M5 6h14 M5 10h14 M5 14h10 M5 18h7',
  doc: 'M6 2h9l5 5v15H6z M15 2v5h5 M9 12h8 M9 15h8 M9 18h5',
  web: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z M3 12h18 M12 3c2.6 2.8 3.8 5.8 3.8 9s-1.2 6.2-3.8 9c-2.6-2.8-3.8-5.8-3.8-9S9.4 5.8 12 3z',
  code: 'M8 7l-5 5 5 5 M16 7l5 5-5 5 M14 4l-4 16',
  table: 'M3 5h18v14H3z M3 10h18 M3 15h18 M9 5v14 M15 5v14',
  slides: 'M3 4h18v12H3z M12 16v4 M8 20h8 M7 12l3-3 2 2 4-4',
  zip: 'M5 3h14v18H5z M12 3v2 M11 5h2 M12 7v2 M11 9h2 M12 11v2 M10 13h4v4h-4z',
  unzip: 'M4 8h16v12H4z M2 4h20v4H2z M12 11v6 M9 14l3 3 3-3',
  icon: 'M5 5h14v14H5z M12 8l1.2 2.6 2.8.3-2.1 1.9.6 2.8L12 14.2 9.5 15.6l.6-2.8L8 10.9l2.8-.3z',
  share: 'M12 3v12 M7 8l5-5 5 5 M5 12v8h14v-8',
  phone: 'M7 2h10v20H7z M11 18h2 M14 6h4v4 M14 6l4 4',
  whatsapp: 'M12 3a9 9 0 0 0-7.8 13.5L3 21l4.6-1.2A9 9 0 1 0 12 3z M9 8.5c0 3.5 3 6.5 6.5 6.5l1-1.6-2-1-1 .9a5 5 0 0 1-2.8-2.8l.9-1-1-2z',
  telegram: 'M21 4L3 11l6 2 2 6 3-4 5 4z M9 13l8-6',
  discord: 'M7 6c3-1 7-1 10 0l2 4c1 3 1 6 0 8l-3 1-1-2c-2 .6-4 .6-6 0l-1 2-3-1c-1-2-1-5 0-8z M9.5 13.5a1 1 0 1 0 0-.01 M14.5 13.5a1 1 0 1 0 0-.01',
  mail: 'M3 5h18v14H3z M3 6l9 7 9-7',
  bluetooth: 'M7 7l10 10-5 4V3l5 4L7 17',
  cloud: 'M7 18a4.5 4.5 0 0 1-.5-9A6 6 0 0 1 18 8a4.5 4.5 0 0 1 0 10z',
  copy: 'M8 8h12v12H8z M16 8V4H4v12h4',
  link: 'M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1 M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1',
  folder: 'M3 6h6l2 2h10v11H3z',
  file: 'M6 2h9l5 5v15H6z M15 2v5h5',
  convert: 'M4 9h13l-4-4 M20 15H7l4 4',
  history: 'M3 12a9 9 0 1 0 3-6.7L3 8 M3 3v5h5 M12 7v5l3 2',
  settings: 'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z M19.4 13a7.5 7.5 0 0 0 0-2l2-1.6-2-3.4-2.4 1a7.5 7.5 0 0 0-1.7-1L15 3.5h-4L10.6 6a7.5 7.5 0 0 0-1.7 1l-2.4-1-2 3.4 2 1.6a7.5 7.5 0 0 0 0 2l-2 1.6 2 3.4 2.4-1a7.5 7.5 0 0 0 1.7 1l.4 2.5h4l.4-2.5a7.5 7.5 0 0 0 1.7-1l2.4 1 2-3.4z',
  home: 'M3 11l9-8 9 8 M5 9.5V21h14V9.5',
  check: 'M5 12l5 5 9-10',
  x: 'M6 6l12 12 M18 6L6 18',
  drop: 'M12 3s-6 6.8-6 11a6 6 0 0 0 12 0c0-4.2-6-11-6-11z',
  info: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z M12 11v6 M12 7.5v.01',
  tools: 'M14.5 6.5a4 4 0 0 0-5.3 5L4 16.7 7.3 20l5.2-5.2a4 4 0 0 0 5-5.3l-2.4 2.4-2.6-.5-.5-2.6z',
  open: 'M14 4h6v6 M20 4l-9 9 M18 14v6H4V6h6',
  rotate: 'M20 12a8 8 0 1 1-2.3-5.7 M20 4v5h-5',
  'rotate-left': 'M4 12a8 8 0 1 0 2.3-5.7 M4 4v5h5',
  mirror: 'M12 3v18 M8 7L3 17h5z M16 7l5 10h-5z',
  resize: 'M4 14v6h6 M4 20l7-7 M20 10V4h-6 M20 4l-7 7',
  crop: 'M6 2v16h16 M2 6h16v16',
  contrast: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z M12 3v18',
  shield: 'M12 3l8 3v6c0 4.5-3.4 8.2-8 9-4.6-.8-8-4.5-8-9V6z M9 12l2 2 4-4',
  mute: 'M4 9h4l5-4v14l-5-4H4z M17 9l5 6 M22 9l-5 6',
  speed: 'M4 6l8 6-8 6z M12 6l8 6-8 6z',
  volume: 'M4 9h4l5-4v14l-5-4H4z M16.5 8.5a5 5 0 0 1 0 7 M19 6a8.5 8.5 0 0 1 0 12',
  trim: 'M6 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6z M6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6z M8.1 7.9L20 20 M8.1 16.1L20 4',
  split: 'M4 4h7v16H4z M13 4h7v16h-7z',
  reverse: 'M7 4v16 M3 16l4 4 4-4 M17 20V4 M13 8l4-4 4 4',
  flat: 'M3 6h18 M3 12h18 M3 18h18',
  desktop: 'M3 4h18v12H3z M8 20h8 M12 16v4',
  download: 'M12 3v12 M7 10l5 5 5-5 M4 20h16',
  calendar: 'M4 5h16v16H4z M4 10h16 M8 3v4 M16 3v4',
  hash: 'M5 9h15 M4 15h15 M10 3L8 21 M16 3l-2 18',
  terminal: 'M3 4h18v16H3z M7 9l3 3-3 3 M13 15h4',
  print: 'M6 9V3h12v6 M6 18H4v-7h16v7h-2 M6 14h12v7H6z'
}

const cache = new Map<string, Path2D>()
export function iconPath(name: string): Path2D {
  let p = cache.get(name)
  if (!p) {
    p = new Path2D(ICONS[name] ?? ICONS.file)
    cache.set(name, p)
  }
  return p
}
