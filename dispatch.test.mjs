import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {spawnSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {pending,record} from './policy.mjs'
import {task} from './session.mjs'

test('fresh install asks before connecting and saves only explicit choices', t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'wb-test-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  const exe=path.join(dir,'WorkBuddy.exe')
  fs.writeFileSync(exe,'')
  const run=(script,...args)=>spawnSync(process.execPath,[fileURLToPath(new URL(script,import.meta.url)),...args],
    {encoding:'utf8',env:{...process.env,LOCALAPPDATA:dir}})
  const init=(...args)=>run('setup.mjs','--workspace',dir,'--exe',exe,...args)
  assert.match(run('live.mjs','create','demo').stderr,/SETUP_REQUIRED/)
  assert.equal(init('--mode','keep').status,1)
  assert.equal(init('--model','alpha').status,1)
  assert.equal(init('--model','alpha','--mode','ask').status,1)
  assert.equal(init('--model','alpha','--mode','agent','--after','3').status,1)
  assert.equal(init('--model','alpha','--mode','keep').status,0)
  assert.equal(init('--model','beta','--mode','keep').status,1)
  const config=JSON.parse(run('live.mjs','config').stdout)
  assert.deepEqual(config,{workspace:dir,exe,model:'alpha',mode:'keep'})
})

function policy(){return {model:'alpha',events:[],failures:0}}
test('keep never escalates',()=>{
  const p=policy(), c={mode:'keep'}
  for(let i=1;i<=5;i++)record(c,p,'review',String(i),'fail','wrong sum')
  assert.equal(pending(c,p),false)
  assert.throws(()=>record(c,p,'decide','5','beta','switch',true))
})
test('ask needs explicit confirmation, duplicate reviews do not count',()=>{
  const p=policy(), c={mode:'ask',after:1}
  record(c,p,'review','a','fail','bad')
  assert.throws(()=>record(c,p,'decide','a','beta','reason'))
  record(c,p,'decide','a','beta','user selected',true)
  assert.throws(()=>record(c,p,'review','a','fail','duplicate'))
  assert.equal(p.model,'beta')
  assert.equal(p.failures,0)
})
test('agent observes user threshold, resets on pass and enforces allowlist',()=>{
  const p=policy(),c={mode:'agent',after:3,allow:['beta']}
  for(const [i,r] of ['fail','pass','fail','skip','fail'].entries())
    record(c,p,'review',String(i+1),r,'evidence')
  assert.equal(pending(c,p),false)
  record(c,p,'review','6','fail','evidence')
  assert.equal(pending(c,p),true)
  assert.throws(()=>record(c,p,'decide','6','gamma','reason'))
  record(c,p,'decide','6','beta','reason')
  assert.equal(p.model,'beta')
  assert.equal(pending(c,p),false)
})

function fixture(t) {
  const args={action:'send',cwd:'workspace',id:'session',model:'alpha',message:'test',arg:'new'}
  const page={historyReady:true,totalRequests:0,requests:[]}
  const sent=[]
  const c={info:{id:args.id,space:{type:'local',cwd:args.cwd},title:'Codex-demo',state:'idle'},
    configManager:{model:'alpha',contextWindow:8192,thoughtLevel:'low'},
    requestEntries:async()=>page,getDispatchState:async()=>({decision:{kind:'ready'}}),
    sendPrompt:async payload=>sent.push(payload)}
  const api={currentId:args.id,get:async()=>c}
  globalThis.window={wb:{conversations:api}}
  t.after(()=>{delete globalThis.window})
  return {args,c,api,sent,page}
}
test('create uses chosen model and leaves optional settings alone',async t=>{
  const {args,api,c}=fixture(t)
  api.create=async opts=>{assert.equal(opts.model,'alpha');return c}
  api.rename=async()=>{}
  const result=await task({...args,action:'create',id:'Codex-测试'})
  assert.equal(result.title,'Codex-测试')
  assert.equal(result.settings.effort,'low')
  assert.equal(result.settings.window,8192)
})
test('explicit settings apply before sending',async t=>{
  const {args,c,sent}=fixture(t)
  const m=c.configManager
  m.setModel=v=>{m.model=v}
  m.setThoughtLevel=v=>{m.thoughtLevel=v}
  m.setContextWindow=v=>{m.contextWindow=v}
  const result=await task({...args,model:'beta',effort:'high',windowSize:4096})
  assert.equal(result.settings.window,4096)
  assert.equal(result.settings.effort,'high')
  assert.equal(result.settings.model,'beta')
  assert.equal(sent.length,1)
})
test('stale history, wrong project, pending decision and inactive session cannot send',async t=>{
  const {args,api,sent}=fixture(t)
  for(const change of [{arg:'old'},{cwd:'other'},{decisionRequired:true}])
    await assert.rejects(task({...args,...change}))
  api.currentId='other'
  await assert.rejects(task(args))
  assert.equal(sent.length,0)
})
test('new user input during configuration blocks send',async t=>{
  const {args,c,page,sent}=fixture(t)
  c.configManager.setModel=v=>{
    c.configManager.model=v
    page.requests.push({id:'intervention',state:'completed'})
    page.totalRequests++
  }
  await assert.rejects(task({...args,model:'beta'}),/History changed/)
  assert.equal(sent.length,0)
})
test('same session requires review and rejects repeated message',async t=>{
  const {args,page,sent}=fixture(t)
  page.requests.push({id:'a',state:'completed',userMessage:{content:[{type:'text',text:'old'}]}})
  page.totalRequests=1
  args.arg='a'
  await assert.rejects(task(args),/Review/)
  args.reviewed=true
  await assert.rejects(task({...args,message:'old'}),/Duplicate/)
  await task(args)
  assert.equal(sent.length,1)
})
