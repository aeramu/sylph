import { render } from 'solid-js/web';
import { afterEach, describe, expect, it } from 'vitest';
import MessageTimeline from './MessageTimeline';
import '../ChatInterface.css';

let dispose: (() => void) | undefined;

afterEach(() => {
  dispose?.();
  dispose = undefined;
  document.body.innerHTML = '';
});

describe('mobile message layout', () => {
  it('wraps long error URLs and confines wide code to its own scroller', () => {
    const host = document.createElement('div');
    host.style.cssText = 'width: 393px; height: 600px; display: flex;';
    const style = document.createElement('style');
    style.textContent = '* { box-sizing: border-box; }';
    host.append(style);
    document.body.append(host);
    const url = `https://platform.openai.com/settings/organization/${'long-path-segment'.repeat(40)}`;
    dispose = render(() => <MessageTimeline
      messages={[
        { id: 'error', role: 'assistant', content: '', errorMessage: `This content was flagged. Apply for access via ${url} before retrying.` },
        { id: 'code', role: 'assistant', content: `\`\`\`text\n${'long-output-'.repeat(100)}\n\`\`\`` },
      ]}
      processing={false}
      onScroll={() => {}}
      onImageClick={() => {}}
      turnChipFor={() => null}
      onOpenTurn={() => {}}
      areaRef={() => {}}
    />, host);

    const area = host.querySelector('.messages-area') as HTMLElement;
    const error = host.querySelector('.message-error') as HTMLElement;
    const text = error.querySelector('span')!;
    expect(text.getBoundingClientRect().right).toBeLessThanOrEqual(error.getBoundingClientRect().right);
    expect(error.scrollWidth).toBeLessThanOrEqual(error.clientWidth);
    expect(area.scrollWidth).toBeLessThanOrEqual(area.clientWidth);
    area.scrollLeft = 100;
    expect(area.scrollLeft).toBe(0);

    const code = host.querySelector('pre')!;
    expect(code.scrollWidth).toBeGreaterThan(code.clientWidth);
    expect(getComputedStyle(code).overflowX).toBe('auto');
  });
});
