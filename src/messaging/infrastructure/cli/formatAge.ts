// An age in its largest whole unit: 42s, 5m, 3h or 2d. A clock behind the daemon's reads 0s.
export const formatAge = (seconds: number): string => {
  const units: [string, number][] = [
    ['d', 86_400],
    ['h', 3_600],
    ['m', 60],
  ];
  const [unit, size] = units.find(([, length]) => seconds >= length) ?? ['s', 1];
  return `${Math.floor(Math.max(seconds, 0) / size)}${unit}`;
};
