"""Exercise the real public form pages offline; every request is intercepted."""
import json,re
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
ROOT=Path(__file__).resolve().parents[1]
HOST='https://conciergebooking.pawapp.net'
BACKEND='https://faireklbtnbcvvgiyyxd.supabase.co/functions/v1/'
UUID=re.compile(r'^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$',re.I)
def run(browser,kind,lang,width):
    ctx=browser.new_context(viewport={'width':width,'height':844},timezone_id='Asia/Kuwait',service_workers='block')
    calls=[];wa=[];copies=[];errors=[];dialogs=[];bridge_requests=[]
    slug='crm-live-booking' if kind=='booking' else 'crm-live-pet-information'
    path='/' if kind=='booking' else '/pet-information/'
    def route(r):
        q=r.request;url=q.url
        if url==HOST+path:
            r.fulfill(status=200,content_type='text/html',body=(ROOT/('index.html' if kind=='booking' else 'pet-information/index.html')).read_text());return
        if url==HOST+'/pet-information/live-bridge.js':
            bridge_requests.append(url)
            r.fulfill(content_type='application/javascript',body="export async function saveAppointmentToFirebase(p,id){console.log('QA_BRIDGE:'+JSON.stringify({p,id}));throw Error('fixture-sync-failure')}");return
        if url==BACKEND+slug:
            cors={'Access-Control-Allow-Origin':HOST,'Access-Control-Allow-Headers':'content-type','Access-Control-Allow-Methods':'POST,OPTIONS'}
            if q.method=='OPTIONS':r.fulfill(status=204,headers=cors);return
            assert q.method=='POST'
            calls.append(q.post_data_json)
            # Force a failure before retry; all request data is synthetic.
            if len(calls)==1:r.fulfill(status=503,json={'ok':False},headers=cors)
            else:r.fulfill(status=200,json={'ok':True,'case_id':999999,'duplicate':False},headers=cors)
            return
        if url.startswith('https://wa.me/'):
            wa.append(url);r.fulfill(status=200,content_type='text/html',body='<html>Intercepted WhatsApp; not sent</html>');return
        r.abort()
    ctx.route('**/*',route)
    page=ctx.new_page()
    page.on('pageerror',lambda e:errors.append(str(e)))
    page.on('dialog',lambda d:(dialogs.append(d.message),d.dismiss()))
    def console(m):
        if m.text.startswith('QA_BRIDGE:'):copies.append(json.loads(m.text[len('QA_BRIDGE:'):]))
    page.on('console',console)
    try:
        page.goto(HOST+path)
        if page.locator('html').get_attribute('lang')!=lang:
            page.locator('#langBtn' if kind=='booking' else '#switchLang').click()
        assert page.locator('html').get_attribute('lang')==lang
        submit=page.locator('#form button[type=submit]')
        submit.click()
        assert not calls and not wa,'empty form submitted'
        if kind=='booking':
            page.locator('#services .svc').first.click()
            for k,v in {'name':'QA fixture','phone':'00000000','location':'QA synthetic area','reason':'QA fixture only','breed':'QA breed','age':'2'}.items():page.locator('#'+k).fill(v)
            page.locator('#petType button').first.click()
            for key in ['friendly','vaccinated','microchipped','petId']:page.locator('#seg-'+key+' button[data-val=no]').click()
            page.locator('#date').fill(page.locator('#date').get_attribute('min'))
        else:
            for k,v in {'ownerName':'QA fixture','phone':'00000000','civilId':'000000000000','area':'QA area','address':'QA synthetic address only','petName':'QA animal','breed':'QA breed','petAge':'2','visitTime':'13:30'}.items():page.locator('#'+k).fill(v)
            for key in ['petId','micro','annual','rabies']:page.locator('input[name="'+key+'"][value=no]').check()
            page.locator('input[name=needs][value=checkup]').check()
            tomorrow=page.evaluate("()=>{let d=new Date();d.setDate(d.getDate()+1);return d.toISOString().slice(0,10)}")
            page.locator('#visitDate').fill(tomorrow)
            submit.click()
            assert not calls and not wa,'consent missing but form submitted'
            page.locator('#consent').check()
        assert page.evaluate('document.documentElement.scrollWidth<=window.innerWidth+3'),'horizontal overflow'
        with page.expect_response(lambda r:r.url==BACKEND+slug and r.request.method=='POST') as first:submit.click()
        assert first.value.status==503
        expect(submit).to_be_enabled()
        assert len(calls)==1 and not wa and not copies,'failed save must not open WhatsApp or Firebase'
        assert UUID.fullmatch(calls[0]['request_id'])
        with page.expect_response(lambda r:r.url==BACKEND+slug and r.request.method=='POST') as second:submit.click()
        assert second.value.status==200
        page.wait_for_url(re.compile(r'^https://wa\.me/'))
        assert len(calls)==2 and calls[0]==calls[1],'retry must preserve request ID and payload'
        assert len(wa)==1 and 'PAW-999999' in wa[0]
        p=calls[1]
        assert p['request_language']==lang
        if kind=='booking':
            assert p['client_phone']=='00000000' and p['client_name']=='QA fixture' and p['requested_service'] and p['pet_type']
            assert p['pet_friendly'] is False and p['has_pet_id'] is False and p['preferred_date']
        else:
            assert p['owner_name']=='QA fixture' and p['phone']=='00000000' and p['pet_name']=='QA animal'
            assert p['visit_time']=='13:30' and len(p['requested_services'])==1 and p['has_pet_id']=='no'
            assert len(bridge_requests)==1 and len(copies)==1 and copies[0]['id']==p['request_id']
            assert copies[0]['p']['phone']==p['phone'] and copies[0]['p']['dogName']==p['pet_name']
        assert not errors,errors
        print(f'PASS {kind} {lang} {width}px: required fields, save failure, retry same ID/payload, correct endpoint, no WhatsApp before save, WhatsApp after save; all network mocked',flush=True)
    finally:ctx.close()
with sync_playwright() as p:
    browser=p.chromium.launch(headless=True)
    try:
        for kind in ['booking','pet']:
            for lang,width in [('ar',390),('en',1440)]:run(browser,kind,lang,width)
    finally:browser.close()
