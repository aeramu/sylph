import { render } from 'solid-js/web';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import SchedulesScreen, { ScheduleEditor } from './SchedulesScreen';
import { createSchedule, listAllSchedules, listScheduleModels, updateSchedule, type Schedule } from './api';

const schedule: Schedule = { id: 'schedule', name: 'Daily', prompt: 'Summarize', kind: 'cron', cron: '0 9 * * *', timezone: 'UTC', enabled: true, modelId: 'test/large', thinkingLevel: 'high', permissionMode: 'ai', createdAt: '', updatedAt: '' };

vi.mock('./api', () => ({
  deleteSchedule: vi.fn(), listAllSchedules: vi.fn(), runSchedule: vi.fn(),
  createSchedule: vi.fn(async (input) => ({ ...input, id: 'created' })),
  listScheduleModels: vi.fn(),
  updateSchedule: vi.fn(async () => ({})),
}));
vi.mock('../projects/api', () => ({ listProjects: vi.fn(async () => []) }));
let dispose: (() => void) | undefined;
beforeEach(() => {
  vi.mocked(listScheduleModels).mockReset().mockResolvedValue([
    { value: 'test/large', label: 'test / large', thinkingLevels: ['off', 'low', 'high'] },
    { value: 'test/small', label: 'test / small', thinkingLevels: ['off'] },
  ]);
  vi.mocked(listAllSchedules).mockResolvedValue([]);
});
afterEach(() => { dispose?.(); document.body.innerHTML = ''; vi.clearAllMocks(); });

it('loads the saved model and allows saving the server default', async () => {
  const host = document.createElement('div');
  document.body.append(host);
  dispose = render(() => <ScheduleEditor schedule={schedule} onClose={() => {}} onSaved={async () => {}}/>, host);
  const select = page.getByRole('combobox', { name: 'Model', exact: true });
  await expect.element(select).toHaveValue('test/large');
  await select.selectOptions('');
  await page.getByRole('button', { name: 'Save changes' }).click();
  expect(updateSchedule).toHaveBeenLastCalledWith(schedule, expect.objectContaining({ modelId: null }));
  await select.selectOptions('test/large');
  await page.getByRole('button', { name: 'Save changes' }).click();
  expect(updateSchedule).toHaveBeenLastCalledWith(schedule, expect.objectContaining({ modelId: 'test/large' }));
});

it('loads saved execution settings, changes them, and clears thinking to the server default', async () => {
  const host = document.createElement('div');
  document.body.append(host);
  dispose = render(() => <ScheduleEditor schedule={schedule} onClose={() => {}} onSaved={async () => {}}/>, host);
  const thinking = page.getByRole('combobox', { name: 'Thinking level' });
  const permissions = page.getByRole('combobox', { name: 'Permissions' });
  await expect.element(thinking).toHaveValue('high');
  await expect.element(permissions).toHaveValue('ai');
  await thinking.selectOptions('low');
  await permissions.selectOptions('read-only');
  await page.getByRole('button', { name: 'Save changes' }).click();
  expect(updateSchedule).toHaveBeenLastCalledWith(schedule, expect.objectContaining({ thinkingLevel: 'low', permissionMode: 'read-only' }));
  await thinking.selectOptions('');
  await page.getByRole('button', { name: 'Save changes' }).click();
  expect(updateSchedule).toHaveBeenLastCalledWith(schedule, expect.objectContaining({ thinkingLevel: null }));
});

it('offers supported thinking levels and resets an incompatible choice when changing models', async () => {
  const host = document.createElement('div');
  document.body.append(host);
  dispose = render(() => <ScheduleEditor schedule={schedule} onClose={() => {}} onSaved={async () => {}}/>, host);
  await expect.element(page.getByRole('option', { name: 'High', exact: true })).toBeInTheDocument();
  expect(document.querySelector('option[value="medium"]')).toBeNull();
  await page.getByRole('combobox', { name: 'Model', exact: true }).selectOptions('test/small');
  await expect.element(page.getByRole('combobox', { name: 'Thinking level' })).toHaveValue('');
  expect(document.querySelector('option[value="high"]')).toBeNull();
  await page.getByRole('button', { name: 'Save changes' }).click();
  expect(updateSchedule).toHaveBeenLastCalledWith(schedule, expect.objectContaining({ modelId: 'test/small', thinkingLevel: null, permissionMode: 'ai' }));
});

