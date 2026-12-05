import { createClientFromRequest } from 'npm:@base44/sdk@0.8.54';
import { sendWebPush } from '../../shared/webPushNotification.ts';

export default async function(req) {
  try {
    const app = createClientFromRequest(req);
    const admin = await app.auth.me().catch(e => e.status === 401 ? null : Promise.reject(e));
    if (!admin) return Response.json({error:'Faça login.'}, {status:401});
    if (admin.role !== 'admin') return Response.json({error:'Acesso restrito.'}, {status:403});
    const {id} = await req.json().catch(() => ({}));
    if (typeof id !== 'string' || !/^[\w-]{1,100}$/.test(id)) return Response.json({error:'Aprovação inválida.'},{status:400});
    const row = await app.entities.VerifiedCpf.get(id).catch(e => e.status === 404 ? null : Promise.reject(e));
    if (!row?.ownership_verified || row.review_status !== 'approved' || !row.reviewed_by) return Response.json({eligible:false});
    const target = await app.entities.User.get(row.user_id);
    if (target.account_type !== 'chaveiro') return Response.json({eligible:false});
    const title = 'Seu cadastro foi aprovado';
    const content = 'Abra o painel do chaveiro para conferir seu cadastro.';
    const [native, web] = await Promise.allSettled([
      app.asServiceRole.integrations.Core.SendPushNotification({user_id:target.id,title,content,action_label:'Abrir painel',action_url:'/painel-chaveiro'}),
      sendWebPush(app,{userId:target.id,title,content,path:'/',eventId:`cadastro-aprovado:${id}:${row.reviewed_at}`})
    ]);
    return Response.json({eligible:true,email:target.email,native_push:native.status === 'fulfilled' && !native.value?.error && native.value?.success !== false ? 'submitted':'failed',web_push:web.status === 'rejected' ? 'failed' : web.value.sent ? 'submitted':'skipped'});
  } catch { return Response.json({error:'Não foi possível preparar os avisos de aprovação.'},{status:500}); }
}