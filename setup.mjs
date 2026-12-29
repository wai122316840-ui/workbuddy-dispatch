import fs from 'node:fs'
import {parseArgs} from 'node:util'
import {configPath, questions, save, validate} from './policy.mjs'

const options = Object.fromEntries(['model','workspace','exe','mode','after','allow','window','effort']
  .map(k=>[k,{type:'string'}]))
options.replace = {type:'boolean'}
try {
  const {values:v} = parseArgs({options})
  if (!Object.keys(v).length) {
    console.log(JSON.stringify({configured:fs.existsSync(configPath),questions,configPath},null,2))
  } else {
    if (fs.existsSync(configPath) && !v.replace) throw Error('已配置。用户明确要求重设时提供完整选项和 --replace')
    const {replace,...c} = v
    if (c.after !== undefined) c.after=Number(c.after)
    if (c.window !== undefined) c.window=Number(c.window)
    if (c.allow !== undefined) c.allow=c.allow.split(',').map(x=>x.trim())
    if (c.mode === 'keep' && c.after !== undefined || c.mode !== 'agent' && c.allow !== undefined)
      throw Error('keep 无需指定次数，仅 agent 接受候选列表')
    save(configPath,validate(c))
    console.log('已保存到 '+configPath)
  }
} catch(e) {
  console.error(e.message+'\n'+questions.join('\n'))
  process.exitCode=1
}
