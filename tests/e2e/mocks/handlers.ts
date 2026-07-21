import { http, HttpResponse } from 'msw';

export const azureOpenAiHandlers = [
  // Chat Completions - match any host with the OpenAI path pattern
  http.post('*/openai/deployments/*/chat/completions*', () => {
    return HttpResponse.json({
      id: 'chatcmpl-e2e-mock',
      object: 'chat.completion',
      created: Date.now(),
      model: 'gpt-4o',
      choices: [
        {
          index: 0,
          message: {
            role: 'assistant',
            content: 'This is a mocked AI response for E2E testing. The system is working correctly.',
          },
          finish_reason: 'stop',
        },
      ],
      usage: {
        prompt_tokens: 50,
        completion_tokens: 20,
        total_tokens: 70,
      },
    });
  }),

  // Embeddings
  http.post('*/openai/deployments/*/embeddings*', () => {
    const mockEmbedding = new Array(1536).fill(0).map(() => Math.random() * 2 - 1);
    return HttpResponse.json({
      object: 'list',
      data: [{ object: 'embedding', embedding: mockEmbedding, index: 0 }],
      model: 'text-embedding-ada-002',
      usage: { prompt_tokens: 10, total_tokens: 10 },
    });
  }),
];

export const azureSearchHandlers = [
  // Search documents - Azure SDK uses OData-style paths: /indexes('index-name')/docs/search.post.search
  http.post(/\/indexes\(.+?\)\/docs\/search/, () => {
    return HttpResponse.json({
      '@odata.count': 3,
      value: [
        {
          '@search.score': 0.95,
          '@search.rerankerScore': 3.8,
          content: 'Mock Confluence document content about month-end close procedures.',
          title: 'Month-End Close Procedures',
          url: 'https://confluence.test/pages/12345',
          chunk_id: 'chunk-001',
        },
        {
          '@search.score': 0.88,
          '@search.rerankerScore': 3.2,
          content: 'Mock document about journal entry policies.',
          title: 'Journal Entry Policy',
          url: 'https://confluence.test/pages/12346',
          chunk_id: 'chunk-002',
        },
        {
          '@search.score': 0.75,
          '@search.rerankerScore': 2.5,
          content: 'Mock document about reconciliation guidelines.',
          title: 'Reconciliation Guidelines',
          url: 'https://confluence.test/pages/12347',
          chunk_id: 'chunk-003',
        },
      ],
    });
  }),
];

export const jiraHandlers = [
  // Get project components/metadata
  http.get('*/rest/api/3/project/*/components', () => {
    return HttpResponse.json([
      { id: '10001', name: 'Frontend', description: 'Frontend components' },
      { id: '10002', name: 'Backend', description: 'Backend services' },
      { id: '10003', name: 'Infrastructure', description: 'DevOps and infra' },
    ]);
  }),

  // Get priorities
  http.get('*/rest/api/3/priority', () => {
    return HttpResponse.json([
      { id: '1', name: 'Highest' },
      { id: '2', name: 'High' },
      { id: '3', name: 'Medium' },
      { id: '4', name: 'Low' },
      { id: '5', name: 'Lowest' },
    ]);
  }),

  // Get issue createmeta (for custom field options)
  http.get('*/rest/api/3/issue/createmeta/*/issuetypes/*', () => {
    return HttpResponse.json({
      fields: [
        {
          fieldId: 'customfield_10827',
          name: 'Improvement Type',
          allowedValues: [
            { id: '1', value: 'Process Improvement' },
            { id: '2', value: 'New Feature' },
          ],
        },
        {
          fieldId: 'customfield_10170',
          name: 'T-shirt Size',
          allowedValues: [
            { id: '1', value: 'Small' },
            { id: '2', value: 'Medium' },
            { id: '3', value: 'Large' },
          ],
        },
      ],
    });
  }),

  // Create issue
  http.post('*/rest/api/3/issue', () => {
    return HttpResponse.json(
      {
        id: '10001',
        key: 'TEST-999',
        self: 'https://mock-jira.test.com/rest/api/3/issue/10001',
      },
      { status: 201 }
    );
  }),

  // Upload attachment
  http.post('*/rest/api/3/issue/*/attachments', () => {
    return HttpResponse.json([
      {
        id: '20001',
        filename: 'test-attachment.pdf',
        size: 12345,
        mimeType: 'application/pdf',
      },
    ]);
  }),
];

export const azureBlobHandlers = [
  // List blobs
  http.get('*.blob.core.windows.net/*', () => {
    return HttpResponse.text('mock-blob-csv-content\ncol1,col2,col3\nval1,val2,val3');
  }),
];

export const allHandlers = [
  ...azureOpenAiHandlers,
  ...azureSearchHandlers,
  ...jiraHandlers,
  ...azureBlobHandlers,
];
