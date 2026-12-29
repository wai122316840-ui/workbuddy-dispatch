// Serialized into the verified WorkBuddy renderer. Keep all helpers inside this function.
export async function task(input) {
  const {action,cwd,id,arg,message,model,effort,windowSize,failures,decisionRequired,reviewed} = input
  const api = window.wb.conversations

  function settings(m) {
    return {model:m.model, effort:m.thoughtLevel, window:Number(m.contextWindow),
      pending:m.contextWindowPendingApply}
  }

  async function configure(conv) {
    const m = conv.configManager
    const check = r => {
      if (r?.errorCode || r?.isError) throw Error(r.message || 'Configuration rejected')
    }
    if (m.model !== model) check(await m.setModel(model))
    if (windowSize && Number(m.contextWindow) !== windowSize)
      check(await m.setContextWindow(String(windowSize)))
    if (effort && m.thoughtLevel !== effort) check(await m.setThoughtLevel(effort))
    if (m.model !== model || (effort && m.thoughtLevel !== effort) ||
        (windowSize && Number(m.contextWindow) !== windowSize))
      throw Error('Model settings not confirmed')
    return settings(m)
  }

  if (action === 'create') {
    const title = 'Codex-'+(id||'').trim().replace(/^(?:Codex\s*[-–—]\s*)+/i,'').trim()
    if (title.length <= 6 || title.length > 100 || /[\r\n]/.test(title)) throw Error('Provide title')
    const created = await api.create({cwd,title,model,kind:'task',transport:'local',
      isPlayground:false,conversationOrigin:'local'})
    if (!created?.info?.id) throw Error('Creation not confirmed. Check WorkBuddy before retry.')
    const result = {id:created.info.id,title,space:created.info.space}
    try { await api.rename(result.id,title,'local') }
    catch { result.warning='Rename not confirmed. Do not recreate.' }
    try { result.settings=await configure(created) }
    catch(e) { result.settingsError=String(e) }
    return result
  }

  const c = await api.get(id)
  if (!c || c.info.id !== id || c.info.space?.type !== 'local' ||
      c.info.space.cwd.replaceAll('\\','/').toLowerCase() !== cwd.toLowerCase())
    throw Error('Project/session mismatch')
  if (action === 'open') {
    await window.wb.navigation.goto({tab:'conversation',path:id})
    return {id,opened:true}
  }
  const page = await c.requestEntries({limit:30})
  const rows = page.requests
  const last = rows.at(-1)
  const text = m => m?.content?.filter(x=>x.type==='text').map(x=>x.text).join('\n')
  if (action === 'read') return {
    id,title:c.info.title,cwd,plan:{model,effort,windowSize,failures,decisionRequired},
    settings:settings(c.configManager),state:c.info.state,current:api.currentId===id,
    ready:page.historyReady,total:page.totalRequests,older:page.hasOlder,
    rows:rows.map(r=>({id:r.id,state:r.state,requested:r.requestedModel?.id,
      actual:r.responseModel?.id,window:r.usage?.contextWindow,
      user:text(r.userMessage),answer:text(r.assistantMessage)}))
  }

  if (!/^Codex-.+/.test(c.info.title)) throw Error('Not a Codex task')
  if (action === 'review' || action === 'decide')
    return {ok:!!last && page.historyReady && last.id===arg &&
      last.state==='completed' && c.info.state==='idle'}
  if (decisionRequired) throw Error('Decision required before sending.')
  async function requireReady() {
    if ((await c.getDispatchState()).decision.kind !== 'ready' ||
        api.currentId !== id || c.info.state !== 'idle') throw Error('Session busy or not current')
  }
  await requireReady()
  if (action === 'configure') return configure(c)
  if (action !== 'send') throw Error('Unknown action')
  function checkPage(snapshot) {
    const latest = snapshot.requests.at(-1)
    if (!snapshot.historyReady || snapshot.totalRequests !== page.totalRequests ||
        (latest?.id ?? 'new') !== arg || (latest && latest.state !== 'completed') ||
        (!latest && (snapshot.hasOlder || snapshot.totalRequests !== 0)))
      throw Error('History changed or incomplete. Review before sending.')
    if (latest && !reviewed) throw Error('Review the latest response first')
    if (snapshot.requests.some(r=>text(r.userMessage)===message)) throw Error('Duplicate message')
  }
  checkPage(page)
  const applied = await configure(c)
  await requireReady()
  checkPage(await c.requestEntries({limit:30}))
  if (api.currentId !== id || c.info.state !== 'idle') throw Error('Session changed')
  const result = await c.sendPrompt([{type:'text',text:message}],{})
  return {id,settings:applied,state:c.info.state,code:result?.code,check:'read'}
}
