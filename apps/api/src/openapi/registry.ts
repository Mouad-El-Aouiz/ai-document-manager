import { z } from '../infra/z.js';
import { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';

export const registry = new OpenAPIRegistry();

registry.registerComponent('securitySchemes', 'bearerAuth', {
  type: 'http',
  scheme: 'bearer',
  bearerFormat: 'JWT',
});

const ErrorSchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    details: z.unknown().optional(),
    requestId: z.string(),
  }),
});
registry.register('ErrorResponse', ErrorSchema);

// ───────── Health ─────────
registry.registerPath({
  method: 'get',
  path: '/health',
  tags: ['Health'],
  responses: {
    200: { description: 'Service healthy' },
    503: { description: 'Dependency down' },
  },
});
registry.registerPath({
  method: 'get',
  path: '/health/live',
  tags: ['Health'],
  responses: { 200: { description: 'Process alive' } },
});

// ───────── Auth ─────────
registry.register(
  'LoginRequest',
  z.object({
    email: z.string().email(),
    password: z.string().min(1),
  }),
);
registry.register(
  'LoginResponse',
  z.object({
    accessToken: z.string(),
    user: z.object({ id: z.string(), email: z.string(), role: z.string() }),
  }),
);
registry.registerPath({
  method: 'post',
  path: '/api/v1/auth/login',
  tags: ['Auth'],
  request: {
    body: {
      content: { 'application/json': { schema: { $ref: '#/components/schemas/LoginRequest' } } },
    },
  },
  responses: {
    200: {
      description: 'OK',
      content: { 'application/json': { schema: { $ref: '#/components/schemas/LoginResponse' } } },
    },
    401: {
      description: 'Invalid credentials',
      content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } },
    },
    429: { description: 'Rate limited' },
  },
});
registry.registerPath({
  method: 'post',
  path: '/api/v1/auth/refresh',
  tags: ['Auth'],
  responses: { 200: { description: 'OK' }, 401: { description: 'Invalid refresh token' } },
});
registry.registerPath({
  method: 'post',
  path: '/api/v1/auth/logout',
  tags: ['Auth'],
  responses: { 204: { description: 'Logged out' } },
});
registry.registerPath({
  method: 'get',
  path: '/api/v1/auth/me',
  tags: ['Auth'],
  security: [{ bearerAuth: [] }],
  responses: { 200: { description: 'Current user' }, 401: { description: 'Unauthenticated' } },
});