it('preserves saved settings when models cannot be loaded', async () => {
  vi.mocked(listScheduleModels).mockRejectedValueOnce(new Error('Offline'));
  const host = document.createElement('div');
  document.body.append(host);
  dispose = render(() => <ScheduleEditor schedule={schedule} onClose={() => {}} onSaved={async () => {}}/>, host);
  await expect.element(page.getByText('Could not load models.', { exact: false })).toBeInTheDocument();
  await page.getByRole('button', { name: 'Save changes' }).click();
  expect(updateSchedule).toHaveBeenLastCalledWith(schedule, expect.objectContaining({ modelId: 'test/large', thinkingLevel: 'high', permissionMode: 'ai' }));
});

it('edits execution settings on a completed one-time schedule without rescheduling it', async () => {
  const host = document.createElement('div');
  document.body.append(host);
  const completed: Schedule = { ...schedule, kind: 'once', runAt: '2020-01-01T09:00:00.000Z', enabled: false, cron: undefined };
  dispose = render(() => <ScheduleEditor schedule={completed} onClose={() => {}} onSaved={async () => {}}/>, host);
  await page.getByRole('combobox', { name: 'Thinking level' }).selectOptions('low');
  await page.getByRole('combobox', { name: 'Permissions' }).selectOptions('safe');
  await page.getByRole('button', { name: 'Save changes' }).click();
  const patch = vi.mocked(updateSchedule).mock.calls[0][1];
  expect(patch).toMatchObject({ thinkingLevel: 'low', permissionMode: 'safe' });
  expect(patch).not.toHaveProperty('runAt');
  expect(patch).not.toHaveProperty('kind');
  expect(patch).not.toHaveProperty('timezone');
});

it('opens the Add schedule form and creates a projectless schedule with selected execution settings', async () => {
  const host = document.createElement('div');
  document.body.append(host);
  dispose = render(() => <SchedulesScreen onClose={() => {}} onOpenSession={() => {}}/>, host);
  await page.getByRole('button', { name: 'Add schedule', exact: true }).click();
  await expect.element(page.getByRole('dialog', { name: 'Add schedule' })).toBeInTheDocument();
  await expect.element(page.getByRole('combobox', { name: 'Permissions' })).toHaveValue('safe');
  await page.getByRole('textbox', { name: 'Name', exact: true }).fill('Morning review');
  await page.getByRole('textbox', { name: 'Agent instructions' }).fill('Review open tasks.');
  await page.getByRole('combobox', { name: 'Model', exact: true }).selectOptions('test/large');
  await page.getByRole('combobox', { name: 'Thinking level' }).selectOptions('high');
  await page.getByRole('combobox', { name: 'Permissions' }).selectOptions('relaxed');
  await page.getByRole('dialog').getByRole('button', { name: 'Add schedule' }).click();
  expect(createSchedule).toHaveBeenCalledWith(expect.objectContaining({ name: 'Morning review', prompt: 'Review open tasks.', modelId: 'test/large', thinkingLevel: 'high', permissionMode: 'relaxed', kind: 'cron' }));
  expect(vi.mocked(createSchedule).mock.calls[0][0]).not.toHaveProperty('projectId');
  await expect.element(page.getByText('Created “Morning review”.')).toBeInTheDocument();
});

it('creates a one-time schedule in the selected project and starting directory', async () => {
  const host = document.createElement('div');
  document.body.append(host);
  const projects = [{ id: 'project', name: 'Product', path: '/workspace', directories: [
    { id: 'frontend', name: 'Frontend', path: '/workspace/frontend' },
    { id: 'backend', name: 'Backend', path: '/workspace/backend' },
  ] }];
  dispose = render(() => <ScheduleEditor projects={projects} onClose={() => {}} onSaved={async () => {}}/>, host);
  await page.getByRole('textbox', { name: 'Name', exact: true }).fill('API review');
  await page.getByRole('textbox', { name: 'Agent instructions' }).fill('Check API errors.');
  await page.getByRole('combobox', { name: 'Project', exact: true }).selectOptions('project');
  await expect.element(page.getByRole('combobox', { name: 'Starting directory' })).toHaveValue('frontend');
  await page.getByRole('combobox', { name: 'Starting directory' }).selectOptions('backend');
  await page.getByRole('combobox', { name: 'Type', exact: true }).selectOptions('once');
  const date = new Date(Date.now() + 86_400_000);
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
  const input = document.querySelector<HTMLInputElement>('input[type="datetime-local"]')!;
  input.value = local;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  await page.getByRole('button', { name: 'Add schedule', exact: true }).click();
  expect(createSchedule).toHaveBeenCalledWith(expect.objectContaining({ projectId: 'project', directoryId: 'backend', kind: 'once', runAt: new Date(local).toISOString(), thinkingLevel: null, permissionMode: 'safe' }));
});
