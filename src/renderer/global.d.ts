import type { MailMapAPI } from '@shared/ipc';

declare global {
  interface Window {
    mailmap: MailMapAPI;
  }
}

export {};
