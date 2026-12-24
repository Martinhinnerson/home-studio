// A stand-in for `codex` (test/agent-codex.test.ts), printing the shapes codex-cli 0.179 prints. Called as
//   fake-codex.ts <log> <tools> <args...>
// by a wrapper script, because the provider passes codex only a short list of environment variables. It records argv,
// working folder, stdin and environment to <log>. <tools> is what `debug prompt-input` offers: "isolated" (exec and wait
// over MCP tools, as the real one does with Home Studio's settings), "shell" (exec_command too), "skills" (lists skills).
// Without an MCP server it is a one-shot task (#431): "isolated" offers no tool ("tasktool" still offers one), and `exec`
// answers the text of answer.json beside <log>; "bad" answers wrongly until it is asked again.
// For `exec` the message chooses what happens: "hang" never answers, "crash" exits 3 without an answer, "fail" ends with
// turn.failed, "shell" reports a command it ran, "other" calls another MCP server, "propose" stores a proposal.
import { appendFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const [log, tools, ...argv] = process.argv.slice(2);
const stdin = argv[0] === 'exec' ? await Bun.stdin.text() : '';
appendFileSync(log!, JSON.stringify({ argv, cwd: process.cwd(), stdin, pid: process.pid, env: { HOME: process.env.HOME, CODEX_HOME: process.env.CODEX_HOME, HOME_STUDIO_CACHE: process.env.HOME_STUDIO_CACHE, SECRET: process.env.FAKE_SECRET ?? null } }) + '\n');
const out = (m: object) => process.stdout.write(JSON.stringify(m) + '\n');

if (argv[0] === '--version') { console.log('codex-cli 9.9.9'); process.exit(0); }
if (argv[0] === 'login') { console.log(process.env.CODEX_HOME?.includes('signed-out') ? 'Not logged in' : 'Logged in using ChatGPT'); process.exit(process.env.CODEX_HOME?.includes('signed-out') ? 1 : 0); }
if (argv[0] === 'debug' && argv[1] === 'models') {
  out({ models: [{ slug: 'gpt-test', visibility: 'list', apply_patch_tool_type: 'freeform', experimental_supported_tools: ['clock'], tool_mode: 'code_mode_only', supports_search_tool: true }, { slug: 'gpt-hidden', visibility: 'hide' }] });
  process.exit(0);
}
const task = !argv.some((a) => a.startsWith('mcp_servers.'));
if (argv[0] === 'debug' && argv[1] === 'prompt-input' && task) {
  const catalog = JSON.parse(await Bun.file(JSON.parse(argv.find((a) => a.startsWith('model_catalog_json='))!.slice('model_catalog_json='.length))).text());
  const left = [...(tools === 'tasktool' ? ['request_user_input'] : []), ...(catalog.models[0].tool_mode ? ['exec'] : []), ...(catalog.models[0].supports_search_tool ? ['tool_search'] : [])];
  out([...(left.length ? [{ type: 'additional_tools', role: 'developer', tools: left.map((name) => ({ type: 'function', name })) }] : []),
    { type: 'message', role: 'developer', content: [{ type: 'input_text', text: 'You are Codex' }] },
    { type: 'message', role: 'user', content: [{ type: 'input_text', text: argv.at(-1) }] }]);
  process.exit(0);
}
if (argv[0] === 'debug' && argv[1] === 'prompt-input') {
  const nested = ['list_mcp_resources', 'read_mcp_resource', ...(tools === 'shell' ? ['exec_command'] : [])].map((n) => `### \`${n}\`\nabout ${n}\n`).join('\n');
  out([
    { type: 'additional_tools', role: 'developer', tools: [{ type: 'namespace', name: 'functions', tools: [{ type: 'custom', name: 'exec', description: `Run JavaScript\n\n${nested}` }, { type: 'function', name: 'wait' }] }] },
    { type: 'message', role: 'developer', content: [{ type: 'input_text', text: tools === 'skills' ? '<skills_instructions>x</skills_instructions>' : 'You are Codex' }] },
  ]);
  process.exit(0);
}
if (argv[0] !== 'exec') { process.stderr.write(`fake codex: ${argv.join(' ')}\n`); process.exit(2); }

const item = (type: 'item.started' | 'item.completed', i: object) => out({ type, item: i });
out({ type: 'thread.started', thread_id: 't-1' });
out({ type: 'turn.started' });
if (stdin.includes('crash')) { process.stderr.write('something broke\n'); process.exit(3); }
if (stdin.includes('fail')) { out({ type: 'turn.failed', error: { message: 'Not logged in' } }); process.exit(1); }
item('item.completed', { id: 'i0', type: 'agent_message', text: 'Looking.' });
if (task && !stdin.includes('hang')) {
  if (stdin.includes('shell')) item('item.started', { id: 'i3', type: 'tool_call', tool: 'exec' });
  const again = stdin.includes('[Earlier in this conversation]');
  item('item.completed', { id: 'i5', type: 'agent_message', text: stdin.includes('bad') && !again ? '{}' : await Bun.file(join(dirname(log!), 'answer.json')).text() });
  out({ type: 'turn.completed', usage: { input_tokens: 10, output_tokens: 2, reasoning_output_tokens: 1 } });
  process.exit(0);
}
if (stdin.includes('hang')) await new Promise(() => setInterval(() => {}, 1000));
item('item.started', { id: 'i1', type: 'tool_call', tool: 'exec' });
item('item.started', { id: 'i2', type: 'mcp_tool_call', server: 'home-studio', tool: 'inspect', arguments: { kind: 'room' }, status: 'in_progress' });
item('item.completed', { id: 'i2', type: 'mcp_tool_call', server: 'home-studio', tool: 'inspect', arguments: { kind: 'room' }, status: 'completed' });
if (stdin.includes('shell')) item('item.started', { id: 'i3', type: 'command_execution', command: 'cat /etc/passwd', status: 'in_progress' });
if (stdin.includes('other')) item('item.started', { id: 'i3', type: 'mcp_tool_call', server: 'ha-mcp', tool: 'ha_restart', arguments: {}, status: 'in_progress' });
if (stdin.includes('propose')) {
  const conf = argv.find((a) => a.startsWith('mcp_servers.home-studio.args='))!;
  const house = join(JSON.parse(conf.slice('mcp_servers.home-studio.args='.length)).at(-1), 'house.yaml');
  const revision = new Bun.CryptoHasher('sha256').update(await Bun.file(house).bytes()).digest('base64url');
  item('item.started', { id: 'i4', type: 'mcp_tool_call', server: 'home-studio', tool: 'proposal', arguments: { action: 'create' }, status: 'in_progress' });
  const { propose } = await import('../../../src/cli/proposal-store.ts');   // only here: it loads the whole house code
  await propose(house, { title: 'Bigger cabinet', reason: 'test', ops: [{ op: 'move', id: 'cabinet', at: [2, 2] }] }, revision);
  item('item.completed', { id: 'i4', type: 'mcp_tool_call', server: 'home-studio', tool: 'proposal', arguments: { action: 'create' }, status: 'completed' });
}
item('item.completed', { id: 'i1', type: 'tool_call', tool: 'exec' });
item('item.completed', { id: 'i5', type: 'agent_message', text: stdin.includes('[Earlier in this conversation]') ? 'Hello again.' : 'Hello there.' });
out({ type: 'turn.completed', usage: { input_tokens: 120, cached_input_tokens: 100, output_tokens: 7, reasoning_output_tokens: 3 } });
