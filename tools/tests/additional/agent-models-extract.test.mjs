// EXTRACT, the script of the agent-models message viewer that reads a session log. The mod's own tests cannot start a process and this
// file cannot import a `.ts` module, so the script is cut out of the source: a String.raw template with no substitution is its own text.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { ownedDir } from '../../lib/owned.mjs';

const SOURCE = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../../plugins/agent-models/hooks/prompts.ts');
const SID = '0f0e0d0c-aaaa-4bbb-8ccc-123456789abc';

// The rows as Claude Code writes them; the values are made up.
const base = { cwd: '/work', sessionId: SID, isSidechain: false, userType: 'external', version: '2.1.322', timestamp: '2026-11-11T08:00:00.000Z' };
const typed = (content, over = {}) => ({ ...base, type: 'user', origin: { kind: 'human' }, promptSource: 'user', message: { role: 'user', content }, uuid: 'u', ...over });
const queued = (prompt, over = {}, attachment = {}) => ({ ...base, type: 'attachment', uuid: 'q', attachment: { type: 'queued_command', commandMode: 'prompt', origin: { kind: 'human' }, prompt, ...attachment }, ...over });
const own = { kind: 'plugin', name: 'agent-models' };
const image = { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } };

// Rerun when EXTRACT in hooks/prompts.ts changes, or when a new Claude Code version writes other log rows.
test('the message viewer lists what the person typed, queued or sent with Apply in this session, in order, and nothing else', t => {
  const extract = /export const EXTRACT = String\.raw`([^`]+)`/.exec(fs.readFileSync(SOURCE, 'utf8'))?.[1];
  assert.ok(extract, 'EXTRACT was not found in hooks/prompts.ts');
  const rows = [
    typed('first typed'),
    { ...base, type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'an answer that says "human"' }] } },
    typed([{ type: 'tool_result', tool_use_id: 't', content: 'a tool result with a human origin' }]),
    queued('queued while the turn ran'),
    typed('a compaction summary', { isCompactSummary: true }),
    typed('a meta row', { isMeta: true }),
    typed('a sidechain row', { isSidechain: true }),
    typed('no origin, human elsewhere', { origin: undefined, turnOrigin: 'human' }),
    typed('a task notification', { origin: { kind: 'task-notification' }, turnOrigin: 'human' }),
    typed('from another session', { origin: { kind: 'peer' }, turnOrigin: 'human' }),
    typed('from another plugin', { origin: { kind: 'plugin', name: 'other-plugin' }, turnOrigin: 'agent-models' }),
    typed('a note sent with Apply', { origin: own }),
    typed('a meta row of this mod', { origin: own, isMeta: true }),
    queued('a queued bash line', {}, { commandMode: 'bash' }),
    queued('a queued message of a peer', {}, { origin: { kind: 'peer' }, source: 'human' }),
    queued('a queued sidechain prompt', { isSidechain: true }),
    '{"type":"user","origin":{"kind":"human"},"message":{"content":"a broken line"',
    typed([{ type: 'text', text: 'look at this' }, image, { type: 'text', text: 'and at that' }]),
    queued('last queued'),
  ].map(row => (typeof row === 'string' ? row : JSON.stringify(row)));
  const config = ownedDir(t, 'extract');
  const folder = path.join(config, 'projects', '-work');
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, `${SID}.jsonl`), `${rows.join('\n')}\n${JSON.stringify(typed('half written')).slice(0, 60)}`);
  fs.writeFileSync(path.join(folder, '11111111-aaaa-4bbb-8ccc-123456789abc.jsonl'), `${JSON.stringify(typed('from the log of another session'))}\n`);

  const r = spawnSync(process.execPath, ['-e', extract, '--', SID], { env: { PATH: process.env.PATH, HOME: config, CLAUDE_CONFIG_DIR: config }, encoding: 'utf8', timeout: 60_000 });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout), ['first typed', 'queued while the turn ran', 'a note sent with Apply', 'look at this\nand at that', 'last queued']);
});
