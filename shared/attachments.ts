// Browser/server attachment contract. Keep this module free of runtime-specific APIs.
export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;
export const MAX_TOTAL_ATTACHMENT_BYTES = 16 * 1024 * 1024;
export const MAX_ATTACHMENTS = 20;
export const MAX_TEXT_ATTACHMENT_BYTES = 512 * 1024;

export interface FileAttachmentUpload {
  name: string;
  mimeType: string;
  size: number;
  data: string; // base64, without a data URL prefix
}

export interface ChatFileAttachment {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  url?: string;
  delivery?: 'native-pdf' | 'text' | 'file';
  notice?: string;
}

const TEXT_EXTENSIONS = new Set([
  'txt', 'md', 'markdown', 'mdx', 'json', 'jsonl', 'js', 'jsx', 'ts', 'tsx',
  'py', 'rb', 'go', 'rs', 'java', 'c', 'cc', 'cpp', 'h', 'hpp', 'php',
  'css', 'html', 'htm', 'xml', 'yml', 'yaml', 'toml', 'ini', 'cfg', 'conf',
  'sh', 'bash', 'zsh', 'sql', 'csv', 'tsv', 'log', 'env', 'vue', 'svelte',
]);

export function attachmentMimeType(name: string, suppliedType: string): string {
  if (/\.pdf$/i.test(name)) return 'application/pdf';
  return suppliedType || 'application/octet-stream';
}

export function isTextAttachment(name: string, mimeType: string): boolean {
  return mimeType.startsWith('text/') || ['application/json', 'application/xml', 'application/yaml', 'application/toml'].includes(mimeType)
    || TEXT_EXTENSIONS.has(name.split('.').at(-1)?.toLowerCase() ?? '')
    || /^(dockerfile|makefile|license|readme)$/i.test(name);
}

export function formatAttachmentSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
