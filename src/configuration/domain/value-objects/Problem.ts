import type { DeclaredAgent } from '@/configuration/domain/value-objects/DeclaredAgent';

// A reason to refuse a whole apply before it changes anything (ADR 0024).
export type Problem =
  | { readonly kind: 'removed' | 'tokenLost' | 'unwritable'; readonly agent: DeclaredAgent }
  | { readonly kind: 'unreadable'; readonly agent: DeclaredAgent; readonly reason: string }
  | { readonly kind: 'rotationUndeclared'; readonly name: string }
  | {
      readonly kind: 'sharedConfiguration';
      readonly agent: DeclaredAgent;
      readonly sharedWith: DeclaredAgent;
      readonly realPath: string;
    };
