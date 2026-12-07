import type { Request, Response } from 'express';
import { z } from 'zod';
import type { SearchService } from '../services/search.service.js';
import { AppError } from '../errors/AppError.js';

const searchQuerySchema = z.object({
    q: z.string().min(2, 'Query must be at least 2 characters'),
    mode: z.enum(['fulltext', 'vector', 'hybrid']).default('hybrid'),
    limit: z.coerce.number().int().min(1).max(50).default(20),
    cursor: z.string().optional(),
    folderId: z.string().optional(),
    tag: z.string().optional(),
    documentId: z.string().uuid().optional(),
    minSimilarity: z.coerce.number().min(-1).max(1).optional(),
});

function getContext(req: Request) {
    if (!req.withTenant) {
        throw new AppError(500, 'INTERNAL_ERROR', 'Tenant context not initialized');
    }
    return req.withTenant;
}

export class SearchController {
    constructor(private readonly searchService: SearchService) { }

    async search(req: Request, res: Response): Promise<void> {
        const withTenant = getContext(req);
        const parsed = searchQuerySchema.parse(req.query);

        // folderId : 'null' littéral → null (racine), uuid → dossier, absent → tous
        let folderId: string | null | undefined;
        if (parsed.folderId === undefined) folderId = undefined;
        else if (parsed.folderId === 'null') folderId = null;
        else folderId = parsed.folderId;

        const commonFilters = {
            folderId,
            tagName: parsed.tag,
            documentId: parsed.documentId,
        };

        if (parsed.mode === 'fulltext') {
            const result = await withTenant((tx) =>
                this.searchService.searchFullText(tx, {
                    query: parsed.q,
                    limit: parsed.limit,
                    cursor: parsed.cursor,
                    ...commonFilters,
                }),
            );
            res.status(200).json({ mode: 'fulltext', ...result });
            return;
        }

        if (parsed.mode === 'vector') {
            const result = await withTenant((tx) =>
                this.searchService.searchVector(tx, {
                    query: parsed.q,
                    limit: parsed.limit,
                    ...commonFilters,
                    minSimilarity: parsed.minSimilarity,
                }),
            );
            res.status(200).json({ mode: 'vector', ...result });
            return;
        }

        // hybrid
        const result = await withTenant((tx) =>
            this.searchService.searchHybrid(tx, {
                query: parsed.q,
                limit: parsed.limit,
                ...commonFilters,
                minSimilarity: parsed.minSimilarity,
            }),
        );
        res.status(200).json({ mode: 'hybrid', ...result });
    }
}