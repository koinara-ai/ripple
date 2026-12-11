import type { DeclaredAgent } from '@/configuration/domain/value-objects/DeclaredAgent';

// One change an apply makes.
export type Step =
  | { readonly kind: 'register' | 'rotate' | 'rewrite'; readonly agent: DeclaredAgent }
  | { readonly kind: 'install'; readonly folder: string }
  | { readonly kind: 'remove'; readonly name: string };

// A step that gives one declared agent its configuration.
export type AgentStep = Extract<Step, { readonly agent: DeclaredAgent }>;
