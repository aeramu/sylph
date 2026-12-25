import { createSignal } from 'solid-js';
import { render } from 'solid-js/web';
import { afterEach, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import type { ThinkingLevel, PermissionMode } from '../../types';
import Composer from './Composer';
import SessionBar from '../chat/components/SessionBar';
import '../../index.css';
import '../chat/ChatInterface.css';

let dispose: (() => void) | undefined;
afterEach(() => { dispose?.(); document.body.replaceChildren(); });
const button = (name: string | RegExp) => page.getByRole('button', { name });
const el = (selector: string) => document.querySelector<HTMLElement>(selector)!;
async function mount(width: number, processing = false, resting = false) {
  await page.viewport(width, 740);
  const [thinking, setThinking] = createSignal<ThinkingLevel>('medium');
  const [mode, setMode] = createSignal<PermissionMode>('relaxed');
  const [model, setModel] = createSignal('cx/long');
  const context = { tokens: 1000, contextWindow: 2000, percent: 50, systemPromptTokens: 100, toolTokens: 200 };
  const folder = vi.fn();
  dispose = render(() => <div class="chat-layout"><div class="chat-container">
    <SessionBar contextInfo={context} binding={{ cwd: '', workspaceKind: 'scratch' }} diff={{ files: [], added: 0, deleted: 0 }}
      canAddFolder onAddFolder={folder} onRemove={() => {}} onRestore={() => {}} onOpenChanges={() => {}}/>
    <div class="input-wrapper"><Composer isConnected isProcessing={processing} disabled={false} commands={[]} draftKey="test" draftText="" onDraftChange={() => {}}
      models={[{ value: 'cx/long', provider: 'cx', label: 'Extremely long model name for mobile' }, { value: 'cx/fast', provider: 'cx', label: 'Fast' },
        ...Array.from({ length: 20 }, (_, i) => ({ value: `cx/${i}`, label: `Model ${i}`, provider: 'cx' }))]}
      selectedModel={model()} onSelectModel={setModel} selectedThinkingLevel={thinking()} onSelectThinkingLevel={setThinking}
      thinkingLevels={[{ value: 'medium', label: 'Medium' }, { value: 'high', label: 'High' }]}
      permissionMode={mode()} onSelectPermissionMode={setMode} contextInfo={context} reviewComments={[]}
      onRemoveReviewComment={() => {}} onAddFolder={folder} onSubmit={() => {}} onStop={() => {}}/>
    <div class="ext-status-entries">Extension status</div>
  </div></div></div>, document.body);
  if (!resting) el('.input-field').focus();
  return { folder };
}

it.each([320, 390])('keeps effort, steer and stop visible on one line at %ipx', async width => {
  await mount(width, true);
  const field = page.getByPlaceholder('Steer the agent…');
  await userEvent.fill(field, 'One\nTwo\nThree');
  expect(el('.input-field').clientHeight).toBeGreaterThan(70);
  expect(el('.input-toolbar').clientHeight).toBe(44);
  expect(el('.mobile-effort').textContent).toBe('Medium');
  expect(el('.mobile-effort').getBoundingClientRect().right).toBeLessThan(el('.send-button').getBoundingClientRect().left);
  expect(el('.stop-button').getBoundingClientRect().right).toBeLessThanOrEqual(width);
  expect(el('.mobile-model-name').clientWidth).toBeGreaterThan(20);
  expect(el('.composer-session-bar .context-ring-btn')).toBeTruthy();
  expect(el('.input-area .context-ring-btn')).toBeNull();
  await userEvent.click(button('Context window usage'));
  const popover = el('.context-popover').getBoundingClientRect();
  expect(popover.left).toBeGreaterThanOrEqual(0);
  expect(popover.top).toBeGreaterThanOrEqual(el('.composer-session-bar').getBoundingClientRect().bottom);
  expect(popover.bottom).toBeLessThanOrEqual(window.innerHeight);
  el('.input-field').focus();
  await userEvent.click(button(/Agent settings:/));
  await expect.element(button(/^Permissions/)).toBeDisabled();
  const menu = el('.mobile-agent-popover').getBoundingClientRect();
  expect(menu.height).toBeLessThan(250);
  expect(menu.bottom).toBeLessThan(el('.mobile-agent-trigger').getBoundingClientRect().top);
  expect(menu.left).toBeGreaterThan(0);
  expect(menu.right).toBeLessThan(width);
  expect(getComputedStyle(el('.ext-status-entries')).display).toBe('none');
  expect(el('.agent-pop-thinking input[type=range]')).toBeTruthy();
  expect(el('.thinking-slider-track').clientHeight).toBe(12);
  expect(el('.mobile-agent-popover header')).toBeNull();
  const jump = document.createElement('button');
  jump.className = 'jump-to-latest';
  jump.textContent = 'Jump to latest';
  jump.style.cssText = `position:absolute; top:${menu.top + 12}px; left:${menu.left + 12}px; bottom:auto; transform:none;`;
  el('.chat-container').append(jump);
  const overlap = jump.getBoundingClientRect();
  expect(el('.mobile-agent-popover').contains(document.elementFromPoint(overlap.left + 4, overlap.top + 4))).toBe(true);
  jump.remove();
  const bar = getComputedStyle(el('.composer-session-bar'));
  expect(bar.borderTopWidth).toBe('1px');
  expect(bar.backgroundColor).not.toBe('rgba(0, 0, 0, 0)');
});

it('selects effort, permission and a searchable model and preserves desktop controls on resize', async () => {
  const { folder } = await mount(390);
  el('.input-field').focus();
  await userEvent.click(button(/Agent settings:/));
  const slider = page.getByRole('slider', { name: 'Thinking level' });
  await expect.element(slider).toHaveAttribute('aria-valuetext', 'Medium');
  el('.agent-pop-thinking input').focus();
  await userEvent.keyboard('{ArrowRight}');
  await expect.element(slider).toHaveAttribute('aria-valuetext', 'High');
  expect(el('.mobile-effort').textContent).toBe('High');
  expect(el('.mobile-agent-popover [aria-pressed]')).toBeNull();
  await userEvent.click(button(/^Permissions/));
  await userEvent.click(button(/Read only/));
  await userEvent.click(button(/^Model /));
  expect(document.activeElement).not.toBe(el('input[type=search]'));
  expect(el('.mobile-agent-popover').getBoundingClientRect().height).toBeLessThanOrEqual(300);
  expect(el('.agent-pop-models').scrollHeight).toBeGreaterThan(el('.agent-pop-models').clientHeight);
  await userEvent.fill(page.getByRole('searchbox'), 'fast');
  await userEvent.click(button(/Fast/));
  expect(el('.mobile-agent-popover')).toBeNull();
  el('.input-field').focus();
  await expect.element(button(/Agent settings: Fast, thinking High, Read only/)).toBeVisible();
  await userEvent.click(button('Add attachments'));
  const picker = vi.spyOn(el('input[type=file]'), 'click').mockImplementation(() => {});
  expect(document.querySelectorAll('.agent-pop-row svg')).toHaveLength(2);
  await userEvent.click(button('Attach photo or file'));
  expect(picker).toHaveBeenCalledOnce();
  picker.mockRestore();
  await userEvent.click(button('Add attachments'));
  await userEvent.click(button('Add workspace folder'));
  expect(folder).toHaveBeenCalledOnce();
  await page.viewport(1024, 740);
  await expect.poll(() => !!el('.input-toolbar .context-ring-btn')).toBe(true);
  expect(el('.mobile-agent-trigger')).toBeNull();
  expect(el('.thinking-selector')).toBeTruthy();
  expect(getComputedStyle(el('.ext-status-entries')).display).toBe('flex');
  expect(el('.permission-mode-trigger')).toBeTruthy();
});

it('previews fractional drag positions, snaps on release and dismisses without a backdrop', async () => {
  await mount(390);
  await userEvent.click(button(/Agent settings:/));
  const layout = el('.chat-layout');
  for (const height of [390, 740]) {
    layout.style.height = `${height}px`;
    await expect.poll(() => el('.input-area').getBoundingClientRect().top - el('.mobile-agent-popover').getBoundingClientRect().bottom).toBeCloseTo(7, 0);
  }
  const range = el('.agent-pop-thinking input') as HTMLInputElement;
  expect(range.step).toBe('any');
  range.value = '0.65';
  range.dispatchEvent(new Event('input', { bubbles: true }));
  expect(el('.thinking-slider-thumb').style.left).toBe('65%');
  expect(range.getAttribute('aria-valuetext')).toBe('High');
  expect(el('.mobile-effort').textContent).toBe('Medium');
  range.dispatchEvent(new Event('change', { bubbles: true }));
  expect(el('.thinking-slider-thumb').style.left).toBe('100%');
  expect(el('.mobile-effort').textContent).toBe('High');
  await userEvent.click(page.getByPlaceholder('Message Sylph…'));
  expect(el('.mobile-agent-popover')).toBeNull();
  await userEvent.click(button('Add attachments'));
  expect(el('.mobile-agent-popover').getBoundingClientRect().bottom).toBeLessThan(el('.input-toolbar-btn').getBoundingClientRect().top);
  await userEvent.keyboard('{Escape}');
  expect(el('.mobile-agent-popover')).toBeNull();
});

it('positions the empty mobile field before native focus on each tap', async () => {
  await mount(390, false, true);
  const field = el('.input-field') as HTMLTextAreaElement;
  const positions: number[][] = [];
  const position = () => {
    const { left, top } = field.getBoundingClientRect();
    return [left, top];
  };
  field.addEventListener('focus', () => positions.push(position()));
  for (let i = 0; i < 2; i++) {
    await userEvent.click(page.getByPlaceholder('Message Sylph…'));
    expect(document.activeElement).toBe(field);
    expect(positions[i]).toEqual(position());
    field.blur();
    await expect.poll(() => el('.input-area').classList.contains('is-compact')).toBe(true);
  }
});

it('rests as one row and expands on focus without losing a multiline draft', async () => {
  await mount(390, false, true);
  const field = el('.input-field') as HTMLTextAreaElement;
  expect(el('.input-area').classList.contains('is-compact')).toBe(true);
  expect(getComputedStyle(el('.mobile-agent-trigger')).display).toBe('none');
  const plus = el('.input-toolbar-btn').getBoundingClientRect();
  const input = field.getBoundingClientRect();
  const mic = el('.microphone-button').getBoundingClientRect();
  expect(Math.abs(plus.top - input.top)).toBeLessThan(2);
  expect(Math.abs(mic.top - input.top)).toBeLessThan(2);
  expect(plus.right).toBeLessThanOrEqual(input.left);
  expect(input.right).toBeLessThanOrEqual(mic.left);
  await userEvent.fill(page.getByPlaceholder('Message Sylph…'), 'First line\nSecond line\nThird line');
  expect(el('.input-area').classList.contains('is-compact')).toBe(false);
  expect(field.clientHeight).toBeGreaterThan(70);
  field.blur();
  await expect.poll(() => el('.input-area').classList.contains('is-compact')).toBe(true);
  expect(field.value).toBe('First line\nSecond line\nThird line');
  expect(field.clientHeight).toBe(92);
  expect(el('.microphone-button')).toBeNull();
  await expect.element(button('Send message')).toBeVisible();
  field.focus();
  await expect.poll(() => field.clientHeight).toBeGreaterThan(70);
});

it('keeps an attached image above the resting row with send available before focus', async () => {
  await mount(390, false, true);
  const file = new File([Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l9sAAAAASUVORK5CYII='), c => c.charCodeAt(0))], 'preview.png', { type: 'image/png' });
  const transfer = new DataTransfer();
  transfer.items.add(file);
  const picker = el('input[type=file]') as HTMLInputElement;
  picker.files = transfer.files;
  picker.dispatchEvent(new Event('change', { bubbles: true }));
  await expect.poll(() => !!el('.attachment-previews img')).toBe(true);
  expect(el('.input-area').classList.contains('is-compact')).toBe(true);
  expect(el('.attachment-previews').getBoundingClientRect().bottom).toBeLessThanOrEqual(el('.input-field').getBoundingClientRect().top);
  expect(el('.microphone-button')).toBeNull();
  await expect.element(button('Send message')).toBeVisible();
  el('.input-field').focus();
  await expect.element(button('Send message')).toBeVisible();
  expect(el('.attachment-previews img')).toBeTruthy();
});

it('shows complete draft lines in compact mode and scrolls overflow instead of clipping it', async () => {
  await mount(390, false, true);
  const field = el('.input-field') as HTMLTextAreaElement;
  const text = Array.from({ length: 12 }, (_, i) => `Draft line ${i}`).join('\n');
  await userEvent.fill(page.getByPlaceholder('Message Sylph…'), text);
  field.scrollTop = field.scrollHeight;
  field.blur();
  await expect.poll(() => el('.input-area').classList.contains('is-compact')).toBe(true);
  expect(field.clientHeight).toBe(92);
  expect(field.scrollTop).toBe(0);
  expect(getComputedStyle(field).overflowY).toBe('auto');
  field.scrollTop = field.scrollHeight;
  expect(field.scrollTop).toBeGreaterThan(0);
  expect(field.value).toBe(text);
  await expect.element(button('Send message')).toBeVisible();
});
