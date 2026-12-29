import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { randomUUID } from 'node:crypto'

export const home = path.join(process.env.LOCALAPPDATA || os.homedir(), 'workbuddy-dispatch')
export const configPath = path.join(home, 'config.json')
export const questions = [
  '要用哪个 WorkBuddy 模型作为默认模型？请给出可用模型 ID。思考档和上下文可留空沿用客户端设置。',
  '验收失败后，保持模型不变 (keep)、先问你 (ask)，还是授权 Agent 判断 (agent)？',
  '如果选 ask 或 agent，连续失败几次后触发？如选 agent，请列出允许切换的模型 ID。',
  '请确认共享工作目录和 WorkBuddy.exe 的绝对路径。'
]

export function checkModel(id) {
  if (typeof id !== 'string' || !/^[\w][\w.:/-]{0,149}$/.test(id) || id === 'keep')
    throw Error('需要有效的模型 ID')
  return id
}

export function validate(c) {
  checkModel(c.model)
  if (!['keep','ask','agent'].includes(c.mode)) throw Error('请选择 keep、ask 或 agent')
  if (c.mode !== 'keep' && (!Number.isSafeInteger(c.after) || c.after < 1))
    throw Error('请指定连续失败次数（正整数）')
  if (c.mode === 'agent') {
    if (!Array.isArray(c.allow) || !c.allow.length) throw Error('需要用户授权的候选模型')
    c.allow.forEach(checkModel)
  }
  if (c.effort !== undefined && !/^[a-z0-9_-]+$/i.test(c.effort)) throw Error('思考档无效')
  if (c.window !== undefined && (!Number.isSafeInteger(c.window) || c.window < 1))
    throw Error('上下文必须是正整数')
  for (const key of ['workspace','exe']) {
    const p = c[key]
    if (!p || !path.isAbsolute(p) || p.startsWith('\\\\') ||
        fs.realpathSync.native(p).toLowerCase() !== path.resolve(p).toLowerCase())
      throw Error('请指定已存在的本地真实路径 '+key)
  }
  if (!fs.statSync(c.workspace).isDirectory() || path.resolve(c.workspace) === path.parse(c.workspace).root ||
      !fs.statSync(c.exe).isFile() || path.basename(c.exe).toLowerCase() !== 'workbuddy.exe')
    throw Error('请检查共享目录和 WorkBuddy.exe')
  return c
}

export function save(file, data) {
  fs.mkdirSync(path.dirname(file), {recursive:true})
  const tmp = file+'.'+randomUUID()+'.tmp'
  fs.writeFileSync(tmp, JSON.stringify(data,null,2), {flag:'wx'})
  fs.renameSync(tmp,file)
}

export function pending(c,p) {
  return c.mode !== 'keep' && p.failures >= c.after
}

export function record(c,p,action,request,result,reason,confirmed=false) {
  if (!request || !reason?.trim()) throw Error('需要已完成请求的 ID 与验收或决策依据')
  if (action === 'review') {
    if (pending(c,p) || !['pass','fail','skip'].includes(result) ||
        p.events.some(e=>e.kind==='review' && e.request===request))
      throw Error('重复验收、结果无效或需要先决策')
    if (result !== 'skip') p.failures = result === 'pass' ? 0 : p.failures+1
  } else if (action === 'decide') {
    if (!pending(c,p))
      throw Error('没有匹配的待处理决策')
    if (c.mode === 'ask' && !confirmed) throw Error('先征得用户本次明确选择，再加 --confirmed')
    if (result !== 'keep') {
      if (c.mode === 'agent' && !c.allow.includes(result)) throw Error('不在授权模型列表中')
      p.model = checkModel(result)
    }
    p.failures = 0
  } else throw Error('无效操作')
  p.events.push({kind:action,request,result,reason,time:new Date().toISOString()})
  return {model:p.model,failures:p.failures,decisionRequired:pending(c,p)}
}
