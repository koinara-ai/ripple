import type { NewsRequestEnd, NewsRequests } from '@/messaging/application/ports/NewsRequests';

// A stub of news requests for the use cases that never open one: no wake path serves them.
export class UnservedNewsRequests implements NewsRequests {
  serves(): boolean {
    return false;
  }

  open(): Promise<NewsRequestEnd> {
    return Promise.reject(new Error('No wake path serves news requests'));
  }
}
