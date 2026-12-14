import type { RecordDeliveryHintUseCase } from '@/messaging/application/RecordDeliveryHintUseCase';
import { DomainError } from '@/shared/domain/DomainError';

// What the wake routes record from a request: its headers, and a tool call's metadata.
export type HintRoutes = {
  recordHint(agentName: string, headers: Headers): void;
  recordToolCall(agentName: string, meta: Readonly<Record<string, unknown>>): void;
};

// Every delivery hint an agent's MCP request reports, by its headers or a tool call's metadata,
// recorded only while its token is still the agent's (RecordDeliveryHintUseCase). A refused token
// records nothing: for headers the request is refused as a refused token; for a tool call the tool
// that follows refuses the token itself.
export const deliveryHintsOf = (
  recordDeliveryHint: RecordDeliveryHintUseCase,
  routes: HintRoutes,
) => ({
  fromHeaders: (agentName: string, token: string, headers: Headers): Promise<void> =>
    recordDeliveryHint.execute(agentName, token, () => routes.recordHint(agentName, headers)),
  fromToolCall: (
    agentName: string,
    token: string,
    meta: Readonly<Record<string, unknown>>,
  ): Promise<void> =>
    recordDeliveryHint
      .execute(agentName, token, () => routes.recordToolCall(agentName, meta))
      .catch((error: unknown) => {
        if (!(error instanceof DomainError && error.code === 'token_invalid')) {
          throw error;
        }
      }),
});
