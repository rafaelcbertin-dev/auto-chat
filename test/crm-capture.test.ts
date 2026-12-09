import { describe, expect, it } from 'vitest';
import { captureCandidate, captureApi } from '../src/crm-capture';
import type { Automation, CommentEvent } from '../src/types';
const cfg = {CRM_CAPTURE_ACCOUNT_ID:'123',CRM_CAPTURE_AUTOMATION_ID:'4',CRM_CAPTURE_READ_KEY:'x'.repeat(32)};
const ev: CommentEvent={kind:'comment',channel:'instagram',eventId:'ig:c:1',commentId:'1',mediaId:'m1',text:' REVENDA ',from:{id:'u1',username:'teste'},accountId:'123'};
const rule: Automation={id:4,name:'Revenda',enabled:true,channel:'instagram',trigger:'comment',keywords:['revenda'],matchMode:'contains',mediaId:null,publicReplies:[],oncePerContact:true,flow:{start:'',nodes:[]},accountId:'123'};
describe('captura CRM piloto',()=>{
  it('preserva atribuição sem ler dados da tabela de contatos',()=>{
    expect(captureCandidate(ev,[rule],cfg)).toEqual({account_id:'123',external_id:'u1',event_id:'ig:c:1',automation_id:4,comment_id:'1',media_id:'m1',username:'teste'});
  });
  it('não captura receita, Meet, texto ambíguo, DM ou conta ausente/diferente',()=>{
    for(const text of ['RECEITA','MEET','não quero revenda']) expect(captureCandidate({...ev,text},[rule],cfg)).toBeNull();
    for(const accountId of [undefined,'456']) expect(captureCandidate({...ev,accountId},[rule],cfg)).toBeNull();
    expect(captureCandidate({kind:'message',channel:'instagram',text:'revenda',eventId:'dm1',from:{id:'u1'},accountId:'123'},[rule],cfg)).toBeNull();
  });
  it('exige configuração e automação vencedora autorizada',()=>{
    expect(captureCandidate(ev,[rule],{})).toBeNull();
    expect(captureCandidate(ev,[{...rule,enabled:false}],cfg)).toBeNull();
    expect(captureCandidate(ev,[{...rule,id:7,matchMode:'exact'},rule],cfg)).toBeNull();
    expect(captureCandidate(ev,[{...rule,accountId:'456'}],cfg)).toBeNull();
    expect(captureCandidate(ev,[{...rule,mediaId:'m2'}],cfg)).toBeNull();
  });
  it('sem chave própria de leitura, a chave da API do AutoChat vale (chamada interna entre Workers)',async()=>{
    const only={CRM_CAPTURE_ACCOUNT_ID:'123',CRM_CAPTURE_AUTOMATION_ID:'4',AUTOCHAT_API_KEY:'y'.repeat(32)};
    expect(captureCandidate(ev,[rule],only)).not.toBeNull();
    const db={prepare:()=>({bind:()=>({all:async()=>({results:[]})})})} as unknown as D1Database;
    expect((await captureApi(new Request('https://x/api/crm-capture'),db,only)).status).toBe(401);
    expect((await captureApi(new Request('https://x/api/crm-capture',{headers:{Authorization:'Bearer '+'y'.repeat(32)}}),db,only)).status).toBe(200);
    expect(captureCandidate(ev,[rule],{...only,AUTOCHAT_API_KEY:'curta'})).toBeNull();
  });
  it('nega leitura sem chave, escrita e tentativa de trocar conta, sem acessar banco',async()=>{
    const db={} as D1Database;
    expect((await captureApi(new Request('https://x/api/crm-capture'),db,cfg)).status).toBe(401);
    const headers={Authorization:'Bearer '+cfg.CRM_CAPTURE_READ_KEY};
    expect((await captureApi(new Request('https://x/api/crm-capture',{method:'POST',headers}),db,cfg)).status).toBe(405);
    expect((await captureApi(new Request('https://x/api/crm-capture?account=456',{headers}),db,cfg)).status).toBe(400);
  });
});
