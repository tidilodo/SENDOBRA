import {financialOperation} from '../../financial-operations';
import { env } from 'cloudflare:workers';
import {money,canProject,canReview} from '../../domain.mjs';
import {groupStats} from '../../group-config';
import {registeredActor} from '../../request-actor';
export const dynamic='force-dynamic';
const json=(x:any,status=200)=>Response.json(x,{status,headers:{'Cache-Control':'no-store'}});
const db=()=>env.DB!;
function canRenameProject(user:{id:string;role:string}){
  return user.role==='owner' && user.id===env.ZAPIOBRA_SUPERADMIN_USER_ID;
}
const all=async(t:string)=>(await db().prepare(`SELECT * FROM ${t}`).all()).results as any[];
async function actor(r:Request){if(r.headers.has('authorization')){const user=await registeredActor(r);if(!user)throw Error('403:Seu acesso não está autorizado.');return user;}const id=r.headers.get('oai-authenticated-user-id');const email=r.headers.get('oai-authenticated-user-email');if(!id||!email)throw Error('401:Entre com sua conta ChatGPT.');let u:any=await db().prepare('SELECT * FROM users WHERE identity=?').bind(id).first();if(!u){const total:any=await db().prepare('SELECT count(*) n FROM users').first();if(total.n===0){await db().prepare("INSERT INTO users(id,name,email,identity,role,active,projects) SELECT ?,?,?,?,'owner',1,'[]' WHERE NOT EXISTS(SELECT 1 FROM users)").bind(id,email,email,id).run();}else{await db().prepare('UPDATE users SET identity=? WHERE email=? AND identity IS NULL AND active=1').bind(id,email.toLowerCase()).run();}u=await db().prepare('SELECT * FROM users WHERE identity=?').bind(id).first();}if(!u||!u.active)throw Error('403:Seu acesso não está autorizado.');return u;}
function log(u:any,action:string,entity:string,before:any,after:any){return db().prepare('INSERT INTO audit VALUES(?,?,?,?,?,?,?)').bind(crypto.randomUUID(),u.id,action,entity,before?JSON.stringify(before):null,after?JSON.stringify(after):null,new Date().toISOString());}
function field(b:any,k:string,max=300){const s=String(b[k]??'').trim();if(!s||s.length>max)throw Error('Preencha '+k+' (até '+max+' caracteres).');return s;}
function fail(e:any){const m=e.message||'Falha na operação';return json({error:m.replace(/^\d{3}:/,'')},/^401/.test(m)?401:/^403/.test(m)?403:/^409/.test(m)?409:/^404/.test(m)?404:400);}
export async function GET(r:Request){try{const u=await actor(r),url=new URL(r.url);if(url.searchParams.has('file')){const a:any=await db().prepare('SELECT * FROM attachments WHERE id=?').bind(url.searchParams.get('file')).first();const rec:any=a&&await db().prepare('SELECT * FROM records WHERE id=?').bind(a.record).first();if(!rec||!canProject(u,rec.project))throw Error('403:Acesso negado');const f=await env.BUCKET!.get(a.id);if(!f)return json({error:'Arquivo indisponível'},404);await log(u,'attachment.read',a.id,null,null).run();return new Response(f.body,{headers:{'Content-Type':a.mime,'Content-Disposition':`attachment; filename*=UTF-8''${encodeURIComponent(a.name)}`,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});}const versions=(await all('financial_versions'));const projects=(await all('projects')).filter(p=>canProject(u,p.id)),records=(await all('records')).filter(p=>canProject(u,p.project));return json({user:u,canRenameProject:canRenameProject(u),projects,records:records.map(r=>({...r,version:versions.find(v=>v.record_id===r.id)?.version||0})),whatsappGroups:u.role==='owner'?await groupStats():[],suppliers:(await all('suppliers')).filter(s=>u.role==='owner'||records.some(r=>r.supplier===s.id)),categories:await all('categories'),users:u.role==='owner'?await all('users'):[{id:u.id,name:u.name,role:u.role}],attachments:(await all('attachments')).filter(a=>records.some(r=>r.id===a.record)),audit:u.role==='owner'?(await all('audit')).sort((a,b)=>b.created.localeCompare(a.created)):[]});}catch(e){return fail(e);}}
export async function POST(r:Request){try{if(r.headers.get('origin')!==new URL(r.url).origin)throw Error('403:Origem inválida');const u=await actor(r);if(r.headers.get('content-type')?.includes('multipart/form-data')){const form=await r.formData(),file=form.get('file') as File,id=String(form.get('record'));const rec:any=await db().prepare('SELECT * FROM records WHERE id=?').bind(id).first();if(!rec||!canProject(u,rec.project))throw Error('403:Acesso negado');if(!file||file.size>10*1024*1024||file.size===0)throw Error('Arquivo deve ter até 10 MB.');const bytes=await file.arrayBuffer(),v=new Uint8Array(bytes);const mime=v[0]===37&&v[1]===80&&v[2]===68&&v[3]===70?'application/pdf':v[0]===137&&v[1]===80&&v[2]===78&&v[3]===71?'image/png':v[0]===255&&v[1]===216&&v[2]===255?'image/jpeg':null;if(!mime||mime!==file.type)throw Error('Apenas PDF, PNG e JPEG válidos.');const aid=crypto.randomUUID(),hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))).map(x=>x.toString(16).padStart(2,'0')).join('');await env.BUCKET!.put(aid,bytes);try{await db().batch([db().prepare('INSERT INTO attachments VALUES(?,?,?,?,?,?,?,?)').bind(aid,id,file.name.slice(0,200),mime,file.size,hash,u.id,new Date().toISOString()),log(u,'attachment.create',aid,null,{record:id,hash})]);}catch(e){await env.BUCKET!.delete(aid);throw e;}return json({ok:true});}
const b:any=await r.json();const action=field(b,'action');let id=crypto.randomUUID();const now=new Date().toISOString();let q:any;
if(['projects','suppliers','categories','users'].includes(action)){if(u.role!=='owner')throw Error('403:Somente proprietário');if(action==='projects')q=db().prepare('INSERT INTO projects VALUES(?,?,?,?,?,?)').bind(id,field(b,'name'),field(b,'code',40),String(b.address||'').slice(0,500),'active',now);if(action==='suppliers')q=db().prepare('INSERT INTO suppliers VALUES(?,?,?)').bind(id,field(b,'name'),String(b.contact||'').slice(0,200));if(action==='categories')q=db().prepare('INSERT INTO categories VALUES(?,?)').bind(id,field(b,'name'));if(action==='users'){if(!['owner','manager','foreman','employee'].includes(b.role))throw Error('Cargo inválido');if(b.role==='owner'&&b.confirm_owner!==true)throw Error('Confirme explicitamente a concessão de acesso total.');const email=field(b,'email',200).toLowerCase();if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))throw Error('E-mail inválido');const p=Array.isArray(b.projects)?b.projects:[];const known=await all('projects');if(p.some((id:any)=>!known.some(k=>k.id===id)))throw Error('Obra inválida');q=db().prepare('INSERT INTO users VALUES(?,?,?,?,?,?,?)').bind(id,field(b,'name'),email,null,b.role,1,JSON.stringify(p));}}
else if(action==='rename_project'){
  if(!canRenameProject(u))throw Error('403:Somente o superadmin pode renomear obras.');
  const project=field(b,'project');
  if(typeof b.name!=='string')throw Error('Informe o nome da obra.');
  const name=field(b,'name');
  const current=await db().prepare('SELECT name FROM projects WHERE id=?').bind(project).first<{name:string}>();
  if(!current)throw Error('404:Obra não encontrada.');
  if(current.name===name)return json({ok:true});
  if(current.name!==b.previous_name)throw Error('409:O nome da obra mudou. Atualize o painel e tente novamente.');
  const [update]=await db().batch([
    db().prepare('UPDATE projects SET name=? WHERE id=? AND name=?').bind(name,project,current.name),
    db().prepare('INSERT INTO audit SELECT ?,?,?,?,?,?,? WHERE changes()=1')
      .bind(crypto.randomUUID(),u.id,'project.rename',project,JSON.stringify({name:current.name}),JSON.stringify({name}),now),
  ]);
  if(update.meta.changes!==1)throw Error('409:O nome da obra mudou. Atualize o painel e tente novamente.');
  return json({ok:true});
}
else if(action==='edit_project'){
  if(!canRenameProject(u))throw Error('403:Somente o superadmin pode editar obras.');
  const project=field(b,'project');
  const before=await db().prepare('SELECT name,code,address FROM projects WHERE id=?').bind(project)
    .first<{name:string;code:string;address:string}>();
  if(!before)throw Error('404:Obra não encontrada.');
  const after={name:field(b,'name'),code:field(b,'code',40),address:String(b.address??'').trim()};
  if(after.address.length>300)throw Error('O endereço deve ter até 300 caracteres.');
  if(before.name===after.name&&before.code===after.code&&before.address===after.address)return json({ok:true});
  if(before.name!==b.previous_name||before.code!==b.previous_code||before.address!==b.previous_address)
    throw Error('409:A obra mudou. Atualize o painel e tente novamente.');
  const [update]=await db().batch([
    db().prepare('UPDATE projects SET name=?,code=?,address=? WHERE id=? AND name=? AND code=? AND address IS ?')
      .bind(after.name,after.code,after.address,project,before.name,before.code,before.address),
    db().prepare('INSERT INTO audit SELECT ?,?,?,?,?,?,? WHERE changes()=1')
      .bind(crypto.randomUUID(),u.id,'project.edit',project,JSON.stringify(before),JSON.stringify(after),now),
  ]);
  if(update.meta.changes!==1)throw Error('409:A obra mudou. Atualize o painel e tente novamente.');
  return json({ok:true});
}
else if(action==='archive_project'||action==='restore_project'){
  if(u.role!=='owner')throw Error('403:Somente proprietário');
  const project=field(b,'project');
  const current:any=await db().prepare('SELECT id,status FROM projects WHERE id=?').bind(project).first();
  if(!current)throw Error('404:Obra não encontrada');
  const status=action==='archive_project'?'archived':'active';
  if(current.status===status)return json({ok:true});
  await db().batch([
    db().prepare('UPDATE projects SET status=? WHERE id=?').bind(status,project),
    ...(status==='archived'?[db().prepare('UPDATE whatsapp_groups SET active=0 WHERE project=?').bind(project)]:[]),
    log(u,status==='archived'?'project.archive':'project.restore',project,{status:current.status},{status}),
  ]);
  return json({ok:true});
}
else if(action==='move_expense'||action==='edit_record'){
  const fullEdit=action==='edit_record';
  if(u.role!=='owner'||(fullEdit&&!canRenameProject(u)))throw Error('403:Alteração não permitida.');
  const record=field(b,'id');
  const current=await db().prepare(
    'SELECT r.*, COALESCE(v.version,0) AS version FROM records r LEFT JOIN financial_versions v ON v.record_id=r.id WHERE r.id=?',
  ).bind(record).first<any>();
  if(!current)throw Error('404:Lançamento não encontrado.');
  if(!fullEdit&&current.type!=='expense')throw Error('403:Somente despesas podem ser transferidas.');
  const project=field(b,'project');
  const before={
    project:current.project,description:current.description,amount:current.amount,type:current.type,
    category:current.category,supplier:current.supplier,date:current.date,
  };
  const after={...before,project};
  if(fullEdit){
    after.type=field(b,'type');
    if(!['expense','income','operation'].includes(after.type))throw Error('Tipo inválido.');
    after.description=field(b,'description',1000);
    after.amount=after.type==='operation'?null:money(b.amount);
    after.date=field(b,'date',10);
    const date=new Date(after.date);
    if(!/^\d{4}-\d{2}-\d{2}$/.test(after.date)||Number.isNaN(date.valueOf())||date.toISOString().slice(0,10)!==after.date)throw Error('Data inválida.');
    after.category=field(b,'category');
    after.supplier=b.supplier?field(b,'supplier'):null;
    if(after.category!==before.category&&after.category!=='Sem categoria'&&
      !await db().prepare('SELECT id FROM categories WHERE name=?').bind(after.category).first())throw Error('Categoria inválida.');
    if(after.supplier&&after.supplier!==before.supplier&&
      !await db().prepare('SELECT id FROM suppliers WHERE id=?').bind(after.supplier).first())throw Error('Fornecedor inválido.');
    if(current.payment!=='unreported'&&(after.type!==before.type||after.amount!==before.amount))
      throw Error('409:Valor e tipo estão bloqueados após o registro de pagamento.');
  }
  if(JSON.stringify(before)===JSON.stringify(after))return json({ok:true});
  if(b.expected_version!==current.version)throw Error('409:O lançamento mudou. Atualize o painel e tente novamente.');
  if(project!==before.project&&!await db().prepare("SELECT id FROM projects WHERE id=? AND status='active'").bind(project).first())
    throw Error('409:Selecione uma obra ativa.');
  const [update]=await db().batch([
    db().prepare(`UPDATE records SET project=?,description=?,amount=?,type=?,category=?,supplier=?,date=?
      WHERE id=? AND COALESCE((SELECT version FROM financial_versions WHERE record_id=?),0)=?
      AND (project IS ? OR EXISTS(SELECT 1 FROM projects WHERE id=? AND status='active'))`)
      .bind(after.project,after.description,after.amount,after.type,after.category,after.supplier,after.date,
        record,record,current.version,project,project),
    db().prepare(`INSERT INTO financial_versions(record_id,version) SELECT ?,1 WHERE changes()=1
      ON CONFLICT(record_id) DO UPDATE SET version=financial_versions.version+1`).bind(record),
    db().prepare('INSERT INTO audit SELECT ?,?,?,?,?,?,? WHERE changes()=1')
      .bind(crypto.randomUUID(),u.id,fullEdit?'record.edit':'record.move',record,JSON.stringify(before),JSON.stringify(after),now),
  ]);
  if(update.meta.changes!==1)throw Error('409:O lançamento ou a obra mudou. Atualize o painel e tente novamente.');
  return json({ok:true});
}
else if(action==='record'){
  const project=field(b,'project');
  if(!canProject(u,project))throw Error('403:Obra não autorizada');
  if(!await db().prepare("SELECT id FROM projects WHERE id=? AND status='active'").bind(project).first())throw Error('409:Selecione uma obra ativa.');
  if(!['expense','income','operation'].includes(b.type))throw Error('Tipo inválido');
  if(!/^\d{4}-\d{2}-\d{2}$/.test(b.date)||Number.isNaN(Date.parse(b.date)))throw Error('Data inválida');
  const status=b.type==='operation'||['owner','manager'].includes(u.role)?'approved':'pending_approval';
  const input={
    project,description:field(b,'description',1000),amount:b.type==='operation'?null:money(b.amount),
    type:b.type,category:String(b.category||'Sem categoria'),supplier:b.supplier||null,date:b.date,
  };
  if(b.request_id!==undefined){
    if(typeof b.request_id!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(b.request_id))throw Error('Identificador de envio inválido.');
    id='manual:'+u.id+':'+b.request_id.toLowerCase();
  }
  q=db().prepare('INSERT INTO records VALUES(?,?,?,?,?,?,?,?,?,?,?,?)').bind(
    id,project,u.id,input.description,input.amount,input.type,input.category,input.supplier,input.date,status,'unreported',now,
  );
  if(b.request_id!==undefined){
    try{
      await db().batch([q,log(u,'record.create',id,null,input)]);
      return json({ok:true,id,status});
    }catch(error){
      // The record and its original submission are committed in the same batch.
      const saved=await db().prepare(
        "SELECT r.status,a.after AS submission FROM records r JOIN audit a ON a.entity=r.id WHERE r.id=? AND a.action='record.create'",
      ).bind(id).first<{status:string;submission:string}>();
      if(!saved)throw error;
      if(saved.submission!==JSON.stringify(input))throw Error('409:Este envio já foi usado para outro lançamento.');
      return json({ok:true,id,status:saved.status});
    }
  }
}
else if(action==='decision'||action==='payment'){if(b.payment==='payment_evidenced'){const a:any=await db().prepare('SELECT id FROM attachments WHERE id=? AND record=?').bind(String(b.attachment_id||''),String(b.id||'')).first();if(!a||!await env.BUCKET!.head(a.id))throw Error('400:Comprovante indisponível');}return json(await financialOperation(db(),u,b));}
else if(action==='access'){if(u.role!=='owner'||b.id===u.id)throw Error('403:Alteração não permitida');const target:any=await db().prepare('SELECT * FROM users WHERE id=?').bind(field(b,'id')).first();if(!target)throw Error('403:Alteração não permitida');if(target.role==='owner'&&b.confirm_owner!==true)throw Error('Confirme explicitamente a alteração de acesso do proprietário.');q=db().prepare('UPDATE users SET active=? WHERE id=?').bind(b.active?1:0,target.id);await db().batch([q,log(u,'user.access',target.id,target,{active:!!b.active})]);return json({ok:true});}
else throw Error('Operação não suportada');await db().batch([q,log(u,action+'.create',id,null,{...b,action:undefined})]);return json({ok:true,id});}catch(e){return fail(e);}}