// ───────── Folders ─────────
const FolderSchema = z.object({
  id: z.string(),
  name: z.string(),
  parentId: z.string().nullable(),
  organizationId: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
  deletedAt: z.string().nullable(),
});
registry.register('Folder', FolderSchema);
registry.register(
  'CreateFolderRequest',
  z.object({
    name: z.string().min(1).max(255),
    parentId: z.string().uuid().nullable().optional(),
  }),
);
registry.register('MoveFolderRequest', z.object({ parentId: z.string().uuid().nullable() }));
registry.registerPath({
  method: 'get',
  path: '/api/v1/folders',
  tags: ['Folders'],
  security: [{ bearerAuth: [] }],
  request: { query: z.object({ parentId: z.string().optional() }) },
  responses: { 200: { description: 'List folders' } },
});
registry.registerPath({
  method: 'post',
  path: '/api/v1/folders',
  tags: ['Folders'],
  security: [{ bearerAuth: [] }],
  request: {
    body: {
      content: {
        'application/json': { schema: { $ref: '#/components/schemas/CreateFolderRequest' } },
      },
    },
  },
  responses: {
    201: {
      description: 'Created',
      content: { 'application/json': { schema: z.object({ folder: FolderSchema }) } },
    },
  },
});
registry.registerPath({
  method: 'get',
  path: '/api/v1/folders/{id}',
  tags: ['Folders'],
  security: [{ bearerAuth: [] }],
  request: { params: z.object({ id: z.string().uuid() }) },
  responses: { 200: { description: 'Folder' }, 404: { description: 'Not found' } },
});
registry.registerPath({
  method: 'patch',
  path: '/api/v1/folders/{id}',
  tags: ['Folders'],
  security: [{ bearerAuth: [] }],
  request: {
    params: z.object({ id: z.string().uuid() }),
    body: { content: { 'application/json': { schema: z.object({ name: z.string() }) } } },
  },
  responses: { 200: { description: 'Updated' } },
});
registry.registerPath({
  method: 'patch',
  path: '/api/v1/folders/{id}/move',
  tags: ['Folders'],
  security: [{ bearerAuth: [] }],
  request: {
    params: z.object({ id: z.string().uuid() }),
    body: {
      content: {
        'application/json': { schema: { $ref: '#/components/schemas/MoveFolderRequest' } },
      },
    },
  },
  responses: { 200: { description: 'Moved' }, 400: { description: 'Cycle or depth exceeded' } },
});
registry.registerPath({
  method: 'get',
  path: '/api/v1/folders/{id}/breadcrumb',
  tags: ['Folders'],
  security: [{ bearerAuth: [] }],
  request: { params: z.object({ id: z.string().uuid() }) },
  responses: { 200: { description: 'Breadcrumb' } },
});
registry.registerPath({
  method: 'delete',
  path: '/api/v1/folders/{id}',
  tags: ['Folders'],
  security: [{ bearerAuth: [] }],
  request: { params: z.object({ id: z.string().uuid() }) },
  responses: { 204: { description: 'Soft deleted' } },
});

// ───────── Documents ─────────
registry.register(
  'InitUploadRequest',
  z.object({
    filename: z.string(),
    mimeType: z.string(),
    sizeBytes: z.number().int().positive(),
    sha256: z.string(),
    folderId: z.string().uuid().nullable().optional(),
  }),
);
registry.register(
  'InitUploadResponse',
  z.object({
    documentId: z.string(),
    versionId: z.string(),
    uploadUrl: z.string(),
  }),
);
registry.registerPath({
  method: 'post',
  path: '/api/v1/documents/uploads',
  tags: ['Documents'],
  security: [{ bearerAuth: [] }],
  request: {
    body: {
      content: {
        'application/json': { schema: { $ref: '#/components/schemas/InitUploadRequest' } },
      },
    },
  },
  responses: {
    201: {
      description: 'Created',
      content: {
        'application/json': { schema: { $ref: '#/components/schemas/InitUploadResponse' } },
      },
    },
  },
});
registry.registerPath({
  method: 'post',
  path: '/api/v1/documents/uploads/{versionId}/complete',
  tags: ['Documents'],
  security: [{ bearerAuth: [] }],
  request: { params: z.object({ versionId: z.string().uuid() }) },
  responses: {
    200: { description: 'Confirmed' },
    400: { description: 'Checksum or size mismatch' },
  },
});
registry.registerPath({
  method: 'get',
  path: '/api/v1/documents',
  tags: ['Documents'],
  security: [{ bearerAuth: [] }],
  request: {
    query: z.object({
      cursor: z.string().optional(),
      limit: z.string().optional(),
      folderId: z.string().optional(),
      q: z.string().optional(),
      tag: z.string().optional(),
    }),
  },
  responses: { 200: { description: 'Paginated list' } },
});
registry.registerPath({
  method: 'get',
  path: '/api/v1/documents/{id}',
  tags: ['Documents'],
  security: [{ bearerAuth: [] }],
  request: { params: z.object({ id: z.string().uuid() }) },
  responses: { 200: { description: 'Document' }, 404: { description: 'Not found' } },
});
registry.registerPath({
  method: 'get',
  path: '/api/v1/documents/{id}/download',
  tags: ['Documents'],
  security: [{ bearerAuth: [] }],
  request: { params: z.object({ id: z.string().uuid() }) },
  responses: { 200: { description: 'Presigned URL' } },
});
registry.registerPath({
  method: 'patch',
  path: '/api/v1/documents/{id}',
  tags: ['Documents'],
  security: [{ bearerAuth: [] }],
  request: {
    params: z.object({ id: z.string().uuid() }),
    body: {
      content: {
        'application/json': {
          schema: z.object({
            name: z.string().optional(),
            folderId: z.string().uuid().nullable().optional(),
          }),
        },
      },
    },
  },
  responses: { 200: { description: 'Updated' } },
});
registry.registerPath({
  method: 'patch',
  path: '/api/v1/documents/{id}/metadata',
  tags: ['Documents'],
  security: [{ bearerAuth: [] }],
  request: { params: z.object({ id: z.string().uuid() }) },
  responses: { 200: { description: 'Metadata updated' } },
});
registry.registerPath({
  method: 'put',
  path: '/api/v1/documents/{id}/tags',
  tags: ['Documents'],
  security: [{ bearerAuth: [] }],
  request: {
    params: z.object({ id: z.string().uuid() }),
    body: {
      content: { 'application/json': { schema: z.object({ tagIds: z.array(z.string().uuid()) }) } },
    },
  },
  responses: { 200: { description: 'Tags replaced' } },
});
registry.registerPath({
  method: 'delete',
  path: '/api/v1/documents/{id}',
  tags: ['Documents'],
  security: [{ bearerAuth: [] }],
  request: { params: z.object({ id: z.string().uuid() }) },
  responses: { 204: { description: 'Soft deleted' } },
});

