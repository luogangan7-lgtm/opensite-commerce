export const rfqMailEndpoint = 'https://rfq-mailer.internal/notify';

export type RfqEmailEnvironment = {
  SUPABASE_URL: string;
  RFQ_MAILER?: { fetch(request: Request): Promise<Response> };
};

export function isRfqId(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

export function scheduleRfqNotification(env: RfqEmailEnvironment, inquiryId: string, text: string, waitUntil?: (task: Promise<void>) => void) {
  const mailer = env.RFQ_MAILER;
  if (!mailer) return;
  if (!waitUntil) {
    console.warn('rfq_notification_schedule_failed', { inquiryId });
    return;
  }

  let registered = false;
  try {
    waitUntil(Promise.resolve().then(async () => {
      if (!registered) return;
      try {
        const response = await mailer.fetch(new Request(rfqMailEndpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ inquiryId, text }),
          redirect: 'manual',
          signal: AbortSignal.timeout(5000),
        }));
        if (!response.ok) console.warn('rfq_notification_rejected', { inquiryId, status: response.status });
      } catch {
        console.warn('rfq_notification_transport_failed', { inquiryId });
      }
    }));
    registered = true;
  } catch {
    console.warn('rfq_notification_schedule_failed', { inquiryId });
  }
}
