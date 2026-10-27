import { createSignal, type Accessor } from 'solid-js';
import type { Attachment } from '../../types';
import { readFile } from '../../lib/attachments';
import { MAX_ATTACHMENT_BYTES, MAX_ATTACHMENTS, MAX_TOTAL_ATTACHMENT_BYTES } from '../../../shared/attachments';

function createAttachmentState() {
  const [attachments, setAttachments] = createSignal<Attachment[]>([]);
  const [error, setError] = createSignal('');
  const [isReading, setIsReading] = createSignal(false);
  const [isDragOver, setIsDragOver] = createSignal(false);
  let dragCounter = 0;
  let generation = 0;
  let pendingReads = 0;
  let readTail = Promise.resolve();

  const addFiles = (fileList: FileList | File[]) => {
    const files = Array.from(fileList);
    const currentGeneration = generation;
    pendingReads++;
    setIsReading(true);
    setError('');
    // Serialize batches and check limits before reading bytes: dropping a folder
    // must not allocate hundreds of base64 buffers only to reject them later.
    const task = readTail.then(async () => {
      if (currentGeneration !== generation) return;
      const errors: string[] = [];
      const candidates: File[] = [];
      let count = attachments().length;
      let bytes = attachments().reduce((total, file) => total + file.size, 0);
      for (const file of files) {
        if (file.size > MAX_ATTACHMENT_BYTES) { errors.push(`${file.name} exceeds the 10 MB attachment limit.`); continue; }
        if (count >= MAX_ATTACHMENTS) { errors.push(`Cannot add ${file.name}: maximum ${MAX_ATTACHMENTS} attachments per message.`); continue; }
        if (bytes + file.size > MAX_TOTAL_ATTACHMENT_BYTES) { errors.push(`Cannot add ${file.name}: attachments exceed the 16 MB total limit.`); continue; }
        candidates.push(file);
        count++;
        bytes += file.size;
      }
      const results = await Promise.allSettled(candidates.map(readFile));
      if (currentGeneration !== generation) return;
      const valid: Attachment[] = [];
      for (const result of results) {
        if (result.status === 'fulfilled') valid.push(result.value);
        else errors.push(result.reason instanceof Error ? result.reason.message : 'Could not read attachment.');
      }
      setAttachments((previous) => [...previous, ...valid]);
      setError(errors.join(' '));
    }).catch(() => { if (currentGeneration === generation) setError('Could not read attachments. Try again.'); }).finally(() => {
      if (currentGeneration !== generation) return;
      pendingReads--;
      setIsReading(pendingReads > 0);
    });
    readTail = task;
    return task;
  };
  const remove = (id: string) => setAttachments((previous) => previous.filter((attachment) => attachment.id !== id));
  const reset = () => { generation++; pendingReads = 0; readTail = Promise.resolve(); setIsReading(false); setAttachments([]); setError(''); };
  const take = () => { const pending = attachments(); reset(); return pending; };
  const handleFileInput = (event: Event) => {
    const input = event.target as HTMLInputElement;
    if (input.files?.length) void addFiles(input.files);
    input.value = '';
  };
  const handlePaste = (event: ClipboardEvent) => {
    const files = Array.from(event.clipboardData?.items || []).filter((item) => item.kind === 'file').map((item) => item.getAsFile()).filter((file): file is File => !!file);
    if (files.length) { event.preventDefault(); void addFiles(files); }
  };
  const handleDrop = (event: DragEvent) => {
    event.preventDefault(); event.stopPropagation(); dragCounter = 0; setIsDragOver(false);
    if (event.dataTransfer?.files?.length) void addFiles(event.dataTransfer.files);
  };
  const handleDragEnter = (event: DragEvent) => {
    event.preventDefault(); event.stopPropagation();
    if (event.dataTransfer?.types?.includes('Files')) { dragCounter++; setIsDragOver(true); }
  };
  const handleDragLeave = (event: DragEvent) => {
    event.preventDefault(); event.stopPropagation(); dragCounter = Math.max(0, dragCounter - 1);
    if (!dragCounter) setIsDragOver(false);
  };
  return { attachments, error, isReading, isDragOver, addFiles, remove, reset, take, handleFileInput, handlePaste, handleDrop, handleDragEnter, handleDragLeave };
}

// Keep complete in-memory drafts across session switches and composer remounts.
// Each state owns its read queue, so delayed file reads cannot leak into another draft.
const drafts = new Map<string, ReturnType<typeof createAttachmentState>>();
export function createAttachments(draftKey?: Accessor<string>) {
  const standalone = draftKey ? undefined : createAttachmentState();
  const state = () => {
    if (standalone) return standalone;
    const key = draftKey!();
    let draft = drafts.get(key);
    if (!draft) { draft = createAttachmentState(); drafts.set(key, draft); }
    return draft;
  };
  return {
    attachments: () => state().attachments(),
    error: () => state().error(),
    isReading: () => state().isReading(),
    isDragOver: () => state().isDragOver(),
    addFiles: (files: FileList | File[]) => state().addFiles(files),
    remove: (id: string) => state().remove(id),
    reset: () => state().reset(),
    take: () => state().take(),
    handleFileInput: (event: Event) => state().handleFileInput(event),
    handlePaste: (event: ClipboardEvent) => state().handlePaste(event),
    handleDrop: (event: DragEvent) => state().handleDrop(event),
    handleDragEnter: (event: DragEvent) => state().handleDragEnter(event),
    handleDragLeave: (event: DragEvent) => state().handleDragLeave(event),
  };
}
