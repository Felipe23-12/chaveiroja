import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { CheckCircle2 } from 'lucide-react';
import { base44 } from '@/api/base44Client';

export default function ApprovalNotice({user}) {
  const {data: approved} = useQuery({
    queryKey: ['locksmith-panel-approval', user?.id], enabled: Boolean(user?.id && user.account_type === 'chaveiro'),
    queryFn: async () => {
      const {data} = await base44.functions.invoke('claimCpf', {action:'status'});
      return data.linked === true && data.account_type !== 'cliente';
    }, refetchOnWindowFocus: true,
  });
  if (!approved || user?.account_type !== 'chaveiro') return null;
  return <p role="status" className="mb-4 flex items-center gap-2 rounded-xl border border-success/30 bg-success/10 p-3 text-sm font-semibold"><CheckCircle2 aria-hidden="true" className="h-5 w-5 shrink-0 text-success"/>Seu cadastro de chaveiro foi aprovado.</p>;
}