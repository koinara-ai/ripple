const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
// ps's lstart under LC_ALL=C and TZ=UTC, on macOS and Linux alike: "Wed Dec 23 22:27:49 2026".
const lstartForm = /^\w{3} ([A-Z][a-z]{2}) +(\d{1,2}) (\d{2}):(\d{2}):(\d{2}) (\d{4})$/;

// A process's start, in milliseconds since the epoch, from ps's lstart read in UTC; undefined for
// anything else, such as the nothing ps prints for a pid it does not know.
export const lstartTime = (text: string): number | undefined => {
  const match = lstartForm.exec(text.trim());
  if (match === null) {
    return undefined;
  }
  const month = months.indexOf(match[1] as string);
  if (month === -1) {
    return undefined;
  }
  const [, , day, hours, minutes, seconds, year] = match.map(Number);
  return Date.UTC(year as number, month, day, hours, minutes, seconds);
};
