import { render } from 'solid-js/web';
import { createSignal } from 'solid-js';
import { page, userEvent } from 'vitest/browser';
import { afterEach, describe, expect, it } from 'vitest';
import AutocompletePopup from './AutocompletePopup';
import Composer from '../Composer';
import PermissionModeSelector from './PermissionModeSelector';
import type { PermissionMode } from '../../../types';
import SettingsNavigation, { type SettingsSection } from '../../settings/components/SettingsNavigation';
import ProvidersSettings from '../../settings/components/ProvidersSettings';
import ProviderDetail from '../../settings/components/ProviderDetail';
import ResourceList from '../../settings/components/ResourceList';
import ExtensionUiHost from '../../chat/components/ExtensionUiHost';
import DirectoryPicker from '../../../shared/ui/DirectoryPicker';

let dispose: (() => void) | undefined;
function mount(component: () => any) {
  const host = document.createElement('div');
  document.body.append(host);
  dispose = render(component, host);
}
afterEach(() => { dispose?.(); dispose = undefined; document.body.innerHTML = ''; });

describe('DirectoryPicker', () => {
  it('offers to create a folder when the searched path does not exist', async () => {
    const created: Array<{ parentPath: string; name: string }> = [];
    let selectedPath = '';
    mount(() => (
      <DirectoryPicker path="/workspace" alias="" onPathChange={(value) => { selectedPath = value; }} onAliasChange={() => {}}
        loadDirectories={async (value) => value === '/workspace/notes'
          ? { currentPath: '/workspace', directories: [], createCandidate: { name: 'notes', path: '/workspace/notes', parentPath: '/workspace' } }
          : { currentPath: '/workspace', directories: [] }}
        createDirectory={async (parentPath, name) => {
          created.push({ parentPath, name });
          return { name, path: `${parentPath}/${name}` };
        }} suggestionsId="test-directory-suggestions" showAlias={false}/>
    ));

    const input = page.getByPlaceholder('/Users/you/code/project');
    await userEvent.fill(input, '/workspace/notes');
    const createOption = page.getByRole('option', { name: /Create “notes”/ });
    await expect.element(createOption).toBeInTheDocument();
    await expect.element(createOption).toHaveAttribute('aria-selected', 'true');
    await userEvent.click(createOption);

    expect(created).toEqual([{ parentPath: '/workspace', name: 'notes' }]);
    expect(selectedPath).toBe('/workspace/notes');
    await expect.element(input).toHaveValue('/workspace/notes');
  });
});

describe('AutocompletePopup', () => {
  it('applies the clicked command', async () => {
    const applied: string[] = [];
    mount(() => (
      <div style={{ position: 'fixed', left: '1rem', bottom: '1rem', width: '30rem' }}>
        <AutocompletePopup
          mentions={null}
          commands={[{ name: 'model', source: 'built-in' }, { name: 'thinking', source: 'built-in' }]}
          selectedIndex={0}
          mentionHeader=""
          mentionEmpty=""
          listRef={() => {}}
          onMention={() => {}}
          onCommand={(command) => applied.push(command.name)}
        />
      </div>
    ));
    await userEvent.click(page.getByText('/thinking'));
    expect(applied).toEqual(['thinking']);
  });

  it('shows the empty state when there are no mentions', async () => {
    mount(() => (
      <AutocompletePopup mentions={[]} commands={null} selectedIndex={0} mentionHeader="Mentions" mentionEmpty="No matching files" listRef={() => {}} onMention={() => {}} onCommand={() => {}} />
    ));
    await expect.element(page.getByText('No matching files')).toBeInTheDocument();
  });
});

