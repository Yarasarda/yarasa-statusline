// Runs a Gemini agent through the Antigravity CLI (agy) and records it so statusline.js can show it.
// Usage: node gemini-agent.js "<short name>" <output file> [--cwd <dir>] [--model <m>] [--write] -- "<prompt>"
//   A prompt of "@file" is read from that file. --write lets agy edit files (accept-edits); otherwise plan mode (read-only).
// Registry: %TEMP%/gemini-agents.json  [{id,name,pid,status,start,end,out}]
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const REG = path.join(os.tmpdir(), 'gemini-agents.json');
const args = process.argv.slice(2);
const sep = args.indexOf('--');
const head = sep >= 0 ? args.slice(0, sep) : args.slice(0, -1);
let prompt = sep >= 0 ? args.slice(sep + 1).join(' ') : args[args.length - 1];
const [name, out] = head;
const opt = k => { const i = head.indexOf(k); return i >= 0 ? head[i + 1] : undefined; };
const cwd = opt('--cwd') || process.cwd();
const model = opt('--model') || process.env.GEMINI_AGENT_MODEL || 'gemini-4-neon-high';
const write = head.includes('--write');
if (!name || !out || !prompt) { console.error('usage: gemini-agent.js "<name>" <out> [--cwd d] [--model m] [--write] -- "<prompt>"'); process.exit(2); }
if (prompt.startsWith('@')) prompt = fs.readFileSync(prompt.slice(1), 'utf8');

const id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const read = () => { try { return JSON.parse(fs.readFileSync(REG, 'utf8')); } catch { return []; } };
const update = fn => {
  // Drop finished entries after 30 min.
  const now = Date.now();
  const list = read().filter(a => a.status === 'running' || now - (a.end || a.start) < 30 * 60e3);
  fn(list);
  try { fs.writeFileSync(REG, JSON.stringify(list)); } catch {}
};

// Long prompts go through a temp file (Windows command-line length limit).
const pf = path.join(os.tmpdir(), `gemini-prompt-${id}.txt`);
fs.writeFileSync(pf, prompt);
const finalPrompt = prompt.length > 6000
  ? `Your task instructions are in this file; read it first and follow it exactly: ${pf}`
  : prompt;

const argv = ['--model', model, '--mode', write ? 'accept-edits' : 'plan', '--add-dir', cwd, '--add-dir', os.tmpdir(), '-p', finalPrompt];
if (write) argv.unshift('--dangerously-skip-permissions');
const outStream = fs.createWriteStream(out);
const child = spawn('agy', argv, { cwd, shell: false, windowsHide: true });
update(l => l.push({ id, name: `Gemini: ${name}`, pid: child.pid, status: 'running', start: Date.now(), out }));
child.stdout.pipe(outStream);
child.stderr.on('data', d => outStream.write(d));
child.on('error', e => { outStream.write(`\n[gemini-agent] failed to start: ${e.message}\n`); });
child.on('close', code => {
  update(l => { const a = l.find(x => x.id === id); if (a) { a.status = code === 0 ? 'completed' : 'failed'; a.end = Date.now(); a.code = code; } });
  try { fs.unlinkSync(pf); } catch {}
  outStream.end(() => process.exit(code ?? 1));
});
