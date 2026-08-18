/** HARD RULE: aesthetics and forms only. Named characters, franchises and trademarks
 *  never make it out of stage 1. Everything stripped is logged for the demo. */
const FRANCHISE_TERMS = [
  "pokemon","pikachu","charizard","eevee","mario","luigi","zelda","link","kirby","sonic",
  "star wars","baby yoda","grogu","mandalorian","darth","jedi","sith","yoda","stormtrooper",
  "marvel","spiderman","spider-man","iron man","batman","superman","wonder woman","deadpool",
  "hulk","thor","loki","dc comics","harry potter","hogwarts","voldemort","lord of the rings",
  "gandalf","hobbit","warhammer","space marine","disney","mickey","minnie","pixar","stitch",
  "elsa","frozen","studio ghibli","ghibli","totoro","no-face","naruto","goku","dragon ball",
  "one piece","luffy","demon slayer","attack on titan","evangelion","gundam","sailor moon",
  "hello kitty","sanrio","kuromi","cinnamoroll","funko","funko pop","bearbrick","labubu",
  "pop mart","popmart","smiski","sonny angel","minecraft","creeper","fortnite","among us",
  "overwatch","league of legends","genshin","zelda","animal crossing","isabelle","stardew",
  "bluey","paw patrol","peppa pig","transformers","optimus prime","godzilla","gojira",
  "king kong","jurassic park","alien xenomorph","xenomorph","predator","halo","master chief",
  "doctor who","tardis","rick and morty","simpsons","spongebob","adventure time","gravity falls",
  "hatsune miku","vocaloid","jujutsu kaisen","chainsaw man","my hero academia","bocchi",
  "cthulhu mythos","dungeons and dragons","d&d","magic the gathering","yugioh","yu-gi-oh",
  "digimon","kaiju eva","sanrio","tamagotchi","sylvanian","calico critters","lego","duplo",
];

const TRADEMARK_HINT = /\b(?:tm|™|®|©)\b|\bcopyright\b|\bofficial(?:ly)? licensed\b/i;

export function containsIp(text: string): string[] {
  const lower = text.toLowerCase();
  const hits = FRANCHISE_TERMS.filter((t) => lower.includes(t));
  if (TRADEMARK_HINT.test(text)) hits.push("trademark-marker");
  return Array.from(new Set(hits));
}

/** true if this candidate style phrase is clean enough to propagate downstream */
export function isCleanStyle(phrase: string): boolean {
  if (containsIp(phrase).length > 0) return false;
  // reject anything that reads like a proper noun (a character/brand name)
  const words = phrase.trim().split(/\s+/);
  if (words.some((w) => /^[A-Z][a-z]{2,}$/.test(w) && !ALLOWED_CAPS.has(w.toLowerCase()))) return false;
  return true;
}

const ALLOWED_CAPS = new Set(["nordic", "japanese", "gothic", "victorian", "art", "deco", "nouveau"]);
