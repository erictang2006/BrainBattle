/** Synthetic scenarios, not human playtest data. */
import { quickMathV1 } from '@brain/games';

const trials = 20_000;
const profiles = [
  { label: 'Slow accurate', think: [1600, 2600], accuracy: 0.985, progresses: true },
  { label: 'Casual', think: [950, 1700], accuracy: 0.91, progresses: true },
  { label: 'Fast accurate', think: [400, 780], accuracy: 0.977, progresses: true },
  { label: 'Fast error-prone', think: [350, 720], accuracy: 0.58, progresses: true },
  { label: 'Random guess', think: [620, 1100], accuracy: 0.25, progresses: false },
  { label: 'Rapid random tapping', think: [60, 150], accuracy: 0.25, progresses: false },
];
const bandFactors = [1, 1.15, 1.28, 1.42, 1.62];
const transition = 90;

function simulate(profile: typeof profiles[number], cooldown: number, rtt: number) {
  let rng = 483_579;
  const random = () => {
    rng = (Math.imul(rng, 1664525) + 1013904223) >>> 0;
    return rng / 2 ** 32;
  };
  let correct = 0, wrong = 0, penalty = 0;
  for (let trial = 0; trial < trials; trial++) {
    let time = 0;
    for (let index = 0; ; index++) {
      const band = Math.min(4, Math.floor(index / 5));
      const think = profile.think[0] + random() * (profile.think[1] - profile.think[0]);
      time += think * (profile.progresses ? bandFactors[band] : 1) + rtt / 2;
      if (time >= quickMathV1.durationMs) break;
      if (random() < profile.accuracy) {
        correct++;
        time += rtt / 2 + transition;
      } else {
        wrong++;
        penalty += Math.min(cooldown, quickMathV1.durationMs - time);
        time += cooldown + rtt / 2;
      }
    }
  }
  return { profile: profile.label, correct: +(correct / trials).toFixed(2), wrong: +(wrong / trials).toFixed(2),
    accuracyPct: +(100 * correct / (correct + wrong)).toFixed(1), penaltySeconds: +(penalty / (trials * 1000)).toFixed(2) };
}

for (const cooldown of [500, 1000, 1500, 2000]) {
  console.log(JSON.stringify({ cooldown, rtt: 90, results: profiles.map(p => simulate(p, cooldown, 90)) }));
}
for (const rtt of [15, 220]) {
  console.log(JSON.stringify({ cooldown: quickMathV1.wrongCooldownMs, rtt,
    results: profiles.map(p => simulate(p, quickMathV1.wrongCooldownMs, rtt)) }));
}
