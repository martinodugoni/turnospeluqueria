import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { WebhookSignatureValidator } from 'mercadopago';

const secret = 'webhook-test-secret';

describe('firma del webhook de Mercado Pago', () => {
  it('acepta una firma válida y reciente', () => {
    const dataId = '123456789';
    const requestId = 'request-test-1';
    const timestamp = String(Math.floor(Date.now() / 1000));
    const manifest = `id:${dataId};request-id:${requestId};ts:${timestamp};`;
    const signature = createHmac('sha256', secret).update(manifest).digest('hex');

    expect(() => WebhookSignatureValidator.validate({
      xSignature: `ts=${timestamp},v1=${signature}`,
      xRequestId: requestId,
      dataId,
      secret,
      toleranceSeconds: 300,
    })).not.toThrow();
  });

  it('rechaza una firma manipulada', () => {
    expect(() => WebhookSignatureValidator.validate({
      xSignature: 'ts=1,v1=invalid',
      xRequestId: 'request-test-2',
      dataId: '123456789',
      secret,
      toleranceSeconds: 300,
    })).toThrow();
  });
});