// ───────── Versions ─────────
registry.registerPath({
  method: 'get',
  path: '/api/v1/documents/{id}/versions',
  tags: ['Versions'],
  security: [{ bearerAuth: [] }],
  request: { params: z.object({ id: z.string().uuid() }) },
  responses: { 200: { description: 'Version list' } },
});
registry.registerPath({
  method: 'post',
  path: '/api/v1/documents/{id}/versions',
  tags: ['Versions'],
  security: [{ bearerAuth: [] }],
  request: {
    params: z.object({ id: z.string().uuid() }),
    body: {
      content: {
        'application/json': { schema: { $ref: '#/components/schemas/InitUploadRequest' } },
      },
    },
  },
  responses: { 201: { description: 'New version pending' } },
});
registry.registerPath({
  method: 'post',
  path: '/api/v1/documents/{id}/versions/{versionId}/complete',
  tags: ['Versions'],
  security: [{ bearerAuth: [] }],
  request: { params: z.object({ id: z.string().uuid(), versionId: z.string().uuid() }) },
  responses: { 200: { description: 'Confirmed' } },
});
registry.registerPath({
  method: 'get',
  path: '/api/v1/documents/{id}/versions/{versionId}/download',
  tags: ['Versions'],
  security: [{ bearerAuth: [] }],
  request: { params: z.object({ id: z.string().uuid(), versionId: z.string().uuid() }) },
  responses: { 200: { description: 'Presigned URL' } },
});
registry.registerPath({
  method: 'post',
  path: '/api/v1/documents/{id}/versions/{versionId}/restore',
  tags: ['Versions'],
  security: [{ bearerAuth: [] }],
  request: { params: z.object({ id: z.string().uuid(), versionId: z.string().uuid() }) },
  responses: { 201: { description: 'Restored as new version' } },
});

