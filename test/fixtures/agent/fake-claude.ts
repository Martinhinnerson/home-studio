// A stand-in for `claude -p --output-format stream-json` (test/agent.test.ts): records its argv, working folder and
// stdin to $FAKE_CLAUDE_LOG and prints the event shapes Claude Code 2.1 prints. The message chooses what happens:
//   "hang" never answers (to test Stop and timeouts), "error" ends with an error result, "crash" exits 3 without one,
//   "propose" stores a proposal in the MCP folder the way the proposal tool would.
// Without --mcp-config it is a one-shot task (#418): the answer is $FAKE_CLAUDE_ANSWER; "bad" answers wrongly until
// resumed, "offers-a-tool" lists one at start.
import { readFileSync, appendFileSync } from 'node:fs';
import { join } from 'node:path';

const argv = process.argv.slice(2);
const stdin = await Bun.stdin.text();
if (process.env.FAKE_CLAUDE_LOG) appendFileSync(process.env.FAKE_CLAUDE_LOG, JSON.stringify({ argv, cwd: process.cwd(), stdin, pid: process.pid, cache: process.env.HOME_STUDIO_CACHE, claudecode: process.env.CLAUDECODE ?? null }) + '\n');
if (argv[0] === '--version') { console.log('9.9.9 (Fake Claude)'); process.exit(0); }

const resume = argv.includes('--resume') ? argv[argv.indexOf('--resume') + 1] : undefined;
const session = resume ?? 'fake-session-1';
const out = (m: object) => process.stdout.write(JSON.stringify({ ...m, session_id: session }) + '\n');
const delta = (text: string) => out({ type: 'stream_event', parent_tool_use_id: null, event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } } });

const task = !argv.includes('--mcp-config');
out({ type: 'system', subtype: 'init', tools: task ? (stdin.includes('offers-a-tool') ? ['Bash'] : []) : ['mcp__home-studio__inspect'] });
if (task && !stdin.includes('crash') && !stdin.includes('hang') && !stdin.includes('error')) {
  if (stdin.includes('offers-a-tool')) await new Promise(() => setInterval(() => {}, 1000));
  out({ type: 'result', subtype: 'success', is_error: false, result: stdin.includes('bad') && !resume ? 'Here you go: {}' : process.env.FAKE_CLAUDE_ANSWER ?? '{}', total_cost_usd: 0.5, usage: { input_tokens: 10, output_tokens: 3 } });
  process.exit(0);
}
if (stdin.includes('crash')) { process.stderr.write('something broke\n'); process.exit(3); }
if (stdin.includes('hang')) { delta('Thinking'); await new Promise(() => setInterval(() => {}, 1000)); }
if (stdin.includes('error')) { out({ type: 'result', subtype: 'success', is_error: true, result: 'Not logged in' }); process.exit(1); }

delta('Hello'); delta(resume ? ' again' : ' there');
out({ type: 'stream_event', parent_tool_use_id: null, event: { type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: '{}' } } });
out({ type: 'assistant', parent_tool_use_id: null, message: { content: [{ type: 'tool_use', id: 't1', name: 'mcp__home-studio__inspect', input: { kind: 'room' } }] } });
out({ type: 'assistant', parent_tool_use_id: null, message: { content: [{ type: 'tool_use', id: 't1', name: 'mcp__home-studio__inspect', input: { kind: 'room' } }] } });   // repeated: one event
if (stdin.includes('propose')) {
  const config = JSON.parse(readFileSync(argv[argv.indexOf('--mcp-config') + 1]!, 'utf8'));
  const house = join(config.mcpServers['home-studio'].args.at(-1), 'house.yaml');
  const text = readFileSync(house);
  const revision = new Bun.CryptoHasher('sha256').update(text).digest('base64url');
  const { propose } = await import('../../../src/cli/proposal-store.ts');   // only here: it loads the whole house code
  await propose(house, { title: 'Bigger cabinet', reason: 'test', ops: [{ op: 'move', id: 'cabinet', at: [2, 2] }] }, revision);
}
out({ type: 'user', parent_tool_use_id: null, message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: 'ok' }] } });
out({ type: 'assistant', parent_tool_use_id: null, message: { content: [{ type: 'text', text: 'Hello there' }] } });   // text again: not repeated
delta('.');
out({ type: 'result', subtype: 'success', is_error: false, result: 'Hello there.', total_cost_usd: 0.0012, usage: { input_tokens: 4, cache_creation_input_tokens: 10, cache_read_input_tokens: 100, output_tokens: 7 } });
