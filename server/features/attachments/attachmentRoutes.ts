import type express from 'express';
import { asyncRoute } from '../../platform/http/routeError.ts';
import { getAttachmentDownload } from './attachmentService.ts';

export function registerAttachmentRoutes(router: express.Router): void {
  router.get('/api/sessions/:sessionId/attachments/:id', asyncRoute(async (req, res) => {
    const file = await getAttachmentDownload(req.params.sessionId as string, req.params.id as string);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-store');
    res.type('application/octet-stream');
    // Private session roots live under ~/.sylph, a dot-directory. The service
    // has already resolved and checked this exact file against traversal/links.
    res.download(file.absolutePath, file.name, { dotfiles: 'allow' });
  }));
}
