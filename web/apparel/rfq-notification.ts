export type RfqEmailEnvironment = {
  SUPABASE_URL: string;
  RFQ_EMAIL_ACCOUNT_ID?: string;
  RFQ_EMAIL_API_TOKEN?: string;
  RFQ_EMAIL_RECIPIENTS?: string;
};

export function scheduleRfqNotification(env: RfqEmailEnvironment, inquiryId: string, waitUntil?: (task: Promise<void>) => void) {
  const account = env.RFQ_EMAIL_ACCOUNT_ID?.trim();
  const token = env.RFQ_EMAIL_API_TOKEN?.trim();
  const configured = env.RFQ_EMAIL_RECIPIENTS?.trim();
  if (!account && !token && !configured) return;

  const recipients = [...new Set(configured?.split(',').map(address => address.trim().toLowerCase()).filter(Boolean))];
  if (!waitUntil || !account || !/^[\da-f]{32}$/i.test(account) || !token || !recipients.length || recipients.some(address => !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address))) {
    console.warn('rfq_notification_configuration_invalid', { inquiryId });
    return;
  }

  const send = async () => {
    try {
      const project = /^([a-z0-9]{20})\.supabase\.co$/.exec(new URL(env.SUPABASE_URL).hostname)?.[1];
      const dashboard = project ? `\nhttps://supabase.com/dashboard/project/${project}/editor` : '';
      const response = await fetch(`https://api.cloudflare.com/client/v4/accounts/${account}/email/sending/send`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          from: 'inquiries@notify.sourcyowear.com',
          to: recipients,
          subject: 'Sourcyo 新询盘',
          text: `询盘编号：${inquiryId}\n请在 Supabase 的 apparel_rfq 表中查看。${dashboard}`,
        }),
        redirect: 'manual',
        signal: AbortSignal.timeout(5000),
      });
      if (!response.ok) {
        console.warn('rfq_notification_rejected', { inquiryId, status: response.status });
        return;
      }
      const message = await response.json() as { success?: boolean; result?: { message_id?: string; delivered?: string[]; queued?: string[] } };
      const { message_id, delivered, queued } = message.result ?? {};
      const accepted = new Set([...(delivered ?? []), ...(queued ?? [])].map(address => address.toLowerCase()));
      if (message.success !== true || typeof message_id !== 'string' || !message_id.trim() || recipients.some(address => !accepted.has(address))) {
        console.warn('rfq_notification_not_fully_accepted', { inquiryId });
        return;
      }
      console.info('rfq_notification_accepted', { inquiryId, messageId: message_id });
    } catch {
      console.warn('rfq_notification_transport_failed', { inquiryId });
    }
  };

  try {
    waitUntil(send());
  } catch {
    console.warn('rfq_notification_schedule_failed', { inquiryId });
  }
}
