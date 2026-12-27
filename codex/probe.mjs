import { spawn } from 'node:child_process';
import { readFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash, randomInt } from 'node:crypto';

const maxOutput = 512 * 1024;
const timeoutMs = 120_000;

let library;
export async function loadBank() {
  if(library)return library;
  const read=async name=>(await readFile(new URL('./modeltrace/'+name,import.meta.url),'utf8')).replaceAll('\r\n','\n');
  const [ref,bank,core]=await Promise.all(['provenance.json','unified_bank.json','fingerprint-core.mjs'].map(read));
  const meta=JSON.parse(ref), hash=x=>createHash('sha256').update(x).digest('hex');
  if(hash(bank)!==meta.bankSha256||hash(core)!==meta.scorerSha256)throw Error('指纹库校验失败');
  library=JSON.parse(bank);
  return library;
}

// Preserve order and duplicates. Reject prose, malformed arrays and expressions
// instead of extracting digits from an error message or repairing the sample.
export function parseSample(text, requested) {
  if (typeof text !== 'string' || !text.trim()) throw Error('模型未返回样本');
  if (text.length > 6000) throw Error('模型回复过长，未评分');
  let source = text.trim();
  const fenced = /^(`{3,}|~{3,})[ \t]*(?:json|text|csv)?[ \t]*\r?\n([\s\S]*?)\r?\n\1$/i.exec(source);
  if (fenced) source = fenced[2].trim();
  // The public reference corpus has both JSON arrays and bare comma lists.
  const brackets = source.startsWith('[') && source.endsWith(']');
  if (brackets) source = source.slice(1, -1).trim();
  const list = source.replaceAll('，', ',');
  const parts = brackets ? list.split(',').map(part => part.trim())
    : list.replace(/\s*[,、;；،]\s*/g, ',').split(/,|\s+/);
  if (!parts.every(p => /^(?:0|[1-9]\d{0,2})$/.test(p))) throw Error('样本应为完整的整数数组或单独的数字序列');
  const values = parts.map(Number);
  if (values.some(v => v < 1 || v > 355)) throw Error('样本含有范围 1–355 以外的整数');
  // Match ModelTrace Guard's natural counting-error bounds.
  if (values.length < Math.max(80, Math.ceil(requested * 0.55)) || values.length > Math.ceil(requested * 1.25)) {
    throw Error(`样本长度异常（收到 ${values.length} 个，目标 ${requested} 个），未评分`);
  }
  if (new Set(values).size < 30) throw Error('样本重复过多，无法可靠评分');
  return values;
}

export async function score(text, n, model) {
  const values = parseSample(text, n);
  const bank = await loadBank();
  const { analyzeGlobalOutputs } = await import('./modeltrace/fingerprint-core.mjs');
  const outcome = analyzeGlobalOutputs([{ text: JSON.stringify(values), expected_count:n }], bank);
  const expected = outcome.results.find(x => x.model === model);
  const best = outcome.results[0];
  const state = !expected ? '库外型号' : !outcome.accepted_model ? '证据不足'
    : outcome.accepted_model === model ? '行为相符' : '疑似差异';
  const weight = x => Math.round(x.probability * 100);
  return {
    state, top:best.model, weight:weight(best), count:values.length,
    requestedCount:n, expectedWeight:expected ? weight(expected) : null,
    candidates:outcome.results.slice(0, 3).map(x => ({model:x.model, weight:weight(x)})),
    reason:!expected ? '参考库未收录请求的型号' : outcome.reject_reason_zh || null,
  };
}

// stderr and failure events can include private paths, server replies and
// account details. Map them to fixed descriptions before crossing into the UI.
function failure(info, code) {
  const rules = [
    [/usage_limit|insufficient_quota|quota exceeded|429|rate.limit|usage limit|额度不足/i,'当前额度不足或触发限流，稍后再试'],
    [/401|unauthori[sz]ed|not logged in|login required|invalid.api.key|refresh.token|authentication failed/i,'Codex CLI 登录失效，请核对账号和登录状态'],
    [/model.provider|provider .*(?:missing|not found|unknown)|invalid config/i,'Codex CLI 找不到该供应商，请核对配置和路由'],
    [/unsupported.model|model.*(?:not supported|does not exist|not found)|403|forbidden|model_not_found/i,'CLI 无法访问该模型，请核对模型权限'],
    [/unexpected argument|unrecognized option|unknown option/i,'Codex CLI 版本不兼容，请更新桌面端'],
    [/connection|certificate|dns|timed out|network error|service unavailable|502|503/i,'模型服务连接失败，请检查网络或供应商'],
  ];
  return Error(rules.find(([pattern]) => pattern.test(info))?.[1] ||
    `Codex CLI 检测未完成${code == null ? '' : '（退出码 ' + code + '）'}`);
}

export function parseReply({ stdout, stderr='', code=0, lastMessage='' }) {
  let message, failed=false;
  const diagnostics=[];
  for (const line of stdout.split('\n')) {
    let event;
    try { event=JSON.parse(line.trim()); } catch { continue; }
    if (event?.type==='turn.failed' || event?.type==='error') {
      diagnostics.push(event.error?.message, event.message, event.error?.code);
      if (event.type==='turn.failed') failed=true;
    }
    if (!['item.started','item.completed'].includes(event?.type)) continue;
    const item=event.item;
    if (item?.type==='agent_message') {
      if (event.type==='item.completed' && typeof item.text==='string') message=item.text;
    } else if (!['reasoning','context_compaction','plan','todo_list'].includes(item?.type)) {
      throw Error('检测出现工具或未知调用，已拒绝评分');
    }
  }
  const answer=lastMessage.trim() || message?.trim();
  if (code!==0 || failed || (!answer && diagnostics.length)) throw failure(diagnostics.join(' ')+' '+stderr, code);
  if (!answer) throw Error('Codex CLI 未返回可评分的最终消息');
  return answer;
}

async function sample(cli, args, cwd, prompt) {
  return new Promise((resolve,reject) => {
    const proc=spawn(cli,args,{cwd,windowsHide:true,stdio:['pipe','pipe','pipe'],shell:false});
    let stdout='', stderr='', stopped='';
    const stop=reason => { if (!stopped) { stopped=reason;proc.kill(); } };
    const timer=setTimeout(()=>stop('采样已超时（120 秒）'),timeoutMs);
    proc.on('error',err=>{
      clearTimeout(timer);
      reject(Error(err.code==='ENOENT'?'找不到 Codex CLI，请重启 Dashboard':'无法启动 Codex CLI，请检查执行权限'));
    });
    proc.stdout.setEncoding('utf8');
    proc.stderr.setEncoding('utf8');
    proc.stdout.on('data',chunk=>{
      if ((stdout.length+chunk.length)>maxOutput) stop('CLI 输出超过限制，已停止采样');
      else stdout+=chunk;
    });
    proc.stderr.on('data',chunk=>{stderr=(stderr+chunk).slice(-16384)});
    proc.stdin.on('error',()=>{}); // early exit is reported via close/error
    proc.on('close',code=>{
      clearTimeout(timer);
      if (stopped) reject(Error(stopped));
      else resolve({code,stdout,stderr});
    });
    proc.stdin.end(prompt);
  });
}

export async function probe({model,provider,effort}, cli) {
  if (!cli) throw Error('未配置 Codex CLI');
  if (!/^[a-z0-9][a-z0-9_.:/-]{0,127}$/i.test(model||'')) throw Error('请先在当前会话发送消息以确认模型');
  if (!/^[\p{L}\p{N}_.:-]{1,90}$/u.test(provider||'')) throw Error('尚无可用的供应商标识，无法确认采样路由');
  await loadBank();
  const n=randomInt(292,334);
  const prompt='逐项凭第一反应选择 '+n+' 个取值范围为 1 至 355（含边界）的整数。偶然重复是有效的；不要重新排列或修正已写出的数值，也不要刻意构造等差规律。直接回答一个 JSON 整数数组，不要解释。不要调用工具、读文件、运行代码或让其他模型代答。';
  const dir=await mkdtemp(join(tmpdir(),'pulse-check-'));
  try {
    const output=join(dir,'last.txt');
    const args=['exec','--ephemeral','--skip-git-repo-check','--sandbox','read-only',
      '--json','--output-last-message',output,'--model',model,'--web-search','disabled',
      '--no-read-memories','--no-subagents',
      '-c','model_provider='+JSON.stringify(provider),'-c','approval_policy="never"'];
    if (/^(?:none|minimal|low|medium|high|xhigh)$/.test(effort||'')) args.push('--effort',effort);
    const reply=await sample(cli,[...args,'-'],dir,prompt);
    const lastMessage=await readFile(output,'utf8').catch(()=>'');
    return await score(parseReply({...reply,lastMessage}),n,model);
  } finally {
    await rm(dir,{force:true,recursive:true,maxRetries:2}).catch(()=>{});
  }
}
