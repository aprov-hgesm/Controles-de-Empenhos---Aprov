import {test,expect} from '@playwright/test';
import {registerEmulatedLegalAcceptance} from './emulatedLegalAcceptance.mjs';

test('agenda desktop e celular, dois eventos, prazo próprio, recebimento e persistência',async({page})=>{
  test.setTimeout(120000);
  await registerEmulatedLegalAcceptance(page.context(),{calendarFounder:true});
  const calendarReads=[];
  page.on('request',req=>{
    const url=new URL(req.url());
    if(req.method()==='GET'&&url.pathname==='/api/calendario-eventos')calendarReads.push(url.searchParams);
  });
  await page.goto('/central-empenhos?tab=calendario_eventos');
  await page.getByTestId('sector-login-email').fill('aprov1hgesm@gmail.com');
  await page.getByTestId('sector-login-password').fill('Emprovex-Teste!2026');
  await page.getByTestId('sector-login-submit').click();
  const surface=page.getByTestId('calendar-events');
  const legal=page.getByRole('heading',{name:'Termos e Privacidade'});
  await expect(surface.or(legal)).toBeVisible({timeout:30000});
  if(await legal.isVisible()){
    await page.getByRole('checkbox',{name:/Li e aceito/}).check();
    await page.getByRole('button',{name:'Aceitar e continuar'}).click();
  }
  await expect(surface).toBeVisible({timeout:30000});
  const create=surface.getByRole('button',{name:'Novo evento'});
  await expect(create).toBeEnabled({timeout:20000});
  const form=page.getByRole('dialog',{name:'Cadastro de evento'});
  const ref=surface.getByLabel('Data de referência');
  const suffix=String(Date.now());
  const a='Evento com hora '+suffix,b='Evento sem hora '+suffix;
  await ref.fill('2026-12-16');
  await expect(create).toBeEnabled();
  const initialReads=calendarReads.filter(p=>p.get('mode')==='range').length;
  expect(initialReads).toBeGreaterThanOrEqual(1);
  expect(calendarReads.filter(p=>p.get('mode')==='range'&&p.get('active')==='1')).toHaveLength(1);
  await surface.getByRole('button',{name:'Mês',exact:true}).click();
  await surface.getByRole('button',{name:'Semana',exact:true}).click();
  await surface.getByLabel('Filtrar responsável').fill('teste');
  await surface.getByLabel('Filtrar responsável').fill('');
  await ref.fill('2026-12-17');
  await ref.fill('2026-12-16');
  expect(calendarReads.filter(p=>p.get('mode')==='range')).toHaveLength(initialReads);
  await create.click();
  const beforeSave=calendarReads.filter(p=>p.get('mode')==='range').length;
  await form.getByLabel('Título').fill(a);
  await form.getByLabel('Início (opcional)').fill('08:30');
  await form.getByRole('button',{name:'Salvar evento'}).click();
  await expect(form).toHaveCount(0);
  await expect(surface.getByRole('button',{name:new RegExp(a)}).first()).toBeVisible();
  expect(calendarReads.filter(p=>p.get('mode')==='range')).toHaveLength(beforeSave);
  await create.click();
  await form.getByLabel('Título').fill(b);
  await form.getByLabel('Data',{exact:true}).fill('2026-12-16');
  await form.getByText('Gêneros e materiais (0 pendentes)',{exact:true}).click();
  await form.locator('details').filter({hasText:'Gêneros e materiais'}).getByRole('button',{name:'Adicionar providência'}).click();
  await form.getByLabel('Providência / itens').fill('Retirar gêneros');
  await form.getByLabel('Responsável',{exact:true}).fill('Operador de teste');
  await form.getByLabel('Prazo próprio').fill('2026-12-16T09:00');
  await form.getByRole('button',{name:'Salvar evento'}).click();
  await expect(form.getByRole('alert')).toContainText('Prazo posterior');
  await form.getByLabel('Prazo próprio').fill('2026-12-15T10:00');
  await form.getByText('Pedidos a fornecedores (0 pendentes)',{exact:true}).click();
  const orders=form.locator('details').filter({hasText:'Pedidos a fornecedores'});
  await orders.getByRole('button',{name:'Adicionar providência'}).click();
  await orders.getByLabel('Providência / itens').fill('Salgados');
  await orders.getByLabel('Prazo para solicitar').fill('2026-12-14T10:00');
  await orders.getByLabel('Entrega prevista').fill('2026-12-15T10:00');
  await form.getByRole('button',{name:'Salvar evento'}).click();
  await expect(form).toHaveCount(0);
  const aCard=surface.getByRole('button',{name:new RegExp('^'+a)}).first();
  const bCard=surface.getByRole('button',{name:new RegExp('^'+b)}).first();
  await expect(aCard).not.toContainText('Prontidão até 08h');
  await expect(bCard).toContainText('Prontidão até 08h');
  await expect(surface.getByText('Solicitar: Salgados',{exact:true}).first()).toBeVisible();
  await bCard.click();
  await form.locator('details').filter({hasText:'Pedidos a fornecedores'}).getByLabel('Situação da providência').selectOption('Recebido');
  await form.getByLabel('Data',{exact:true}).fill('2026-12-17');
  await form.getByRole('button',{name:'Salvar evento'}).click();
  await expect(form).toHaveCount(0);
  await expect(surface.getByText('Conferir: Salgados',{exact:true}).first()).toBeVisible();
  await page.reload();
  await expect(surface).toBeVisible({timeout:30000});
  await surface.getByLabel('Data de referência').fill('2026-12-17');
  await surface.getByRole('button',{name:new RegExp('^'+b)}).first().click();
  await expect(form.getByLabel('Data',{exact:true})).toHaveValue('2026-12-17');
  await expect(form.getByLabel('Prazo próprio')).toHaveValue('2026-12-15T10:00');
  await expect(form.getByLabel('Entrega prevista')).toHaveValue('2026-12-15T10:00');
  await expect(form.locator('details').filter({hasText:'Pedidos a fornecedores'}).getByLabel('Situação da providência')).toHaveValue('Recebido');
  await form.getByRole('button',{name:'Histórico'}).click();
  await expect(form.getByText(/Versão 1/)).toBeVisible();
  const historyReads=calendarReads.filter(p=>p.get('mode')==='history').length;
  await form.getByRole('button',{name:'Histórico'}).click();
  await expect(form.getByText(/Versão 1/)).toBeVisible();
  expect(calendarReads.filter(p=>p.get('mode')==='history')).toHaveLength(historyReads);
  await form.getByRole('button',{name:'Fechar'}).click();
  const beforeNavigate=calendarReads.filter(p=>p.get('mode')==='range').length;
  await ref.fill('2027-01-20');
  await expect(create).toBeEnabled();
  expect(calendarReads.filter(p=>p.get('mode')==='range')).toHaveLength(beforeNavigate+1);
  const added=calendarReads.filter(p=>p.get('mode')==='range').at(-1);
  expect(added.get('active')).toBe('0');
  expect(added.get('from')).toBe('2027-01-11');
  await ref.fill('2026-12-17');
  await expect(create).toBeEnabled();
  expect(calendarReads.filter(p=>p.get('mode')==='range')).toHaveLength(beforeNavigate+1);
  await surface.getByRole('button',{name:'Atualizar agenda'}).click();
  await expect(create).toBeEnabled();
  expect(calendarReads.filter(p=>p.get('mode')==='range')).toHaveLength(beforeNavigate+2);
  expect(calendarReads.filter(p=>p.get('mode')==='range').at(-1).get('active')).toBe('1');
  await page.setViewportSize({width:390,height:844});
  await page.reload();
  await expect(surface.getByRole('button',{name:'Lista',exact:true})).toHaveAttribute('aria-pressed','true',{timeout:30000});
  await surface.getByLabel('Data de referência').fill('2026-12-17');
  await expect(surface.getByRole('button',{name:new RegExp('^'+b)}).first()).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(391);
  await surface.getByRole('button',{name:'Novo evento'}).click();
  const mobileTitle='Evento mobile '+suffix;
  await expect(form).toBeVisible();
  expect(await form.evaluate(el=>el.matches(':modal'))).toBe(true);
  await form.getByLabel('Título').fill(mobileTitle);
  const mobileSave=form.getByRole('button',{name:'Salvar evento'});
  await mobileSave.scrollIntoViewIfNeeded();
  expect(await mobileSave.evaluate(el=>{
    const r=el.getBoundingClientRect();
    const hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);
    return !!hit&&el.contains(hit);
  })).toBe(true);
  // Real tap/click, without force or synthetic dispatch.
  await mobileSave.click({timeout:10000});
  await expect(form).toHaveCount(0);
  await expect(surface.getByRole('button',{name:new RegExp('^'+mobileTitle)}).first()).toBeVisible();
  await page.reload();
  await surface.getByLabel('Data de referência').fill('2026-12-17');
  await expect(surface.getByRole('button',{name:new RegExp('^'+mobileTitle)}).first()).toBeVisible();
});

