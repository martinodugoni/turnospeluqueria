export interface WhatsAppMessage {
  to: string;
  body: string;
}

export interface WhatsAppProvider {
  send(message: WhatsAppMessage): Promise<void>;
}

export class WhatsAppStubProvider implements WhatsAppProvider {
  async send(_message: WhatsAppMessage): Promise<void> {
    console.info('WhatsApp stub: mensaje no enviado; integrar WhatsApp Cloud API para habilitarlo.');
  }
}
