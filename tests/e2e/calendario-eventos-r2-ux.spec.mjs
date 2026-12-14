import {test,expect} from '@playwright/test';
import {registerEmulatedLegalAcceptance} from './emulatedLegalAcceptance.mjs';

test('R2: mês completo, seleção de dia, detalhes e navegação sem integração obsoleta',async({page},testInfo)=>{
  test.setTimeout(120000);
  if(process.env.GOOGLE_CLOUD_PROJECT!=='demo-emprovex-security'||process.env.EMPROVEX_E2E_BASE_URL!=='http://127.0.0.1:3100')throw Error('TEST_ONLY_DEMO');
  await page.setViewportSize({width:1440,height:900});
  await registerEmulatedLegalAcceptance(page.context(),{calendarFounder:true});
  let rangeReads=0;
  page.on('request',req=>{const u=new URL(req.url());if(req.method()==='GET'&&u.pathname==='/api/calendario-eventos'&&u.searchParams.get('mode')==='range')rangeReads++;});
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
  await expect(surface.getByRole('button',{name:'Novo evento'})).toBeEnabled({timeout:30000});
  await expect(surface.getByRole('button',{name:'Mês',exact:true})).toHaveAttribute('aria-pressed','true');
  await expect(page.getByTestId('nav-eleonor')).toHaveCount(0);
  await expect(page.getByTestId('nav-calendario-eventos')).toBeAttached();
  await expect(surface.getByTestId('calendar-month-summary')).toBeVisible();
  await surface.getByLabel('Data de referência').fill('2026-12-16');
  await expect(surface.getByRole('button',{name:'Novo evento'})).toBeEnabled();
  const before=rangeReads;
  const suffix=String(Date.now());
  const titles=['Almoço de teste '+suffix,'Evento sem horário '+suffix,'Evento posterior '+suffix];
  const form=page.getByRole('dialog',{name:'Cadastro de evento'});
  for(let i=0;i<titles.length;i++){
    await surface.getByRole('button',{name:'Novo evento'}).click();
    await form.getByLabel('Título').fill(titles[i]);
    await form.getByLabel('Data',{exact:true}).fill(i===2?'2026-12-22':'2026-12-16');
    if(i===0)await form.getByLabel('Início (opcional)').fill('08:30');
    if(i===1){
      await form.getByLabel('Local',{exact:true}).fill('Espaço de teste');
      await form.getByLabel('Coordenação',{exact:true}).fill('Equipe de teste');
      await form.getByText('Gêneros e materiais (0 pendentes)',{exact:true}).click();
      await form.locator('details').filter({hasText:'Gêneros e materiais'}).getByRole('button',{name:'Adicionar providência'}).click();
      await form.getByLabel('Providência / itens').fill('Preparar materiais de teste');
      await form.getByLabel('Responsável',{exact:true}).fill('Operador de teste');
    }
    await form.getByRole('button',{name:'Salvar evento'}).click();
    await expect(form).toHaveCount(0);
  }
  const month=surface.getByTestId('calendar-period-agenda');
  for(const title of titles)await expect(month).toContainText(title);
  const selected=surface.getByTestId('calendar-selected-day');
  await surface.getByTestId('calendar-day-2026-12-16').click();
  await expect(selected).toContainText(titles[0]);
  await expect(selected).toContainText(titles[1]);
  await expect(selected).not.toContainText(titles[2]);
  await page.screenshot({path:testInfo.outputPath('calendar-r2-desktop.png'),fullPage:true});
  await selected.getByRole('button',{name:new RegExp('^'+titles[1])}).click();
  const detail=form.getByTestId('calendar-event-detail');
  await expect(detail.getByRole('heading',{name:titles[1]})).toBeVisible();
  await expect(detail).toContainText('Prontidão até 08h');
  await expect(detail).toContainText('Espaço de teste');
  await expect(detail).toContainText('Equipe de teste');
  await expect(detail).toContainText('Preparar materiais de teste');
  await expect(detail).toContainText('Responsável: Operador de teste');
  await page.screenshot({path:testInfo.outputPath('calendar-r2-detail.png'),fullPage:true});
  await form.getByRole('button',{name:'Fechar',exact:true}).click();
  await surface.getByTestId('calendar-day-2026-12-22').click();
  await expect(selected).toContainText(titles[2]);
  await expect(selected).not.toContainText(titles[0]);
  expect(rangeReads).toBe(before);
  await page.setViewportSize({width:390,height:844});
  await page.reload();
  await expect(surface.getByRole('button',{name:'Lista',exact:true})).toHaveAttribute('aria-pressed','true',{timeout:30000});
  await surface.getByLabel('Data de referência').fill('2026-12-16');
  await expect(selected).toContainText(titles[1]);
  for(const title of titles)await expect(month).toContainText(title);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(391);
  await page.screenshot({path:testInfo.outputPath('calendar-r2-mobile.png'),fullPage:true});
  await selected.getByRole('button',{name:new RegExp('^'+titles[1])}).click();
  await expect(detail).toContainText('Preparar materiais de teste');
  await form.getByRole('button',{name:'Fechar',exact:true}).click();
  await page.setViewportSize({width:320,height:568});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(321);
  await page.goto('/central-empenhos?tab=integracao-chatgpt');
  await expect(page.locator('[data-nav-group="overview"] button[data-active="true"]')).toContainText('Painel',{timeout:30000});
  await expect(page.getByTestId('chatgpt-integration-surface')).toHaveCount(0);
});
