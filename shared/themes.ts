// Themes: one trait every card in a round has to share. They should cut across kinds of thing
// (a person, a character, an animal, an object, a food, a place can all fit), so knowing the theme
// only skips the first question or two instead of giving the answer away.
// A theme finishes the sentence "Every card this round…".

export const THEMES = [
  'is green',
  'is red',
  'is yellow',
  'is mostly black or white',
  'has two legs',
  'has no legs',
  'has a face',
  'has wings or flies',
  'is smaller than a shoe',
  'is bigger than a car',
  'fits in a backpack',
  'is found in a kitchen',
  'is found at the beach',
  'is older than 100 years',
  'is from the last 20 years',
  'makes a noise',
  'is famous for one thing',
  'is round',
  'is soft',
  'is dangerous',
  'is cute',
  'is from Asia',
  'starts with S',
  'starts with B',
  'has a hat',
  'lives or happens at night',
] as const;

export type Theme = (typeof THEMES)[number];

export const isTheme = (t: unknown): t is Theme => typeof t === 'string' && (THEMES as readonly string[]).includes(t);

export const randomTheme = (): Theme => THEMES[Math.floor(Math.random() * THEMES.length)];
