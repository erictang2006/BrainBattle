// Small, project-authored lexicon. Keep entries whole or use explicit phrases.
// Only the matching key folds accents and common substitutions; the display keeps its script.
const prohibited = new Set([
  'fuck',
  'fucker',
  'fucking',
  'motherfucker',
  'shit',
  'bullshit',
  'bitch',
  'asshole',
  'bastard',
  'cunt',
  'dickhead',
  'porn',
  'pornhub',
  'hentai',
  'xxx',
  'blowjob',
  'rape',
  'rapist',
  'nigger',
  'nigga',
  'faggot',
  'kike',
  'chink',
  'spic',
  'retard',
  'whore',
  'slut',
  'puta',
  'puto',
  'putain',
  'merde',
  'pendejo',
  'mierda',
  'verga',
  'scheisse',
  'wichser',
  'kill yourself',
  'kill you',
  'i will kill you',
  'i will rape you',
  'white power',
  'heil hitler',
]);
const substitutions: Record<string, string> = {
  '0': 'o',
  '1': 'i',
  '3': 'e',
  '4': 'a',
  '5': 's',
  '7': 't',
  '8': 'b',
  '9': 'g',
  а: 'a',
  е: 'e',
  і: 'i',
  о: 'o',
  р: 'p',
  с: 'c',
  х: 'x',
  у: 'y',
  к: 'k',
  α: 'a',
  ο: 'o',
  ι: 'i',
  κ: 'k',
  ε: 'e',
  χ: 'x',
};
const allowed = /^[\p{L}\p{N}\p{M} _-]+$/u;
const prohibitedCharacters = /[\p{Default_Ignorable_Code_Point}\p{Cc}\p{Cf}]/u;
function fold(word: string) {
  const letters = word.normalize('NFKD').toLowerCase().replace(/\p{M}/gu, '');
  return [...letters].map((letter) => substitutions[letter] ?? letter).join('');
}

export function acceptedDisplayName(input: string) {
  if (prohibitedCharacters.test(input) || input.length > 96) return;
  const value = input.normalize('NFKC').trim();
  const count = [...new Intl.Segmenter().segment(value)].length;
  if (count < 2 || count > 24 || !allowed.test(value) || !/[\p{L}\p{N}]/u.test(value)) return;
  const words = value.split(/[ _-]+/).filter(Boolean);
  const folded = words.map(fold);
  const lookups = [
    words.map((word) => word.toLowerCase()).join(' '),
    folded.join(' '),
    ...folded,
    ...words.map((word) => fold(word.replace(/[0-9]+$/, ''))),
  ];
  // Detect spaced-out words without rejecting innocent names containing a short substring.
  if (folded.length > 1) lookups.push(folded.join(''));
  for (let start = 0; start < folded.length; start++) {
    for (let end = start + 2; end <= Math.min(folded.length, start + 5); end++)
      lookups.push(folded.slice(start, end).join(' '));
  }
  if (
    lookups.some((word) => prohibited.has(word) || prohibited.has(word.replace(/(.)\1{2,}/g, '$1')))
  )
    return;
  return value;
}

export function visibleDisplayName(input: string) {
  return acceptedDisplayName(input) ?? 'Player';
}
