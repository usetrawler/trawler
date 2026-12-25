export interface PersonTone {
  bar: string;
  tint: string;
  text: string;
  onBar: string;
  outlined: boolean;
}

const COLOURS = 6;

const tone = (color: string, onBar: string, outlined = false): PersonTone => ({ bar: color, tint: `color-mix(in srgb, ${color} 17%, var(--panel))`, text: color, onBar, outlined });

export const toneOf = (index: number): PersonTone => tone(`var(--p${(((index % COLOURS) + COLOURS) % COLOURS) + 1})`, "var(--on-p)", index >= COLOURS);

export const SECOND_TRY: PersonTone = tone("var(--second)", "var(--on-p)");
