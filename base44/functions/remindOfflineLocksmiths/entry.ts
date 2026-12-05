import { createClientFromRequest } from 'npm:@base44/sdk@0.8.54';

const TZ = 'America/Sao_Paulo';
const offline = { online: { $ne: true }, inactive_deactivated: { $ne: true } };

export default async function(req: Request): Promise<Response> {
  try {
    const app = createClientFromRequest(req);
    const admin = await app.auth.me().catch(e => e.status === 401 ? null : Promise.reject(e));
    if (!admin) return Response.json({ error: 'Faça login.' }, { status: 401 });
    if (admin.role !== 'admin') return Response.json({ error: 'Acesso restrito.' }, { status: 403 });
    const body = await req.json().catch(() => null);
    if (typeof body?.dryRun !== 'boolean') return Response.json({ error: 'Informe dryRun.' }, { status: 400 });
    const db = app.asServiceRole.entities;
    const date = new Intl.DateTimeFormat('sv-SE', { timeZone: TZ }).format(new Date());
    const campaign_key = `offline-online-reminder-${date}`;
    const channel = 'native_push';
    const counts = { eligible: 0, already_attempted: 0, submitted: 0, failed: 0 };
    const seen = new Set();
    let cursor;
    do {
      const page = await db.Locksmith.filter(offline, { cursor, limit: 50, sort: 'id', fields: ['created_by_id'] });
      cursor = page.has_more ? page.next_cursor : undefined;
      const ids = [...new Set(page.items.map(p => p.created_by_id).filter(id => id && !seen.has(id)))];
      if (!ids.length) continue;
      ids.forEach(id => seen.add(id));
      const [users, online, previous] = await Promise.all([
        db.User.filter({ id: { $in: ids } }, 'id', 50, 0, ['id', 'moderation_blocked', 'disabled', 'is_service']),
        db.Locksmith.filter({ created_by_id: { $in: ids }, online: true }, { limit: 500, fields: ['created_by_id'] }),
        db.UpdateNoticeDelivery.filter({ campaign_key, channel, user_id: { $in: ids } }, { limit: 500, fields: ['user_id'] }),
      ]);
      if (online.has_more || previous.has_more) throw new Error('Não foi possível confirmar todos os destinatários desta página.');
      const onlineIds = new Set(online.items.map(p => p.created_by_id));
      const attempted = new Set(previous.items.map(p => p.user_id));
      const eligible = users.filter(u => ids.includes(u.id) && !onlineIds.has(u.id) && u.moderation_blocked !== true && u.disabled !== true && u.is_service !== true);
      const pending = eligible.filter(u => !attempted.has(u.id));
      counts.eligible += eligible.length;
      counts.already_attempted += eligible.length - pending.length;
      if (body.dryRun || !pending.length) continue;
      const deliveries = await db.UpdateNoticeDelivery.bulkCreate(pending.map(u => ({ campaign_key, channel, user_id: u.id, status: 'attempting', attempted_at: new Date().toISOString() })));
      for (let i = 0; i < deliveries.length; i += 6) {
        const outcomes = await Promise.allSettled(deliveries.slice(i, i + 6).map(async row => {
          const result = await app.asServiceRole.integrations.Core.SendPushNotification({ user_id: row.user_id, title: 'Disponível para atender?', content: 'Se puder atender agora, abra o ChaveiroJá e fique online para receber novos chamados.', action_label: 'Abrir painel', action_url: '/painel-chaveiro' });
          if (result?.success === false || result?.error) throw new Error('PUSH_REJECTED');
        }));
        const completed_at = new Date().toISOString();
        await db.UpdateNoticeDelivery.bulkUpdate(outcomes.map((outcome, j) => {
          const sent = outcome.status === 'fulfilled';
          counts[sent ? 'submitted' : 'failed']++;
          return { id: deliveries[i + j].id, status: sent ? 'sent' : 'failed', completed_at };
        }));
      }
    } while (cursor);
    return Response.json({ dryRun: body.dryRun, date, ...counts });
  } catch (error) {
    console.error('Falha no lembrete diário:', error?.status || error?.name);
    return Response.json({ error: 'Não foi possível concluir o lembrete diário.' }, { status: 500 });
  }
}