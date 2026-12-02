import "server-only";

import { metaTransport } from "./meta";
import type { ChatTransports } from "./transport";
import { whapiTransport } from "./whapi";

let override: ChatTransports | undefined;

/** The transports in use: WhatsApp (Whapi) and Meta, or a test's fake. */
export function chatTransports(): ChatTransports {
  return override ?? { whatsapp: whapiTransport, meta: metaTransport };
}

/** Tests only (lib/chat/fake.ts installs one). */
export function setChatTransportsForTests(t: ChatTransports | undefined): void {
  override = t;
}
