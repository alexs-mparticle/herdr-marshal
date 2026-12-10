// The colours marshal draws with, taken from Herdr's built-in themes:
// https://github.com/herdrdev/herdr/blob/v0.9.5/src/app/state.rs#L77-L525
// `terminal` is missing because it uses the terminal's own ANSI colours, which a row's `fg` can't name.

export interface Colours {
  red: string;
  yellow: string;
  green: string;
  text: string;
  subtext0: string;
  overlay1: string;
  overlay0: string;
}
export const COLOUR_KEYS = ['red', 'yellow', 'green', 'text', 'subtext0', 'overlay1', 'overlay0'] as const;

export const THEMES: Record<string, Colours> = {
  catppuccin: { red: '#f38ba8', yellow: '#f9e2af', green: '#a6e3a1', text: '#cdd6f4', subtext0: '#a6adc8', overlay1: '#7f849c', overlay0: '#6c7086' },
  'catppuccin-latte': { red: '#d20f39', yellow: '#df8e1d', green: '#40a02b', text: '#4c4f69', subtext0: '#6c6f85', overlay1: '#8c8fa1', overlay0: '#9ca0b0' },
  'tokyo-night': { red: '#f7768e', yellow: '#e0af68', green: '#9ece6a', text: '#c0caf5', subtext0: '#a9b1d6', overlay1: '#697196', overlay0: '#565f89' },
  'tokyo-night-day': { red: '#f52a65', yellow: '#8c6c3e', green: '#587539', text: '#3760bf', subtext0: '#6172b0', overlay1: '#68709a', overlay0: '#8990b3' },
  dracula: { red: '#ff5555', yellow: '#f1fa8c', green: '#50fa7b', text: '#f8f8f2', subtext0: '#d2d2dc', overlay1: '#828cb4', overlay0: '#6272a4' },
  nord: { red: '#bf616a', yellow: '#ebcb8b', green: '#a3be8c', text: '#eceff4', subtext0: '#d8dee9', overlay1: '#646e82', overlay0: '#4c566a' },
  gruvbox: { red: '#fb4934', yellow: '#fabd2f', green: '#b8bb26', text: '#ebdbb2', subtext0: '#d5c4a1', overlay1: '#a89984', overlay0: '#928374' },
  'gruvbox-light': { red: '#9d0006', yellow: '#b57614', green: '#79740e', text: '#3c3836', subtext0: '#504945', overlay1: '#7c6f64', overlay0: '#928374' },
  'one-dark': { red: '#e06c75', yellow: '#e5c07b', green: '#98c379', text: '#abb2bf', subtext0: '#969ca8', overlay1: '#737a87', overlay0: '#5c6370' },
  'one-light': { red: '#e45649', yellow: '#c18401', green: '#50a14f', text: '#383a42', subtext0: '#686b77', overlay1: '#686b77', overlay0: '#a0a1a7' },
  solarized: { red: '#dc322f', yellow: '#b58900', green: '#859900', text: '#93a1a1', subtext0: '#839496', overlay1: '#657b83', overlay0: '#586e75' },
  'solarized-light': { red: '#dc322f', yellow: '#b58900', green: '#859900', text: '#657b83', subtext0: '#839496', overlay1: '#586e75', overlay0: '#93a1a1' },
  kanagawa: { red: '#c34043', yellow: '#c0a36e', green: '#76946a', text: '#dcd7ba', subtext0: '#c8c3aa', overlay1: '#87867d', overlay0: '#727169' },
  'kanagawa-lotus': { red: '#c84053', yellow: '#77713f', green: '#6f894e', text: '#545464', subtext0: '#43436c', overlay1: '#8a8980', overlay0: '#a09cac' },
  'rose-pine': { red: '#eb6f92', yellow: '#f6c177', green: '#31748f', text: '#e0def4', subtext0: '#c8c5dc', overlay1: '#908caa', overlay0: '#6e6a86' },
  'rose-pine-dawn': { red: '#b4637a', yellow: '#ea9d34', green: '#286983', text: '#464261', subtext0: '#797593', overlay1: '#797593', overlay0: '#9893a5' },
  vesper: { red: '#ff8080', yellow: '#ffc799', green: '#99ffe4', text: '#ffffff', subtext0: '#a0a0a0', overlay1: '#7e7e7e', overlay0: '#5c5c5c' },
};

// https://github.com/herdrdev/herdr/blob/v0.9.5/src/config/theme.rs#L25-L48
export const ALIASES: Record<string, string> = {
  'catppuccin-mocha': 'catppuccin',
  latte: 'catppuccin-latte',
  light: 'catppuccin-latte',
  tokyonight: 'tokyo-night',
  'tokyo-day': 'tokyo-night-day',
  'tokyonight-day': 'tokyo-night-day',
  'gruvbox-dark': 'gruvbox',
  onedark: 'one-dark',
  onelight: 'one-light',
  'solarized-dark': 'solarized',
  lotus: 'kanagawa-lotus',
  rosepine: 'rose-pine',
  'rosepine-dawn': 'rose-pine-dawn',
  dawn: 'rose-pine-dawn',
};
