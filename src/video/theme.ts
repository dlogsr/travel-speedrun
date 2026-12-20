import {loadFont as loadInter} from '@remotion/google-fonts/Inter';
import {loadFont as loadSerif} from '@remotion/google-fonts/InstrumentSerif';

const inter = loadInter('normal', {weights: ['500', '700', '900'], subsets: ['latin', 'latin-ext']});
const serif = loadSerif('italic', {weights: ['400'], subsets: ['latin', 'latin-ext']});

export const FONTS = {
  sans: inter.fontFamily,
  serif: serif.fontFamily,
};

export const COLORS = {
  bg: '#0b1020',
  ocean: '#0f1a33',
  oceanLight: '#1a2b52',
  land: '#2a3a5e',
  coast: '#3b4f7c',
  border: '#4a5f8f',
  graticule: 'rgba(255,255,255,0.05)',
  accent: '#ff7a45', // route + single-series bars
  ghost: '#ffb08f',
  text: '#f6f3ee',
  textMuted: '#b8bccb',
};

// Instagram Story UI covers roughly the top 250px and bottom 340px
export const SAFE = {top: 250, bottom: 1580};
