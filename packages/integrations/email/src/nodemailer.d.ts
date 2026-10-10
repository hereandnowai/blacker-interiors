/**
 * nodemailer ships no type definitions. Only the part this adapter uses is declared here, so that the rest of the
 * code stays strictly typed; anything else from the library needs to be added to this file first.
 */
declare module "nodemailer" {
  export interface SmtpOptions {
    host: string;
    port: number;
    secure: boolean;
    requireTLS?: boolean;
    auth?: { user: string; pass: string };
    connectionTimeout?: number;
    greetingTimeout?: number;
    socketTimeout?: number;
    disableFileAccess?: boolean;
    disableUrlAccess?: boolean;
  }
  export interface Address {
    name: string;
    address: string;
  }
  export interface MailOptions {
    from: Address;
    to: Address;
    replyTo?: Address;
    subject: string;
    text: string;
    html?: string;
    headers?: Record<string, string>;
    disableFileAccess?: boolean;
    disableUrlAccess?: boolean;
  }
  export interface SentInfo {
    messageId?: string;
    /** Only with `jsonTransport`: the message as JSON text. */
    message?: unknown;
  }
  export interface Transporter {
    sendMail(mail: MailOptions): Promise<SentInfo>;
    close(): void;
  }
  export function createTransport(options: SmtpOptions | { jsonTransport: true }): Transporter;
  const nodemailer: { createTransport: typeof createTransport };
  export default nodemailer;
}
