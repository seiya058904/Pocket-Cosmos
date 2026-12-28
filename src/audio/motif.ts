import { hashString, mixSeed, Rng } from '../core/rng';
import type { ArchetypeId, BodySpec } from '../cosmos/spec';

export type Subject = Pick<BodySpec, 'archetype' | 'seed'>;

// [onset in beats, relative index in the sounding chord, accent].
// Keep a rest inside every phrase, so the tail of the previous gesture can answer it.
const phrases = {
  reed:    [[0, 0, 1], [1, 2, .74], [1.5, 1, .61], [3.5, 3, .86], [5, 2, .56]],
  tide:    [[0, 1, .88], [1.5, 0, .63], [3, 2, 1], [4, 3, .66], [4.75, 1, .5]],
  frost:   [[0, 3, .72], [.5, 1, .66], [2.5, 2, 1], [4, 0, .57]],
  ember:   [[0, 0, 1], [.75, 0, .43], [2.5, 3, .79], [4, 2, .54]],
  solar:   [[0, 0, 1], [1, 1, .68], [3, 3, .86], [4.5, 2, .55]],
  pulse:   [[0, 0, 1], [.5, 2, .66], [2, 0, .72], [2.5, 2, .5], [4, 3, .88], [5, 1, .52]],
  clock:   [[0, 2, 1], [1, 0, .74], [2, 3, .95], [3, 1, .64], [5, 2, .63]],
  bow:     [[0, 0, .83], [2, 3, 1], [3.5, 2, .68], [6, 1, .54]],
} as const;

export type Instrument = keyof typeof phrases;
const voices: Record<ArchetypeId, Instrument> = {
  verdant: 'reed', xeno: 'reed', skyisles: 'reed', desert: 'ember', barren: 'ember', lava: 'ember',
  ocean: 'tide', glacier: 'frost', crystal: 'frost', eyeball: 'tide', ecumenopolis: 'clock',
  jovian: 'tide', icegiant: 'frost', hotjupiter: 'solar', roguegiant: 'bow', exoticgiant: 'bow', tempest: 'pulse',
  yellowdwarf: 'solar', bluegiant: 'solar', reddwarf: 'ember', whitedwarf: 'frost', pulsar: 'pulse', binary: 'solar', magnetar: 'pulse',
  dyson: 'clock', ringworld: 'clock', alderson: 'clock', cylinder: 'clock',
  blackhole: 'bow', shattered: 'ember', protodisc: 'tide', comet: 'frost', nebula: 'bow', galaxy: 'bow',
};

const register = { reed: 67, tide: 64, frost: 76, ember: 52, solar: 62, pulse: 65, clock: 65, bow: 59 };
const beat = { reed: .55, tide: .68, frost: .65, ember: .71, solar: .63, pulse: .44, clock: .45, bow: .76 };

/** A specimen's tune uses its own random stream. Only the harmony moves between visits. */
export function compose(subject: Subject) {
  const voice = voices[subject.archetype];
  const r = new Rng(mixSeed(subject.seed, hashString(subject.archetype)));
  const lo = register[voice] + r.int(-2, 3);
  const period = beat[voice] * r.range(.91, 1.12);
  const reflection = r.chance(.34);
  const side = r.chance(.5) ? 1 : -1;
  const shift = r.int(0, 1);
  const notes = phrases[voice].map(([onset, rank, accent], i) => {
    const time = onset * period;
    const degree = shift + (reflection ? 3 - rank : rank) + (i >= 2 && accent < .7 ? r.int(0, 1) : 0);
    const pan = side * (voice === 'clock' || voice === 'pulse' ? (i % 2 ? .46 : -.46) : (onset - 2.5) * .14);
    return { time, degree, accent, pan };
  });
  return { voice, lo, notes };
}

export type Motif = ReturnType<typeof compose>;