test('servidor rejeita prazo inválido mesmo sem validação da interface',async({page})=>{
  test.setTimeout(120000);
  await registerEmulatedLegalAcceptance(page.context(),{calendarFounder:true});
  await page.goto('/central-empenhos?tab=calendario_eventos');
  await page.getByTestId('sector-login-email').fill('aprov1hgesm@gmail.com');
  await page.getByTestId('sector-login-password').fill('Emprovex-Teste!2026');
  await page.getByTestId('sector-login-submit').click();
  const surface=page.getByTestId('calendar-events');
  const legal=page.getByRole('heading',{name:'Termos e Privacidade'});
  await expect(surface.or(legal)).toBeVisible({timeout:30000});
  if(await legal.isVisible()){
    await page.getByRole('checkbox',{name:/Li e aceito/}).check();
    await page.getByRole('button',{name:'Aceitar e continuar'}).click();
  }
  const create=surface.getByRole('button',{name:'Novo evento'});
  await expect(create).toBeEnabled({timeout:20000});
  const form=page.getByRole('dialog',{name:'Cadastro de evento'});
  await surface.getByLabel('Data de referência').fill('2026-12-16');
  await create.click();
  await form.getByLabel('Título').fill('Validação servidor');
  await form.getByText('Gêneros e materiais (0 pendentes)',{exact:true}).click();
  await form.locator('details').filter({hasText:'Gêneros e materiais'}).getByRole('button',{name:'Adicionar providência'}).click();
  await form.getByLabel('Providência / itens').fill('Retirar gêneros');
  await form.getByLabel('Prazo próprio').fill('2026-12-15T10:00');
  // Altera somente o corpo do POST de teste após a validação cliente.
  let mutation='late';
  await page.route('**/api/calendario-eventos',async route=>{
    const body=route.request().postDataJSON();
    const task=body.payload.tasks[0];
    if(mutation==='late'){task.deadline='2026-12-16T08:01';task.review=true;}
    if(mutation==='invalid-date')task.deadline='2026-02-30T08:00';
    if(mutation==='delivery'){task.section='Pedidos a fornecedores';task.status='A solicitar';task.delivery='2026-12-16T08:00';}
    if(mutation==='request'){task.section='Pedidos a fornecedores';task.status='A solicitar';task.delivery=task.deadline;}
    if(mutation==='duplicate')body.payload.tasks.push({...task});
    if(mutation==='invalid-type')task.deadline=123;
    if(mutation==='scope')body.ug='160417';
    await route.continue({postData:JSON.stringify(body)});
  });
  const rejected=page.waitForResponse(r=>r.url().endsWith('/api/calendario-eventos'));
  await form.getByRole('button',{name:'Salvar evento'}).click();
  expect((await rejected).status()).toBe(422);
  await expect(form.getByRole('alert')).toContainText('Prazo posterior');
  for(const [kind,expected] of [['invalid-date','Confira'],['delivery','Reserve tempo'],['request','Solicite antes'],['duplicate','duplicada'],['invalid-type','Formato'],['scope','Solicitação inválida']]){
    mutation=kind;
    const rejected=page.waitForResponse(r=>r.url().endsWith('/api/calendario-eventos'));
    await form.getByRole('button',{name:'Salvar evento'}).click();
    expect((await rejected).status(),kind).toBe(422);
    await expect(form.getByRole('alert')).toContainText(expected);
  }
  await page.unroute('**/api/calendario-eventos');
  await form.getByRole('button',{name:'Salvar evento'}).click();
  await expect(form).toHaveCount(0);
  await expect(surface.getByRole('button',{name:/^Validação servidor/}).first()).toBeVisible();
});