describe('Composer', () => {
  it('submits review-comment chips with the next message', async () => {
    let submitted: any[] | undefined;
    mount(() => (
      <Composer
        isConnected
        isProcessing={false}
        disabled={false}
        commands={[]}
        draftKey="review-test"
        draftText="Please fix this"
        onDraftChange={() => {}}
        models={[]}
        selectedModel=""
        onSelectModel={() => {}}
        thinkingLevels={[]}
        selectedThinkingLevel="off"
        onSelectThinkingLevel={() => {}}
        permissionMode="safe"
        onSelectPermissionMode={() => {}}
        reviewComments={[{
          id: 'comment-1', surface: 'git', path: 'src/api.ts', quote: 'return oldValue', comment: 'Keep the fallback.',
          lineStart: 42, lineEnd: 42, side: 'new', changeSet: 'unstaged',
        }]}
        onRemoveReviewComment={() => {}}
        onSubmit={(_text, _attachments, comments) => { submitted = comments; }}
        onStop={() => {}}
      />
    ));

    document.querySelector<HTMLTextAreaElement>('.input-field')!.focus();
    await userEvent.click(page.getByRole('button', { name: 'Send message' }));
    expect(submitted).toEqual([expect.objectContaining({ id: 'comment-1', path: 'src/api.ts', comment: 'Keep the fallback.' })]);
  });

  it('updates the selector icon after every mode change', async () => {
    const [mode, setMode] = createSignal<PermissionMode>('safe');
    mount(() => <PermissionModeSelector value={mode()} onChange={setMode} />);
    const icon = () => document.querySelector('.permission-mode-trigger-icon')!.innerHTML;
    const hand = icon();
    const seen = new Set([hand]);
    for (const label of ['Read only', 'Auto approve', 'Relaxed', 'Ask for approval']) {
      await userEvent.click(page.getByRole('button', { name: 'Permission mode' }));
      const option = page.getByRole('menuitemradio', { name: new RegExp(label) });
      const menuIcon = document.querySelector('.permission-mode-menu')!
        .querySelectorAll('.permission-mode-option');
      const expected = Array.from(menuIcon).find((element) => element.textContent?.includes(label))!
        .querySelector('.permission-mode-option-icon')!.innerHTML;
      await userEvent.click(option);
      await expect.poll(icon).toBe(expected);
      seen.add(icon());
    }
    expect(seen.size).toBe(4);
    expect(icon()).toBe(hand);
  });

  it('changes the permission mode from the desktop composer dropdown', async () => {
    await page.viewport(1024, 740);
    let selected = 'safe';
    mount(() => (
      <Composer
        isConnected
        isProcessing={false}
        disabled={false}
        commands={[]}
        draftKey="permission-test"
        draftText=""
        onDraftChange={() => {}}
        models={[]}
        selectedModel=""
        onSelectModel={() => {}}
        thinkingLevels={[]}
        selectedThinkingLevel="off"
        onSelectThinkingLevel={() => {}}
        permissionMode="safe"
        onSelectPermissionMode={(mode) => { selected = mode; }}
        reviewComments={[]}
        onRemoveReviewComment={() => {}}
        onSubmit={() => {}}
        onStop={() => {}}
      />
    ));

    await userEvent.click(page.getByRole('button', { name: 'Permission mode' }));
    await expect.element(page.getByRole('menu', { name: 'Permission behavior' })).toBeInTheDocument();
    await expect.element(page.getByText('Allow everything except catastrophic commands')).toBeInTheDocument();
    await userEvent.click(page.getByRole('menuitemradio', { name: /Read only/ }));
    expect(selected).toBe('read-only');
  });

  it('handles /login with a provider locally', async () => {
    let loginProvider: string | undefined;
    let submitted = false;
    mount(() => (
      <Composer
        isConnected
        isProcessing={false}
        disabled={false}
        commands={[]}
        draftKey="login-test"
        draftText=""
        onDraftChange={() => {}}
        models={[]}
        selectedModel=""
        onSelectModel={() => {}}
        thinkingLevels={[]}
        selectedThinkingLevel="off"
        onSelectThinkingLevel={() => {}}
        permissionMode="safe"
        onSelectPermissionMode={() => {}}
        reviewComments={[]}
        onRemoveReviewComment={() => {}}
        onSubmit={() => { submitted = true; }}
        onStop={() => {}}
        onLogin={(provider) => { loginProvider = provider; }}
      />
    ));

    const textarea = document.querySelector('.input-field') as HTMLTextAreaElement;
    await userEvent.fill(textarea, '/login omniroute');
    await userEvent.type(textarea, '{Enter}');
    expect(loginProvider).toBe('omniroute');
    expect(submitted).toBe(false);
    expect(textarea.value).toBe('');
  });

  it('keeps the textarea as the only visible text renderer when highlighting mentions', async () => {
    mount(() => (
      <Composer
        isConnected
        isProcessing={false}
        disabled={false}
        commands={[]}
        draftKey="test"
        draftText=""
        onDraftChange={() => {}}
        models={[]}
        selectedModel=""
        onSelectModel={() => {}}
        thinkingLevels={[]}
        selectedThinkingLevel="off"
        onSelectThinkingLevel={() => {}}
        permissionMode="safe"
        onSelectPermissionMode={() => {}}
        reviewComments={[]}
        onRemoveReviewComment={() => {}}
        onSubmit={() => {}}
        onStop={() => {}}
      />
    ));

    const textarea = document.querySelector('.input-field') as HTMLTextAreaElement;
    await userEvent.fill(textarea, '@src/file.ts followed by enough ordinary text to exercise the mirror layer');
    const mirror = document.querySelector('.input-highlight-layer') as HTMLDivElement;

    expect(textarea.classList.contains('has-highlight-layer')).toBe(false);
    expect(getComputedStyle(textarea).color).not.toBe('rgba(0, 0, 0, 0)');
    expect(getComputedStyle(mirror).color).toBe('rgba(0, 0, 0, 0)');
    expect(getComputedStyle(mirror).webkitTextFillColor).toBe('rgba(0, 0, 0, 0)');
    expect(getComputedStyle(mirror.querySelector('.input-mention-highlight')!).color).toBe('rgba(0, 0, 0, 0)');
  });
});

describe('SettingsNavigation', () => {
  it('switches the active section on click', async () => {
    const [active, setActive] = createSignal<SettingsSection>('provider');
    mount(() => <SettingsNavigation active={active()} onSelect={setActive} onClose={() => {}} />);
    await userEvent.click(page.getByText('Git'));
    expect(active()).toBe('git');
    await userEvent.click(page.getByText('Notifications'));
    expect(active()).toBe('notifications');
  });
});

