import type { Maybe } from '@/shared/domain/Maybe';

// What an agent's harness configuration holds now: its token, if any, and whether it is exactly
// what apply would write with that token. A file apply cannot read is never written. A readable
// one also says whether its user may write the folder it goes in, and the real file it resolves
// to, through any symbolic link, which two agents may not share.
export type HarnessConfigurationState =
  | {
      readonly kind: 'readable';
      readonly token: Maybe<string>;
      readonly current: boolean;
      readonly writable: boolean;
      readonly realPath: string;
    }
  | { readonly kind: 'unreadable'; readonly reason: string };
