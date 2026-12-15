/**
 * WebMcpAdapter Unit Tests
 *
 * Tests for the WebMCP specification adapter:
 * - document.modelContext (with legacy navigator.modelContext fallback)
 * - registerTool(tool, { signal }); unregistration by aborting the signal
 * - ModelContextTool dictionary with execute callback
 * - Enabled by default (auto-detects browser support)
 *
 * @see https://webmachinelearning.github.io/webmcp/
 */

import { WebMcpAdapter } from './web-mcp-adapter';
import type { ToolHandler } from './tool-registry';
import type { ModelContext } from './web-mcp-types';

// Mock logger to avoid console noise
jest.mock('../shared/logger', () => ({
  logger: {
    log: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    info: jest.fn(),
  },
}));

describe('WebMcpAdapter', () => {
  let adapter: WebMcpAdapter;
  let mockHandler: ToolHandler;

  beforeEach(() => {
    adapter = new WebMcpAdapter();
    mockHandler = jest.fn(async (args: unknown) => ({
      content: [{ type: 'text', text: JSON.stringify(args) }],
    }));
    // Clean up document/navigator.modelContext mocks if set
    delete (globalThis as any).document;
    delete (globalThis.navigator as any).modelContext;
    delete (globalThis as any).toolManager;
  });

  afterEach(() => {
    delete (globalThis as any).document;
    delete (globalThis.navigator as any).modelContext;
    delete (globalThis as any).toolManager;
  });

  const setDocumentModelContext = (modelContext: unknown) => {
    (globalThis as any).document = { modelContext };
  };

  /** Signal passed with the n-th registerTool() call */
  const signalOf = (modelContext: ModelContext, call = 0): AbortSignal =>
    (modelContext.registerTool as jest.Mock).mock.calls[call][1].signal;

  // ---------------------------------------------------------------------------
  // Feature Detection
  // ---------------------------------------------------------------------------

  describe('isSupported()', () => {
    it('should return false when modelContext does not exist', () => {
      expect(WebMcpAdapter.isSupported()).toBe(false);
    });

    it('should return false when document.modelContext exists but has no registerTool', () => {
      setDocumentModelContext({ getTools: jest.fn() });
      expect(WebMcpAdapter.isSupported()).toBe(false);
    });

    it('should return true when document.modelContext.registerTool is a function', () => {
      setDocumentModelContext({ registerTool: jest.fn() });
      expect(WebMcpAdapter.isSupported()).toBe(true);
    });

    it('should fall back to legacy navigator.modelContext', () => {
      (globalThis.navigator as any).modelContext = { registerTool: jest.fn() };
      expect(WebMcpAdapter.isSupported()).toBe(true);
    });
  });

  describe('isAvailable()', () => {
    it('should return false when explicitly disabled', () => {
      setDocumentModelContext({ registerTool: jest.fn() });
      adapter.setEnabled(false);
      expect(adapter.isAvailable()).toBe(false);
    });

    it('should return false when enabled but API not present', () => {
      // enabled by default, but no API
      expect(adapter.isAvailable()).toBe(false);
    });

    it('should return true by default when API is present', () => {
      setDocumentModelContext({ registerTool: jest.fn() });
      // enabled by default â€” no setEnabled(true) needed
      expect(adapter.isAvailable()).toBe(true);
    });
  });

  // ---------------------------------------------------------------------------
  // Registration
  // ---------------------------------------------------------------------------

  describe('registerTool()', () => {
    let mockModelContext: ModelContext;

    beforeEach(() => {
      mockModelContext = { registerTool: jest.fn() };
      setDocumentModelContext(mockModelContext);
    });

    it('should be a no-op when adapter is explicitly disabled', () => {
      adapter.setEnabled(false);
      adapter.registerTool(
        'test-tool',
        'A test tool',
        { type: 'object' },
        mockHandler,
      );

      expect(mockModelContext.registerTool).not.toHaveBeenCalled();
      expect(adapter.isRegistered('test-tool')).toBe(false);
    });

    it('should register tool via document.modelContext.registerTool() by default when API is present', () => {
      adapter.registerTool(
        'test-tool',
        'A test tool',
        { type: 'object', properties: { name: { type: 'string' } } },
        mockHandler,
        {
          annotations: { readOnlyHint: true },
          title: 'Test Tool',
        },
      );

      expect(mockModelContext.registerTool).toHaveBeenCalledWith(
        expect.objectContaining({
          name: 'test-tool',
          description: 'A test tool',
          inputSchema: {
            type: 'object',
            properties: { name: { type: 'string' } },
          },
          execute: expect.any(Function),
          annotations: { readOnlyHint: true },
        }),
        { signal: expect.any(AbortSignal) },
      );
      expect(signalOf(mockModelContext).aborted).toBe(false);
      expect(adapter.isRegistered('test-tool')).toBe(true);
    });

    it('should prefer document.modelContext over legacy navigator.modelContext', () => {
      const legacy = { registerTool: jest.fn() };
      (globalThis.navigator as any).modelContext = legacy;

      adapter.registerTool(
        'test-tool',
        'desc',
        { type: 'object' },
        mockHandler,
      );

      expect(mockModelContext.registerTool).toHaveBeenCalledTimes(1);
      expect(legacy.registerTool).not.toHaveBeenCalled();
    });

    it('should prefer window.toolManager and map to naturalLanguageProperties', async () => {
      const toolManager = { registerTool: jest.fn(() => Promise.resolve()) };
      (globalThis as any).toolManager = toolManager;

      adapter.registerTool(
        'test-tool',
        'desc',
        { type: 'object' },
        mockHandler,
      );

      expect(mockModelContext.registerTool).not.toHaveBeenCalled();
      expect(toolManager.registerTool).toHaveBeenCalledWith(
        expect.objectContaining({
          name: 'test-tool',
          execute: expect.any(Function),
          naturalLanguageProperties: {
            description: 'desc',
            inputSchema: { type: 'object' },
          },
        }),
        { signal: expect.any(AbortSignal) },
      );
      const [tool, { signal }] = (toolManager.registerTool as jest.Mock).mock
        .calls[0];
      await tool.execute({ a: 1 });
      expect(mockHandler).toHaveBeenCalledWith({ a: 1 });

      expect(adapter.unregisterTool('test-tool')).toBe(true);
      expect(signal.aborted).toBe(true);
    });

    it('should register via legacy navigator.modelContext when document.modelContext is absent', () => {
      delete (globalThis as any).document;
      const legacy: ModelContext = { registerTool: jest.fn() };
      (globalThis.navigator as any).modelContext = legacy;

      adapter.registerTool(
        'test-tool',
        'desc',
        { type: 'object' },
        mockHandler,
      );

      expect(legacy.registerTool).toHaveBeenCalledWith(
        expect.objectContaining({ name: 'test-tool' }),
        { signal: expect.any(AbortSignal) },
      );
      expect(adapter.isRegistered('test-tool')).toBe(true);
    });

    it('should abort the previous registration before re-registering same tool name', () => {
      adapter.registerTool('test-tool', 'v1', { type: 'object' }, mockHandler);
      adapter.registerTool('test-tool', 'v2', { type: 'object' }, mockHandler);

      expect(signalOf(mockModelContext, 0).aborted).toBe(true);
      expect(signalOf(mockModelContext, 1).aborted).toBe(false);
      expect(mockModelContext.registerTool).toHaveBeenCalledTimes(2);
      expect(adapter.isRegistered('test-tool')).toBe(true);
    });

    it('should stop tracking a tool whose registerTool() promise rejects', async () => {
      (mockModelContext.registerTool as jest.Mock).mockRejectedValue(
        new Error('Duplicate tool name'),
      );

      adapter.registerTool('dup-tool', 'desc', { type: 'object' }, mockHandler);
      await Promise.resolve();
      await Promise.resolve();

      expect(adapter.isRegistered('dup-tool')).toBe(false);
    });

    it('should handle API errors gracefully', () => {
      (mockModelContext.registerTool as jest.Mock).mockImplementation(() => {
        throw new Error('WebMCP API error');
      });

      adapter.registerTool(
        'failing-tool',
        'desc',
        { type: 'object' },
        mockHandler,
      );

      expect(adapter.isRegistered('failing-tool')).toBe(false);
    });

    it('should use tool name as description fallback when description is undefined', () => {
      adapter.registerTool(
        'my-tool',
        undefined,
        { type: 'object' },
        mockHandler,
      );

      expect(mockModelContext.registerTool).toHaveBeenCalledWith(
        expect.objectContaining({
          name: 'my-tool',
          description: 'my-tool',
        }),
        expect.anything(),
      );
    });

    it('should provide a working execute callback that wraps the internal handler', async () => {
      adapter.registerTool(
        'test-tool',
        'A tool',
        { type: 'object' },
        mockHandler,
      );

      const registeredTool = (mockModelContext.registerTool as jest.Mock).mock
        .calls[0][0];
      expect(registeredTool.execute).toBeDefined();

      const mockClient = { requestUserInteraction: jest.fn() };
      const result = await registeredTool.execute({ foo: 'bar' }, mockClient);

      expect(mockHandler).toHaveBeenCalledWith({ foo: 'bar' });
      expect(result).toEqual({
        content: [{ type: 'text', text: '{"foo":"bar"}' }],
      });
    });
  });

  // ---------------------------------------------------------------------------
  // Unregistration
  // ---------------------------------------------------------------------------

  describe('unregisterTool()', () => {
    let mockModelContext: ModelContext;

    beforeEach(() => {
      mockModelContext = { registerTool: jest.fn() };
      setDocumentModelContext(mockModelContext);
      adapter.registerTool(
        'test-tool',
        'desc',
        { type: 'object' },
        mockHandler,
      );
    });

    it('should unregister a tool by aborting its registration signal', () => {
      const result = adapter.unregisterTool('test-tool');
      expect(result).toBe(true);
      expect(signalOf(mockModelContext).aborted).toBe(true);
      expect(adapter.isRegistered('test-tool')).toBe(false);
    });

    it('should return false for unknown tool', () => {
      const result = adapter.unregisterTool('unknown-tool');
      expect(result).toBe(false);
    });

    it('should return false when unregistering the same tool twice', () => {
      expect(adapter.unregisterTool('test-tool')).toBe(true);
      expect(adapter.unregisterTool('test-tool')).toBe(false);
    });
  });

  // ---------------------------------------------------------------------------
  // Cleanup
  // ---------------------------------------------------------------------------

  describe('clearAll()', () => {
    it('should abort every registration signal to unregister all tools', () => {
      const mockModelContext: ModelContext = { registerTool: jest.fn() };
      setDocumentModelContext(mockModelContext);

      adapter.registerTool('tool-1', 'desc', { type: 'object' }, mockHandler);
      adapter.registerTool('tool-2', 'desc', { type: 'object' }, mockHandler);

      expect(adapter.getRegisteredTools()).toHaveLength(2);

      adapter.clearAll();

      expect(signalOf(mockModelContext, 0).aborted).toBe(true);
      expect(signalOf(mockModelContext, 1).aborted).toBe(true);
      expect(adapter.getRegisteredTools()).toHaveLength(0);
    });

    it('should handle empty state gracefully', () => {
      adapter.clearAll();
      expect(adapter.getRegisteredTools()).toHaveLength(0);
    });
  });

  // ---------------------------------------------------------------------------
  // Query Methods
  // ---------------------------------------------------------------------------

  describe('query methods', () => {
    it('getRegisteredTools() returns tool names registered via WebMCP', () => {
      setDocumentModelContext({ registerTool: jest.fn() });

      adapter.registerTool('tool-a', 'desc', { type: 'object' }, mockHandler);
      adapter.registerTool('tool-b', 'desc', { type: 'object' }, mockHandler);

      const names = adapter.getRegisteredTools();
      expect(names).toContain('tool-a');
      expect(names).toContain('tool-b');
      expect(names).toHaveLength(2);
    });
  });

  // ---------------------------------------------------------------------------
  // Static Utility
  // ---------------------------------------------------------------------------

  describe('toModelContextTool()', () => {
    it('should convert ToolDefinition + handler to ModelContextTool', async () => {
      const result = WebMcpAdapter.toModelContextTool(
        {
          name: 'my-tool',
          description: 'My tool',
          inputSchema: {
            type: 'object',
            properties: { x: { type: 'number' } },
          },
          annotations: {
            readOnlyHint: true,
            destructiveHint: false,
          },
        },
        mockHandler,
      );

      expect(result.name).toBe('my-tool');
      expect(result.description).toBe('My tool');
      expect(result.inputSchema).toEqual({
        type: 'object',
        properties: { x: { type: 'number' } },
      });
      expect(result.annotations).toEqual({ readOnlyHint: true });
      expect(result.execute).toBeDefined();

      const execResult = await result.execute(
        { x: 42 },
        { requestUserInteraction: jest.fn() },
      );
      expect(mockHandler).toHaveBeenCalledWith({ x: 42 });
      expect(execResult).toEqual({
        content: [{ type: 'text', text: '{"x":42}' }],
      });
    });

    it('should use tool name as description fallback', () => {
      const result = WebMcpAdapter.toModelContextTool(
        {
          name: 'no-desc-tool',
          inputSchema: { type: 'object' },
        },
        mockHandler,
      );

      expect(result.description).toBe('no-desc-tool');
    });
  });
});