describe('ProviderDetail', () => {
  it('shows the provider model inventory and capabilities', async () => {
    const originalFetch = window.fetch;
    window.fetch = async () => new Response(JSON.stringify({ models: [{
      id: 'vision-pro', name: 'Vision Pro', reasoning: true, input: ['text', 'image'],
      contextWindow: 128000, maxTokens: 8192, available: true,
    }] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    try {
      mount(() => (
        <ProviderDetail
          provider={{ id: 'demo', name: 'Demo', authType: 'api_key', configured: true, stored: true }}
          statusText={() => 'API key stored'}
        >
          <div>Authentication controls</div>
        </ProviderDetail>
      ));
      await expect.element(page.getByText('Vision Pro')).toBeInTheDocument();
      await expect.element(page.getByText('Reasoning')).toBeInTheDocument();
      await expect.element(page.getByText('Vision', { exact: true })).toBeInTheDocument();
      await expect.element(page.getByText('128K context')).toBeInTheDocument();
      await expect.element(page.getByText('Authentication controls')).toBeInTheDocument();
    } finally {
      window.fetch = originalFetch;
    }
  });
});

describe('ResourceList', () => {
  it('searches resources and preserves the compact cards', async () => {
    mount(() => (
      <ResourceList
        resources={[
          { name: 'git-helper', description: 'Work with Git repositories.' },
          { name: 'browser-helper', description: 'Automate browser workflows.' },
        ]}
        loading={false}
        label="skills"
        kind="skills"
        onSelect={() => {}}
      />
    ));

    await userEvent.fill(page.getByRole('textbox', { name: 'Search skills' }), 'browser');
    await expect.element(page.getByRole('button', { name: 'Open browser-helper skill' })).toBeInTheDocument();
    await expect.element(page.getByRole('button', { name: 'Open git-helper skill' })).not.toBeInTheDocument();
    await userEvent.click(page.getByRole('button', { name: 'Clear skill search' }));
    await expect.element(page.getByRole('button', { name: 'Open git-helper skill' })).toBeInTheDocument();
  });
});

describe('ProvidersSettings', () => {
  it('refreshes models and shows refresh status', async () => {
    let refreshes = 0;
    mount(() => <ProvidersSettings providers={[]} loading={false} busy={false} statusText={() => ''} onSelect={() => {}} onCreate={() => {}} onRefresh={() => { refreshes++; }} message="Models refreshed." />);
    await userEvent.click(page.getByRole('button', { name: 'Refresh models' }));
    expect(refreshes).toBe(1);
    await expect.element(page.getByRole('status')).toHaveTextContent('Models refreshed.');
  });

  it('searches and filters providers without hiding configured status', async () => {
    mount(() => (
      <ProvidersSettings
        providers={[
          { id: 'openai', name: 'OpenAI', authType: 'api_key', configured: false, stored: false },
          { id: 'anthropic', name: 'Anthropic', authType: 'oauth', configured: true, stored: true },
        ]}
        loading={false}
        busy={false}
        statusText={(provider) => provider.configured ? 'OAuth stored' : 'Not configured'}
        onSelect={() => {}}
        onCreate={() => {}}
        onRefresh={() => {}}
      />
    ));

    await userEvent.fill(page.getByRole('textbox', { name: 'Search providers' }), 'OpenAI');
    await expect.element(page.getByRole('button', { name: 'Open OpenAI provider settings' })).toBeInTheDocument();
    await expect.element(page.getByRole('button', { name: 'Open Anthropic provider settings' })).not.toBeInTheDocument();

    await userEvent.click(page.getByRole('button', { name: 'Clear provider search' }));
    await userEvent.click(page.getByRole('button', { name: 'Configured 1' }));
    await expect.element(page.getByRole('button', { name: 'Open Anthropic provider settings' })).toBeInTheDocument();
    await expect.element(page.getByRole('button', { name: 'Open OpenAI provider settings' })).not.toBeInTheDocument();
  });
});

describe('ExtensionUiHost', () => {
  it('keeps composer children mounted but hidden while a request is active', async () => {
    mount(() => (
      <ExtensionUiHost widgets={{}} statuses={{}} uiRequest={null} questionsRequest={null} onRespond={() => {}}>
        <textarea data-testid="composer" />
      </ExtensionUiHost>
    ));
    const wrapper = document.querySelector('[data-testid="composer"]')!.parentElement as HTMLElement;
    expect(wrapper.style.display).toBe('');

    dispose?.();
    mount(() => (
      <ExtensionUiHost widgets={{}} statuses={{}} uiRequest={{ id: '1', method: 'confirm', message: 'Allow?' } as any} questionsRequest={null} onRespond={() => {}}>
        <textarea data-testid="composer" />
      </ExtensionUiHost>
    ));
    const hidden = document.querySelector('[data-testid="composer"]')!.parentElement as HTMLElement;
    expect(hidden.style.display).toBe('none');
  });
});
