// How the site writes a list in a sentence: "A, B and C", with no serial comma.
export const joinInSentence = (words: readonly string[]) =>
  words.length < 2 ? (words[0] ?? '') : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`;

export const chooseVerb = (count: number, singular: string, plural: string) =>
  count === 1 ? singular : plural;
