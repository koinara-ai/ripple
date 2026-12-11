// A list that holds one item at least. Its type says so, so no reader tests for an empty one.
export type NonEmptyList<T> = [T, ...T[]];

// `Array.prototype.map` keeps the length but not the type that says it is not empty.
export const mapNonEmpty = <T, U>(
  list: NonEmptyList<T>,
  transform: (item: T) => U,
): NonEmptyList<U> => {
  const [first, ...others] = list;
  return [transform(first), ...others.map(transform)];
};