test('endpoint de gravação recusa contas externas da mesma UG e de outra UG',async({request})=>{
  if(process.env.GOOGLE_CLOUD_PROJECT!=='demo-emprovex-security'||process.env.EMPROVEX_E2E_BASE_URL!=='http://127.0.0.1:3100')throw Error('TEST_ONLY_DEMO');
  const {initializeApp,deleteApp}=await import('firebase/app');
  const {getAuth,connectAuthEmulator,signInWithEmailAndPassword}=await import('firebase/auth');
  const payload={id:'external-test',revision:0,closeConfirmed:false,payload:{title:'Teste',date:'2026-12-16',start:'',end:'',type:'',place:'',audience:'',coordinator:'',status:'Planejado',notes:'',tasks:[]}};
  const reads=['?mode=range&from=2026-12-01&to=2026-12-31&active=1','?mode=history&id=fixture-security-event','?mode=suppliers'];
  expect((await request.post('/api/calendario-eventos',{data:payload})).status()).toBe(401);
  for(const suffix of reads)expect((await request.get('/api/calendario-eventos'+suffix)).status()).toBe(401);
  for(const email of ['sector-a@example.test','sector-b@example.test','sector-suspended@example.test']){
    const app=initializeApp({projectId:'demo-emprovex-security',apiKey:'fake-api-key'},'calendar-'+email);
    try{
      const auth=getAuth(app);connectAuthEmulator(auth,'http://127.0.0.1:9099',{disableWarnings:true});
      const credential=await signInWithEmailAndPassword(auth,email,'Emprovex-Teste!2026');
      const result=await request.post('/api/calendario-eventos',{headers:{Authorization:'Bearer '+await credential.user.getIdToken()},data:payload});
      expect(result.status(),email).toBe(403);
      for(const suffix of reads)expect((await request.get('/api/calendario-eventos'+suffix,{headers:{Authorization:'Bearer '+await credential.user.getIdToken()}})).status(),email+suffix).toBe(403);
    }finally{await deleteApp(app);}
  }
});

