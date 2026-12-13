// The complete server-sent events in an unfinished event and the text that follows it, and the
// rest. An event ends at a blank line; CRLF becomes LF once the two texts are joined, so a CRLF
// split across two chunks is found, and a CR that ends the text stays in the rest for the next one.
// shortcut: it joins and searches the whole unfinished event at each chunk, so it is quadratic in
// an event's size; the client caps an unfinished event at 1 MiB. A linear buffer if that ever binds.
export const splitServerSentEvents = (
  unfinished: string,
  text: string,
): { events: string[]; rest: string } => {
  const joined = `${unfinished}${text}`.replaceAll('\r\n', '\n');
  const parts = joined.split('\n\n');
  // Stryker disable next-line StringLiteral: split gives at least one part, so at(-1) is never undefined
  return { events: parts.slice(0, -1), rest: parts.at(-1) ?? '' };
};
