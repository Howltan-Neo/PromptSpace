import {id,now,Problem} from './store.mjs';

export function meterModel(store,settings,provider) {
  if (!store) return provider;
  const monthly=settings?.monthlyTokens || 0;
  const responseLimit=settings?.replyTokens;
  const encoder=new TextEncoder();
  async function metered(estimate,run) {
    if (!monthly) return run();
    const key=now().slice(0,7);
    const reservation=id();
    await store.mutate(async()=>{
      const current=await store.get('model_budget',key) ?? {id:key,used:0,active:{}};
      const next={...current,active:{...current.active}};
      for(const [request,value] of Object.entries(next.active)){
        if(Date.now()-value.at>5*60000){
          next.used+=value.estimated;
          delete next.active[request];
        }
      }
      const reserved=Object.values(next.active).reduce((sum,value)=>sum+value.estimated,0);
      if(next.used+reserved+estimate>monthly)throw new Problem(429,'本月模型 Token 预算不足，已暂停新的模型调用。');
      next.active[reservation]={at:Date.now(),estimated:estimate};
      return {ops:[store.put('model_budget',next)]};
    });
    let actual;
    try {
      const result=await run();
      actual=Number.isFinite(result.usage?.total_tokens)?result.usage.total_tokens:estimate;
      return result;
    } finally {
      await store.mutate(async()=>{
        const current=await store.get('model_budget',key);
        if(!current?.active?.[reservation])return {};
        const active={...current.active};
        delete active[reservation];
        const used=current.used+(actual===undefined?estimate:actual);
        return {ops:[store.put('model_budget',{...current,active,used})]};
      });
    }
  }
  return {
    chat(options) {
      const maxTokens=Math.min(options.maxTokens ?? responseLimit ?? 4096,responseLimit ?? 16000);
      const bytes=encoder.encode(JSON.stringify(options.messages)).length;
      return metered(bytes+maxTokens+256,()=>provider.chat({...options,...(responseLimit || monthly || options.maxTokens?{maxTokens}:{})}));
    },
    embed(options) {
      const bytes=encoder.encode(JSON.stringify(options.input)).length;
      return metered(bytes+32,()=>provider.embed(options));
    },
  };
}
