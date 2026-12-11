import type { ReceiptDto } from '@/messaging/application/ReceiptDto';
import type { SendMessageRequest } from '@/messaging/application/SendMessageRequest';
import type { SendMessageUseCase } from '@/messaging/application/SendMessageUseCase';

// Most suites send to one agent to set up their messages: this sends to the list of that one name
// and gives back its one receipt.
export const sendOne = async (
  sendMessage: SendMessageUseCase,
  { to, ...request }: Omit<SendMessageRequest, 'to'> & { to: string },
): Promise<ReceiptDto> => {
  const [receipt] = await sendMessage.execute({ ...request, to: [to] });
  return receipt;
};
