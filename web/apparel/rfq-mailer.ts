import { isRfqId, rfqMailEndpoint } from './rfq-notification';

type Email = { from: string; to: string; subject: string; text: string };
type Env = {
  RFQ_EMAIL?: { send(message: Email): Promise<{ messageId: string }> };
  RFQ_EMAIL_RECIPIENTS?: string;
  SUPABASE_PROJECT_REF?: string;
};

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (request.method !== 'POST' || request.url !== rfqMailEndpoint) return new Response(null, { status: 404 });
    let inquiryId: string;
    try {
      const input = await request.json() as { inquiryId?: unknown } | null;
      if (!input || !isRfqId(input.inquiryId) || Object.keys(input).length !== 1) return new Response(null, { status: 400 });
      inquiryId = input.inquiryId;
    } catch {
      return new Response(null, { status: 400 });
    }

    const email = env.RFQ_EMAIL;
    const recipients = env.RFQ_EMAIL_RECIPIENTS?.split(',').map(address => address.trim().toLowerCase()) ?? [];
    if (!email || recipients.length !== 2 || new Set(recipients).size !== 2 || recipients.some(address => !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address))) {
      return new Response(null, { status: 503 });
    }
    const project = env.SUPABASE_PROJECT_REF;
    const dashboard = project && /^[a-z0-9]{20}$/.test(project) ? `\nhttps://supabase.com/dashboard/project/${project}/editor` : '';
    const results = await Promise.allSettled(recipients.map(async to => {
      const { messageId } = await email.send({
        from: 'inquiries@notify.sourcyowear.com',
        to,
        subject: 'Sourcyo 新询盘',
        text: `询盘编号：${inquiryId}\n请在 Supabase 的 apparel_rfq 表中查看。${dashboard}`,
      });
      if (!messageId?.trim()) throw Error('missing message ID');
      console.info('rfq_notification_accepted', { inquiryId, messageId });
    }));
    if (results.some(result => result.status === 'rejected')) {
      console.warn('rfq_notification_not_fully_accepted', { inquiryId });
      return new Response(null, { status: 502 });
    }
    return new Response(null, { status: 204 });
  },
};
