import fs from 'node:fs'
import {execFileSync} from 'node:child_process'
import os from 'node:os'
import path from 'node:path'
import {pathToFileURL} from 'node:url'
import {configPath,home,questions,validate,save,record,pending,checkModel} from './policy.mjs'
import {task} from './session.mjs'

async function endpoint(config) {
  const port=Number(fs.readFileSync(path.join(os.homedir(),'.workbuddy/app/session/DevToolsActivePort'),'utf8').split(/\r?\n/)[0])
  if(!Number.isInteger(port)||port<1024||port>65535)throw Error('Invalid debug port')
  const probe="$ErrorActionPreference='Stop';$l=Get-NetTCPConnection -State Listen -LocalPort "+port+";if(@($l).Count -ne 1 -or $l.LocalAddress -ne '127.0.0.1'){throw 'Not loopback'};[Console]::OutputEncoding=[Text.Encoding]::UTF8;(Get-Process -Id $l.OwningProcess).Path"
  const exe=execFileSync(path.join(process.env.SystemRoot,'System32/WindowsPowerShell/v1.0/powershell.exe'),['-NoProfile','-NonInteractive','-Command',probe],{encoding:'utf8',windowsHide:true,timeout:12000}).trim().replaceAll('\\','/')
  const rel=path.relative(path.dirname(config.exe),exe).replaceAll('\\','/')
  if(!/^versions\/\d+(?:\.\d+)+\/WorkBuddy-app\.exe$/i.test(rel))throw Error('Wrong listener')
  const expected=pathToFileURL(path.join(path.dirname(exe),'resources/app.asar/renderer/index.html')).href
  const targets=(await (await fetch('http://127.0.0.1:'+port+'/json/list',{redirect:'error',signal:AbortSignal.timeout(4000)})).json()).filter(x=>x.type==='page'&&x.url.split('?')[0]===expected)
  if(targets.length!==1)throw Error('WorkBuddy target missing')
  const url=new URL(targets[0].webSocketDebuggerUrl)
  if(url.protocol!=='ws:'||url.host!=='127.0.0.1:'+port)throw Error('Unexpected endpoint')
  return url
}

function invoke(url,params) {
  const input='return await ('+task.toString()+')('+JSON.stringify(params)+')'
  const expression='(async()=>{try{'+input+'}catch(err){return {failure:String(err.message).slice(0,140)}}})()'
  return new Promise((resolve,reject)=>{
    const socket=new WebSocket(url)
    const timer=setTimeout(()=>{reject(Error('Timeout. Read before retry.'));socket.close()},90000)
    socket.onopen=()=>socket.send(JSON.stringify({id:1,method:'Runtime.evaluate',
      params:{expression,awaitPromise:true,returnByValue:true}}))
    socket.onclose=()=>{clearTimeout(timer);reject(Error('Disconnected. Read before retry.'))}
    socket.onerror=()=>{clearTimeout(timer);reject(Error('WebSocket failed'))}
    socket.onmessage=e=>{
      try {
        const r=JSON.parse(e.data)
        if(r.id!==1)return
        const value=r.result?.result?.value
        if(!value || value.failure || r.error || r.result?.exceptionDetails)
          throw Error(value?.failure || 'Client API unavailable')
        resolve(value)
      } catch(err) {reject(err)}
      clearTimeout(timer)
      socket.close()
    }
  })
}

async function main() {
  const [action,id,arg,file,...why]=process.argv.slice(2)
  if (!fs.existsSync(configPath)) throw Error('SETUP_REQUIRED\n'+questions.join('\n'))
  const c=validate(JSON.parse(fs.readFileSync(configPath,'utf8')))
  if (action==='config') return c
  if (action==='doctor') {
    await endpoint(c)
    return {connected:true,workspace:c.workspace,model:c.model,mode:c.mode}
  }
  if(!['create','read','open','send','review','decide','configure'].includes(action))
    throw Error('See SKILL.md for commands')
  if(action!=='create' && !/^[a-f0-9-]{36}$/.test(id||''))throw Error('Invalid id')
  const cwd=fs.realpathSync.native(c.workspace).replaceAll('\\','/')
  const message=action==='send'?fs.readFileSync(file,'utf8').trim():''
  if(action==='send' && (!message||message.length>24000))throw Error('Invalid message')
  const store=path.join(home,action==='create'?'create.json':'reviews-'+id+'.json')
  const lock=store+'.lock'
  const mutate=action!=='read'
  if(mutate)fs.closeSync(fs.openSync(lock,'wx'))
  try {
    const p=fs.existsSync(store)?JSON.parse(fs.readFileSync(store,'utf8')):
      {model:c.model,failures:0,events:[]}
    if (p.profile && p.profile !== JSON.stringify(c)) throw Error('Configuration changed. Start a new task or restore its original settings.')
    p.profile=JSON.stringify(c)
    const model=checkModel(p.model)
    const reviewed=p.events.some(e=>e.kind==='review' && e.request===arg)
    const result=await invoke(await endpoint(c),{action,cwd,id,arg,message,model,
      effort:model===c.model?c.effort:undefined,windowSize:model===c.model?c.window:undefined,
      failures:p.failures,decisionRequired:pending(c,p),reviewed})
    if(action!=='review' && action!=='decide') return result
    if(!result.ok)throw Error('Read latest completed response before review')
    const confirmed=why[0]==='--confirmed'
    const summary=record(c,p,action,arg,file,why.slice(confirmed?1:0).join(' '),confirmed)
    save(store,p)
    return summary
  } finally {
    if(mutate)fs.unlinkSync(lock)
  }
}
try {console.log(JSON.stringify(await main()))}
catch(e) {console.error(e.message);process.exitCode=1}