// ───────── Tags ─────────
registry.register(
  'Tag',
  z.object({
    id: z.string(),
    name: z.string(),
    color: z.string().nullable(),
    organizationId: z.string(),
  }),
);
registry.register(
  'CreateTagRequest',
  z.object({
    name: z.string().min(1).max(50),
    color: z
      .string()
      .regex(/^#[0-9A-Fa-f]{6}$/)
      .optional(),
  }),
);
registry.registerPath({
  method: 'get',
  path: '/api/v1/tags',
  tags: ['Tags'],
  security: [{ bearerAuth: [] }],
  responses: { 200: { description: 'List tags' } },
});
registry.registerPath({
  method: 'post',
  path: '/api/v1/tags',
  tags: ['Tags'],
  security: [{ bearerAuth: [] }],
  request: {
    body: {
      content: {
        'application/json': { schema: { $ref: '#/components/schemas/CreateTagRequest' } },
      },
    },
  },
  responses: { 201: { description: 'Created' }, 409: { description: 'Duplicate' } },
});
registry.registerPath({
  method: 'patch',
  path: '/api/v1/tags/{id}',
  tags: ['Tags'],
  security: [{ bearerAuth: [] }],
  request: {
    params: z.object({ id: z.string().uuid() }),
    body: {
      content: {
        'application/json': { schema: { $ref: '#/components/schemas/CreateTagRequest' } },
      },
    },
  },
  responses: { 200: { description: 'Updated' } },
});
registry.registerPath({
  method: 'delete',
  path: '/api/v1/tags/{id}',
  tags: ['Tags'],
  security: [{ bearerAuth: [] }],
  request: { params: z.object({ id: z.string().uuid() }) },
  responses: { 204: { description: 'Deleted' } },
});

// ───────── Processing ─────────
registry.registerPath({
  method: 'get',
  path: '/api/v1/documents/{id}/versions/{versionId}/status',
  tags: ['Documents'],
  security: [{ bearerAuth: [] }],
  request: {
    params: z.object({
      id: z.string().uuid(),
      versionId: z.string().uuid(),
    }),
  },
  responses: {
    200: {
      description: 'Processing status',
      content: {
        'application/json': {
          schema: z.object({
            status: z.enum([
              'PENDING_UPLOAD',
              'UPLOADED',
              'SCANNING',
              'PROCESSING',
              'READY',
              'FAILED',
            ]),
            chunkCount: z.number(),
            errorCode: z.string().nullable(),
            errorMessage: z.string().nullable(),
            skippedForProcessing: z.boolean(),
          }),
        },
      },
    },
    404: { description: 'Version not found' },
  },
});

registry.registerPath({
  method: 'post',
  path: '/api/v1/documents/{id}/versions/{versionId}/reprocess',
  tags: ['Documents'],
  security: [{ bearerAuth: [] }],
  request: {
    params: z.object({
      id: z.string().uuid(),
      versionId: z.string().uuid(),
    }),
  },
  responses: {
    202: { description: 'Reprocessing queued' },
    400: { description: 'Only FAILED versions can be reprocessed' },
    404: { description: 'Version not found' },
  },
});

// ───────── Audit ─────────
registry.registerPath({
  method: 'get',
  path: '/api/v1/audit-logs',
  tags: ['Audit'],
  security: [{ bearerAuth: [] }],
  request: {
    query: z.object({
      cursor: z.string().optional(),
      limit: z.string().optional(),
      action: z.string().optional(),
      entityType: z.string().optional(),
      entityId: z.string().optional(),
      actorId: z.string().optional(),
      startDate: z.string().optional(),
      endDate: z.string().optional(),
    }),
  },
  responses: {
    200: { description: 'Paginated audit logs' },
    403: { description: 'Forbidden (ADMIN only)' },
  },
});

// ───────── Search ─────────
const SearchResultSchema = z.object({
  chunkId: z.string(),
  chunkIndex: z.number(),
  content: z.string(),
  pageNumber: z.number().nullable(),
  startOffset: z.number(),
  endOffset: z.number(),
  rank: z.number().optional(),
  similarity: z.number().optional(),
  ftRank: z.number().nullable().optional(),
  vecRank: z.number().nullable().optional(),
  ftScore: z.number().optional(),
  vecScore: z.number().optional(),
  rrfScore: z.number().optional(),
  document: z.object({
    id: z.string(),
    name: z.string(),
    folderId: z.string().nullable(),
  }),
  version: z.object({
    id: z.string(),
    versionNumber: z.number(),
    mimeType: z.string(),
    originalFilename: z.string(),
  }),
  snippet: z.string(),
  snippetStartOffset: z.number(),
  snippetEndOffset: z.number(),
  hasHighlight: z.boolean(),
});

registry.register('SearchResult', SearchResultSchema);

registry.registerPath({
  method: 'get',
  path: '/api/v1/search',
  tags: ['Search'],
  security: [{ bearerAuth: [] }],
  request: {
    query: z.object({
      q: z.string().min(2),
      mode: z.enum(['fulltext', 'vector', 'hybrid']).optional(),
      limit: z.string().optional(),
      cursor: z.string().optional(),
      folderId: z.string().optional(),
      tag: z.string().optional(),
      documentId: z.string().uuid().optional(),
      minSimilarity: z.string().optional(),
      highlight: z.string().optional(),
    }),
  },
  responses: {
    200: {
      description: 'Search results',
      content: {
        'application/json': {
          schema: z.object({
            mode: z.enum(['fulltext', 'vector', 'hybrid']),
            results: z.array(SearchResultSchema),
            nextCursor: z.string().nullable().optional(),
          }),
        },
      },
    },
    400: { description: 'Invalid query parameters' },
    401: { description: 'Unauthenticated' },
    403: { description: 'Forbidden' },
  },
});

// ───────── Chat ─────────
registry.register(
  'ChatRequest',
  z.object({
    message: z.string().min(1).max(4000),
    conversationId: z.string().uuid().optional(),
    useRag: z.boolean().optional(),
    folderId: z.string().uuid().nullable().optional(),
  }),
);

registry.register(
  'Citation',
  z.object({
    index: z.number(),
    chunkId: z.string(),
    documentId: z.string(),
    documentName: z.string(),
    versionId: z.string(),
    versionNumber: z.number(),
    pageNumber: z.number().nullable(),
    snippet: z.string(),
    score: z.number(),
  }),
);

registry.registerPath({
  method: 'post',
  path: '/api/v1/chat',
  tags: ['Chat'],
  security: [{ bearerAuth: [] }],
  description: `Streaming SSE. Response format: Content-Type text/event-stream.
Events:
- event: meta, data: { conversationId, assistantMessageId }
- event: token, data: { token: string } (repeated)
- event: done, data: { conversationId, messageId, citations: Citation[] }
- event: error, data: { code, message }`,
  request: {
    body: {
      content: { 'application/json': { schema: { $ref: '#/components/schemas/ChatRequest' } } },
    },
  },
  responses: {
    200: { description: 'Server-Sent Events stream' },
    400: { description: 'Invalid message' },
    401: { description: 'Unauthenticated' },
    404: { description: 'Conversation not found (if conversationId invalid)' },
  },
});

registry.registerPath({
  method: 'get',
  path: '/api/v1/conversations',
  tags: ['Chat'],
  security: [{ bearerAuth: [] }],
  request: { query: z.object({ cursor: z.string().optional(), limit: z.string().optional() }) },
  responses: { 200: { description: 'List of conversations' } },
});

registry.registerPath({
  method: 'get',
  path: '/api/v1/conversations/{id}',
  tags: ['Chat'],
  security: [{ bearerAuth: [] }],
  request: { params: z.object({ id: z.string().uuid() }) },
  responses: {
    200: { description: 'Conversation with messages' },
    404: { description: 'Not found' },
  },
});

registry.registerPath({
  method: 'delete',
  path: '/api/v1/conversations/{id}',
  tags: ['Chat'],
  security: [{ bearerAuth: [] }],
  request: { params: z.object({ id: z.string().uuid() }) },
  responses: {
    204: { description: 'Deleted (soft)' },
    404: { description: 'Not found' },
  },
});