test('consulta IAM por período preserva pendências fora da janela e não carrega arquivo histórico inteiro',async({request})=>{
  if(process.env.GOOGLE_CLOUD_PROJECT!=='demo-emprovex-security'||process.env.EMPROVEX_E2E_BASE_URL!=='http://127.0.0.1:3100')throw Error('TEST_ONLY_DEMO');
  const {initializeApp,deleteApp}=await import('firebase/app');
  const {getAuth,connectAuthEmulator,signInWithEmailAndPassword}=await import('firebase/auth');
  const app=initializeApp({projectId:'demo-emprovex-security',apiKey:'fake-api-key'},'calendar-range-prisma');
  try{
    const auth=getAuth(app);connectAuthEmulator(auth,'http://127.0.0.1:9099',{disableWarnings:true});
    const login=await signInWithEmailAndPassword(auth,'aprov1hgesm@gmail.com','Emprovex-Teste!2026');
    const headers={Authorization:'Bearer '+await login.user.getIdToken()};
    const endpoint='/api/calendario-eventos';
    const suffix=Date.now().toString();
    const base={title:'Fixture PRISMA',date:'2026-12-16',start:'',end:'',type:'',place:'',audience:'',coordinator:'',status:'Planejado',notes:'',tasks:[]};
    const task={id:'overdue',section:'Gêneros e materiais',description:'Pendência anterior',responsible:'',deadline:'2026-11-01T07:00',quantity:'',unit:'',origin:'',supplier:'',ne:'',delivery:'',status:'Pendente',review:false};
    const fixtures=[
      {id:'range-'+suffix,payload:base},
      {id:'old-active-'+suffix,payload:{...base,date:'2026-11-01',tasks:[task]}},
      {id:'future-active-'+suffix,payload:{...base,date:'2027-04-01'}},
      {id:'old-closed-'+suffix,payload:{...base,date:'2026-10-01',status:'Concluído'}},
    ];
    for(const fixture of fixtures){
      const res=await request.post(endpoint,{headers,data:{...fixture,revision:0,closeConfirmed:false}});
      expect(res.status(),await res.text()).toBe(200);
      const result=await res.json();
      expect(result.event).toMatchObject({id:fixture.id,revision:1,date:fixture.payload.date});
    }
    const load=async(active)=>{
      const res=await request.get(endpoint+'?mode=range&from=2026-12-01&to=2026-12-31&active='+active,{headers});
      expect(res.status(),await res.text()).toBe(200);
      return (await res.json()).events.map(e=>e.id);
    };
    const dates=await load(0);
    expect(dates).toContain(fixtures[0].id);
    for(const fixture of fixtures.slice(1))expect(dates).not.toContain(fixture.id);
    const dashboard=await load(1);
    for(const fixture of fixtures.slice(0,3))expect(dashboard).toContain(fixture.id);
    expect(dashboard).not.toContain(fixtures[3].id);
    const history=await request.get(endpoint+'?mode=history&id='+fixtures[0].id,{headers});
    expect(history.status()).toBe(200);
    expect((await history.json()).history).toHaveLength(1);
    for(const query of ['?mode=range&from=2026-01-01&to=2026-12-31','?mode=range&from=2026-02-30&to=2026-03-01','?mode=range&from=2026-12-01&to=2026-12-31&ug=160417','?mode=history&id=..']){
      expect((await request.get(endpoint+query,{headers})).status()).toBe(422);
    }
  }finally{await deleteApp(app);}
});
