/** Seeded synthetic recognition assumptions. This is not human playtest data. */
import { objectMemoryRules, objectMemoryTimings as timing } from '@brain/games';

const samples = 12_000;
const profiles = [
  { name: 'High accuracy', seen: 0.96, no: [0.99, 0.97, 0.93, 0.89], think: [320, 800] },
  { name: 'Casual', seen: 0.86, no: [0.97, 0.85, 0.77, 0.68], think: [400, 1400] },
  { name: 'Low memory accuracy', seen: 0.68, no: [0.91, 0.72, 0.62, 0.56], think: [550, 2200] },
  { name: 'Random Yes/No', seen: 0.5, no: [0.5, 0.5, 0.5, 0.5], think: [160, 520] },
];
const scenarios = [
  { name: 'v1 default', lives: 3, studyDelta: 0, questionDelta: 0, easy: false },
  { name: 'Two lives', lives: 2, studyDelta: 0, questionDelta: 0, easy: false },
  { name: 'One second less study', lives: 3, studyDelta: -1000, questionDelta: 0, easy: false },
  { name: 'Two seconds more study', lives: 3, studyDelta: 2000, questionDelta: 0, easy: false },
  { name: 'Two fewer questions', lives: 3, studyDelta: 0, questionDelta: -2, easy: false },
  { name: 'Two more questions', lives: 3, studyDelta: 0, questionDelta: 2, easy: false },
  { name: 'Easy distractors only', lives: 3, studyDelta: 0, questionDelta: 0, easy: true },
] as const;

function run(config: typeof scenarios[number]) {
  let seed = 194_707;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
  function levelRun(profile: typeof profiles[number], lives: number, level: number) {
    const rules = objectMemoryRules(level);
    const count = Math.max(2, rules.questions + config.questionDelta);
    let spent = 0;
    for (let turn = 0; turn < count && lives > 0; turn++) {
      const seen = random() < 0.5;
      let draw = random() * 100;
      const kind = config.easy ? 0 : rules.weights.findIndex(value => (draw -= value) < 0);
      const interference = Math.log2(rules.objects / 3) * 0.035;
      const studyImpact = config.studyDelta / 1000 * 0.027;
      const raw = seen ? profile.seen : profile.no[kind];
      const accuracy = profile.seen === 0.5 ? 0.5
        : Math.max(0.5, Math.min(0.995, raw - interference + studyImpact));
      const correct = random() < accuracy;
      if (!correct) lives--;
      const think = profile.think[0] + random() * (profile.think[1] - profile.think[0]);
      spent += think + 90 + (correct ? timing.correctMs : timing.wrongMs);
    }
    return { lives, spent };
  }
  const solo = profiles.map(profile => {
    let levels = 0, seconds = 0, eliminatedByTwo = 0;
    for (let trial = 0; trial < samples; trial++) {
      let lives: number = config.lives, time = 0, level = 0;
      while (lives > 0 && level < 100) {
        level++;
        time += timing.countdownMs + objectMemoryRules(level).memorizeMs + config.studyDelta;
        const result = levelRun(profile, lives, level);
        time += result.spent;
        lives = result.lives;
      }
      levels += level;
      seconds += time / 1000;
      if (level <= 2 && lives === 0) eliminatedByTwo++;
    }
    return { profile: profile.name, meanLevel: +(levels / samples).toFixed(2),
      durationSeconds: +(seconds / samples).toFixed(1), eliminatedByLevelTwoPct: +(100 * eliminatedByTwo / samples).toFixed(1) };
  });
  let waits = 0, exposures = 0, durations = 0;
  for (let trial = 0; trial < samples; trial++) {
    let players = profiles.flatMap(profile => [profile, profile]).map(profile => ({ profile, lives: Number(config.lives) }));
    let elapsed = 0;
    for (let level = 1; players.length > 1 && level <= 100; level++) {
      const turns = players.map(player => ({ profile: player.profile, ...levelRun(player.profile, player.lives, level) }));
      const latest = Math.max(...turns.map(turn => turn.spent));
      elapsed += timing.countdownMs + objectMemoryRules(level).memorizeMs + config.studyDelta + latest;
      for (const turn of turns) if (turn.lives > 0) {
        waits += latest - turn.spent;
        exposures++;
      }
      players = turns.filter(turn => turn.lives > 0);
    }
    durations += elapsed;
  }
  return { case: config.name, solo, eightPlayerDurationSec: +(durations / samples / 1000).toFixed(1),
    survivingPlayerMeanBarrierWaitSec: +(waits / Math.max(1, exposures) / 1000).toFixed(2) };
}
for (const config of scenarios) console.log(JSON.stringify(run(config)));
