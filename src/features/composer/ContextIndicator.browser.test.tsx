import { createSignal } from 'solid-js';
import { render } from 'solid-js/web';
import { afterEach, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import ContextIndicator from './ContextIndicator';
import type { ContextInfo } from '../../types';
import './Composer.css';

let dispose: (() => void) | undefined;
afterEach(() => { dispose?.(); document.body.innerHTML = ''; vi.unstubAllGlobals(); });
function mount(context: () => ContextInfo | null, sessionId?: () => string) {
  const host = document.createElement('div');
  // Keep the upward-opening popover on screen for real-browser interactions.
  host.style.cssText = 'position: fixed; bottom: 20px; right: 20px;';
  document.body.append(host);
  dispose = render(() => <ContextIndicator context={context()} sessionId={sessionId?.()} />, host);
}
const snapshot = (): ContextInfo => ({
  tokens: 5000, percent: 5, contextWindow: 100000, systemPromptTokens: 1000, toolTokens: 500,
  breakdown: {
    sections: [
      { id: 'instructions', label: 'Instructions', tokens: 1000, items: [{ label: 'Skill · browser', tokens: 300 }] },
      { id: 'definitions', label: 'Tool definitions', tokens: 500, count: 1, items: [{ label: 'read', tokens: 500 }] },
      { id: 'results', label: 'Tool results', tokens: 2000, count: 2, items: [{ label: 'bash', tokens: 2000, count: 2 }] },
      { id: 'summaries', label: 'Retained summaries', tokens: 400, count: 1, items: [{ label: 'Compaction summary', tokens: 400, count: 1 }] },
    ],
    largestContributors: [{ label: 'bash · context #4', tokens: 1500 }],
  },
  stats: { userMessages: 3, assistantMessages: 4, toolCalls: 2, totalMessages: 9,
    tokens: { input: 10000, output: 4000, cacheRead: 6000, cacheWrite: 0, total: 20000 }, cost: 0.25 },
});
async function openBreakdown() {
  await userEvent.click(page.getByRole('button', { name: 'Context window usage', exact: true }));
  await userEvent.click(page.getByRole('button', { name: 'Context usage breakdown', exact: true }));
}

it('expands category details and largest messages, with estimates distinguished from SDK totals', async () => {
  mount(snapshot);
  await openBreakdown();
  await expect.element(page.getByText('Counts may not sum to SDK usage.', { exact: false })).toBeVisible();
  await expect.element(page.getByText('Skill · browser', { exact: true })).not.toBeInTheDocument();
  await userEvent.click(page.getByRole('button', { name: /^.*Instructions/ }));
  await expect.element(page.getByText('Skill · browser', { exact: true })).toBeVisible();
  await expect.element(page.getByText('≈300', { exact: true })).toBeVisible();
  await userEvent.click(page.getByRole('button', { name: /Tool definitions/ }));
  await expect.element(page.getByText('1 active tool in current context', { exact: true })).toBeVisible();
  await userEvent.click(page.getByRole('button', { name: /Tool results/ }));
  await expect.element(page.getByText('bash · 2', { exact: true })).toBeVisible();
  await userEvent.click(page.getByRole('button', { name: /Retained summaries/ }));
  await expect.element(page.getByText('Compaction summary', { exact: true })).toBeVisible();
  await userEvent.click(page.getByRole('button', { name: /Largest messages/ }));
  await expect.element(page.getByText('bash · context #4', { exact: true })).toBeVisible();
  await userEvent.click(page.getByRole('button', { name: /Session details/ }));
  await expect.element(page.getByText('Cumulative session totals', { exact: false })).toBeVisible();
  expect(document.querySelector<HTMLElement>('.context-bar-segment')!.style.width).toBe('5%');
});

it('updates estimates without collapsing expanded categories', async () => {
  const [context, setContext] = createSignal(snapshot());
  mount(context);
  await openBreakdown();
  await userEvent.click(page.getByRole('button', { name: /Tool results/ }));
  const next = snapshot();
  next.breakdown!.sections[2].items![0].tokens = 3000;
  setContext(next);
  await expect.element(page.getByText('≈3.0k', { exact: true })).toBeVisible();
});

it('expands bash into command groups and preserves expansion across live updates', async () => {
  const value = snapshot();
  value.breakdown!.sections[2].items![0].items = [
    { label: 'npm', tokens: 1500, count: 2 },
    { label: 'rg', tokens: 500, count: 1 },
  ];
  const [context, setContext] = createSignal(value);
  mount(context);
  await openBreakdown();
  await userEvent.click(page.getByRole('button', { name: /Tool results/ }));
  await expect.element(page.getByText('npm · 2', { exact: true })).not.toBeInTheDocument();
  await userEvent.click(page.getByRole('button', { name: /bash · 2/ }));
  await expect.element(page.getByText('npm · 2', { exact: true })).toBeVisible();
  await expect.element(page.getByText('rg', { exact: true })).toBeVisible();
  await expect.element(page.getByText('Combined command output is not split.', { exact: false })).toBeVisible();
  const next = structuredClone(value);
  next.breakdown!.sections[2].items![0].items![0].tokens = 1600;
  setContext(next);
  await expect.element(page.getByText('≈1.6k', { exact: true })).toBeVisible();
  await userEvent.click(page.getByRole('button', { name: /bash · 2/ }));
  await expect.element(page.getByText('npm · 2', { exact: true })).not.toBeInTheDocument();
});

it('shows tool calls beside assistant messages and results, with independent bash groups', async () => {
  const value = snapshot();
  value.breakdown!.sections[2].items![0].items = [{ label: 'npm', tokens: 2000, count: 2 }];
  value.breakdown!.sections.splice(2, 0,
    { id: 'assistant', label: 'Assistant messages', tokens: 100, count: 1, items: [
      { label: 'Replies', tokens: 60 }, { label: 'Reasoning', tokens: 40 },
    ] },
    { id: 'calls', label: 'Tool calls', tokens: 350, count: 3, items: [
      { label: 'bash', tokens: 300, count: 2, items: [
        { label: 'npm', tokens: 200, count: 1 }, { label: 'rg', tokens: 100, count: 1 },
      ] },
      { label: 'read', tokens: 50, count: 1 },
    ] },
  );
  const [context, setContext] = createSignal(value);
  mount(context);
  await openBreakdown();
  await expect.element(page.getByRole('button', { name: /Assistant messages/ })).toBeVisible();
  await expect.element(page.getByRole('button', { name: /Tool calls/ })).toBeVisible();
  await expect.element(page.getByRole('button', { name: /Tool results/ })).toBeVisible();
  await userEvent.click(page.getByRole('button', { name: /Assistant messages/ }));
  const assistantCategory = [...document.querySelectorAll('.context-section')].find((element) => element.querySelector('button')?.textContent?.includes('Assistant messages'))!;
  expect(assistantCategory.textContent).toContain('Replies');
  expect(assistantCategory.textContent).not.toContain('Tool calls');
  await userEvent.click(page.getByRole('button', { name: /Tool calls/ }));
  await expect.element(page.getByText('3 tool calls in current context', { exact: true })).toBeVisible();
  await expect.element(page.getByText('Tool names and arguments only.', { exact: false })).toBeVisible();
  await userEvent.click(page.getByRole('button', { name: /bash · 2/ }));
  await expect.element(page.getByText('npm', { exact: true })).toBeVisible();
  await expect.element(page.getByText('Entire call arguments are assigned', { exact: false })).toBeVisible();
  const next = structuredClone(value);
  next.breakdown!.sections.find((entry) => entry.id === 'calls')!.items![0].items![0].tokens = 210;
  setContext(next);
  await expect.element(page.getByText('≈210', { exact: true })).toBeVisible();
  await userEvent.click(page.getByRole('button', { name: /Tool results/ }));
  const bashButtons = [...document.querySelectorAll('button.context-section-toggle')].filter((button) => button.textContent?.includes('bash · 2'));
  expect(bashButtons.map((button) => button.getAttribute('aria-expanded'))).toEqual(['true', 'false']);
});

it('keeps estimates available after compaction while aggregate usage is unknown', async () => {
  const context = { ...snapshot(), tokens: null, percent: null };
  mount(() => context);
  await openBreakdown();
  await expect.element(page.getByText('— / 100.0k', { exact: true })).toBeVisible();
  await userEvent.click(page.getByRole('button', { name: /Retained summaries/ }));
  await expect.element(page.getByText('Compaction summary', { exact: true })).toBeVisible();
  await expect.element(page.getByText('Free space', { exact: true })).not.toBeInTheDocument();
});

it('supports older snapshots and closes on an outside click', async () => {
  const context = snapshot();
  delete context.breakdown;
  mount(() => context);
  await openBreakdown();
  await expect.element(page.getByText('System prompt', { exact: true })).toBeVisible();
  document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
  await expect.element(page.getByText('System prompt', { exact: true })).not.toBeInTheDocument();
});

it('handles missing and unknown usage without invalid percentages', async () => {
  const [context, setContext] = createSignal<ContextInfo | null>(null);
  mount(context);
  await expect.element(page.getByRole('button', { name: 'Context window usage', exact: true })).not.toBeInTheDocument();
  setContext({ ...snapshot(), tokens: null, percent: null, breakdown: undefined });
  await userEvent.click(page.getByRole('button', { name: 'Context window usage', exact: true }));
  await expect.element(page.getByText('Usage is recalculated after the next response.', { exact: true })).toBeVisible();
  expect(document.querySelector('.context-popover')!.textContent).not.toMatch(/NaN|Infinity/);
});

it('loads context details only when opened and caches them for the current summary', async () => {
  const summary = snapshot();
  delete summary.breakdown;
  delete summary.stats;
  let finish!: (response: Response) => void;
  const request = vi.fn((_input: RequestInfo | URL) => new Promise<Response>(resolve => { finish = resolve; }));
  vi.stubGlobal('fetch', request);
  mount(() => summary, () => 'lazy-context');
  expect(request).not.toHaveBeenCalled();
  await userEvent.click(page.getByRole('button', { name: 'Context window usage', exact: true }));
  await expect.element(page.getByText('Loading context details…', { exact: true })).toBeVisible();
  expect(request).toHaveBeenCalledOnce();
  expect(String(request.mock.calls[0][0])).toContain('/api/sessions/lazy-context/context');
  finish(Response.json({ context: snapshot() }));
  await expect.element(page.getByText('Loading context details…', { exact: true })).not.toBeInTheDocument();
  await userEvent.click(page.getByRole('button', { name: 'Context usage breakdown', exact: true }));
  await userEvent.click(page.getByRole('button', { name: /^.*Instructions/ }));
  await expect.element(page.getByText('Skill · browser', { exact: true })).toBeVisible();
  await userEvent.click(page.getByRole('button', { name: 'Context window usage', exact: true }));
  await userEvent.click(page.getByRole('button', { name: 'Context window usage', exact: true }));
  expect(request).toHaveBeenCalledOnce();
});

it('ignores stale context details after a session switch and supports retry', async () => {
  const summary = snapshot(); delete summary.breakdown; delete summary.stats;
  let finishOld!: (response: Response) => void;
  const request = vi.fn((input: RequestInfo | URL) => String(input).includes('/old/')
    ? new Promise<Response>(resolve => { finishOld = resolve; })
    : Promise.resolve(Response.json({ error: 'Temporarily unavailable' }, { status: 500 })));
  vi.stubGlobal('fetch', request);
  const [id, setId] = createSignal('old');
  mount(() => summary, id);
  await userEvent.click(page.getByRole('button', { name: 'Context window usage', exact: true }));
  setId('new');
  await expect.element(page.getByText('Could not load context details.', { exact: false })).toBeVisible();
  const old = snapshot(); old.breakdown!.sections[0].label = 'Stale instructions';
  finishOld(Response.json({ context: old }));
  request.mockImplementation(() => Promise.resolve(Response.json({ context: snapshot() })));
  await userEvent.click(page.getByRole('button', { name: 'Retry', exact: true }));
  await userEvent.click(page.getByRole('button', { name: 'Context usage breakdown', exact: true }));
  await expect.element(page.getByRole('button', { name: /^.*Instructions/ })).toBeVisible();
  await expect.element(page.getByText('Stale instructions', { exact: true })).not.toBeInTheDocument();
});
