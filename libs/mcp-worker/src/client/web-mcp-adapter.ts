/**
 * WebMcpAdapter — bridge between WorkerClient's tool system and the WebMCP API.
 *
 * Responsibilities:
 * - Feature-detect `document.modelContext` (falling back to the legacy
 *   `navigator.modelContext` exposed by older polyfills)
 * - Map internal ToolDefinition + ToolHandler to the ModelContextTool format
 * - Track which tools have been registered via WebMCP, each with its own
 *   AbortController used to unregister it
 * - Provide register / unregister / cleanup that are safe no-ops when API is absent
 *
 * Design principles:
 * - The adapter is ADDITIVE: the worker-based system remains the primary transport.
 *   WebMCP registration is a secondary channel for browser-level tool discovery.
 * - Enabled by default — auto-detects browser support. Can be explicitly disabled.
 * - All public methods are safe to call even when the API is unavailable —
 *   they silently return without throwing.
 * - The WebMCP API has no unregisterTool()/clearContext(): a tool is unregistered
 *   by aborting the `signal` passed to `registerTool(tool, { signal })`.
 *   registerTool() returns a Promise that rejects on invalid or duplicate tools
 *   (older implementations return `undefined` and throw synchronously); both
 *   are handled and logged.
 *
 * @see https://webmachinelearning.github.io/webmcp/
 */

import { logger } from '../shared/logger';
import type { ToolDefinition } from '../shared/types';
import type { ToolHandler, ToolOptions } from './tool-registry';
import type {
  ModelContext,
  ModelContextRegisterToolOptions,
  ModelContextTool,
  WebMcpToolAnnotations,
} from './web-mcp-types';

export class WebMcpAdapter {
  /**
   * Tracks tools currently registered via WebMCP API, keyed by name.
   * Aborting a tool's controller unregisters it.
   */
  private registeredTools = new Map<string, AbortController>();

  /** Whether the adapter is enabled (enabled by default — auto-detects browser support) */
  private enabled = true;

  // --------------------------------------------------------------------------
  // Feature detection
  // --------------------------------------------------------------------------

  /**
   * Check if the browser exposes the WebMCP API (`document.modelContext`, or the
   * legacy `navigator.modelContext` from older polyfills).
   *
   * Safe to call in any environment (SSR, workers, older browsers).
   *
   * @see https://webmachinelearning.github.io/webmcp/
   */
  public static isSupported(): boolean {
    return WebMcpAdapter.getModelContext() !== undefined;
  }

  /**
   * Resolve where to register tools: `window.toolManager` (newer spec, behind
   * the WebMCPv2 flag in Chrome), then `document.modelContext` (Chrome's
   * origin trial and current polyfills), then `navigator.modelContext`
   * (older polyfills).
   */
  private static getModelContext(): ModelContext | undefined {
    try {
      const tm = (
        globalThis as {
          toolManager?: {
            registerTool: (
              tool: object,
              options?: ModelContextRegisterToolOptions,
            ) => Promise<void>;
          };
        }
      ).toolManager;
      if (tm && typeof tm.registerTool === 'function') {
        // ToolManager takes description/inputSchema under naturalLanguageProperties
        return {
          registerTool: (tool, options) =>
            tm.registerTool(
              {
                name: tool.name,
                execute: tool.execute,
                naturalLanguageProperties: {
                  description: tool.description,
                  inputSchema: tool.inputSchema,
                },
              },
              options,
            ),
        } as ModelContext;
      }
    } catch {
      // fall through to document.modelContext
    }

    try {
      const fromDocument =
        typeof document !== 'undefined'
          ? (document as Document & { modelContext?: ModelContext })
              .modelContext
          : undefined;
      if (typeof fromDocument?.registerTool === 'function') {
        return fromDocument;
      }
    } catch {
      // fall through to the legacy location
    }

    try {
      const fromNavigator =
        typeof navigator !== 'undefined' ? navigator.modelContext : undefined;
      if (typeof fromNavigator?.registerTool === 'function') {
        return fromNavigator;
      }
    } catch {
      // not supported
    }

    return undefined;
  }

  /**
   * Convenience: instance-level check that also respects the `enabled` flag.
   */
  public isAvailable(): boolean {
    return this.enabled && WebMcpAdapter.isSupported();
  }

  // --------------------------------------------------------------------------
  // Configuration
  // --------------------------------------------------------------------------

  /**
   * Enable or disable the WebMCP adapter.
   *
   * When disabled, `registerTool` / `unregisterTool` become silent no-ops
   * even if the browser supports the API.
   */
  public setEnabled(value: boolean): void {
    this.enabled = value;
    logger.log(`[WebMcpAdapter] Enabled: ${value}`);
  }

  // --------------------------------------------------------------------------
  // Registration
  // --------------------------------------------------------------------------

  /**
   * Register a tool with the WebMCP API (`document.modelContext.registerTool()`).
   *
   * Silently returns if the API is unavailable or the adapter is disabled.
   * Per spec, `registerTool()` rejects if a tool with the same name already exists,
   * so we unregister first if needed (idempotent update).
   *
   * @param name         - Tool name
   * @param description  - Human-readable description (required by spec)
   * @param inputSchema  - JSON Schema for tool inputs
   * @param handler      - Async handler executed in the main thread
   * @param options      - Additional MCP tool options (annotations, …)
   */
  public registerTool(
    name: string,
    description: string | undefined,
    inputSchema: Record<string, unknown>,
    handler: ToolHandler,
    options?: ToolOptions,
  ): void {
    const modelContext = this.enabled
      ? WebMcpAdapter.getModelContext()
      : undefined;
    if (!modelContext) {
      return;
    }

    // Per spec, registerTool rejects if tool with same name exists — unregister first
    if (this.registeredTools.has(name)) {
      this.unregisterTool(name);
    }

    try {
      // Build the ModelContextTool dictionary per spec §5.2.2
      const tool: ModelContextTool = {
        name,
        description: description ?? name,
        inputSchema: inputSchema as object,
        execute: async (input: object) => {
          // Wrap internal handler — spec callback receives (input, client)
          // Our internal handlers expect (args: unknown) and return { content: [...] }
          return handler(input);
        },
        annotations: this.mapAnnotations(options?.annotations),
      };

      // Aborting this controller's signal unregisters the tool
      const controller = new AbortController();
      const result = modelContext.registerTool(tool, {
        signal: controller.signal,
      }) as Promise<void> | undefined;
      this.registeredTools.set(name, controller);

      // Current spec returns a Promise that rejects on invalid/duplicate tools
      if (result && typeof result.then === 'function') {
        result.then(undefined, (error: unknown) => {
          if (this.registeredTools.get(name) === controller) {
            this.registeredTools.delete(name);
          }
          logger.warn(`[WebMcpAdapter] Failed to register '${name}':`, error);
        });
      }

      logger.log(`[WebMcpAdapter] Registered tool '${name}' via WebMCP`);
    } catch (error) {
      // Non-fatal: WebMCP registration is best-effort
      logger.warn(`[WebMcpAdapter] Failed to register '${name}':`, error);
    }
  }

  /**
   * Unregister a tool from the WebMCP API by aborting its registration signal.
   *
   * Safe to call even if the tool was never registered via WebMCP.
   *
   * @param name - Tool name to unregister
   * @returns `true` if the tool was found and unregistered, `false` otherwise
   */
  public unregisterTool(name: string): boolean {
    const controller = this.registeredTools.get(name);
    if (!controller) {
      return false;
    }

    // Remove from local tracking first to avoid stale state
    this.registeredTools.delete(name);

    try {
      controller.abort();
      logger.log(`[WebMcpAdapter] Unregistered tool '${name}' from WebMCP`);
      return true;
    } catch (error) {
      logger.warn(`[WebMcpAdapter] Failed to unregister '${name}':`, error);
      return false;
    }
  }

  /**
   * Unregister ALL tools registered via WebMCP by aborting each tool's signal.
   */
  public clearAll(): void {
    if (this.registeredTools.size === 0) return;

    logger.log(`[WebMcpAdapter] Clearing ${this.registeredTools.size} tool(s)`);

    const controllers = Array.from(this.registeredTools.values());
    this.registeredTools.clear();
    controllers.forEach((controller) => {
      try {
        controller.abort();
      } catch {
        // swallow
      }
    });
  }

  // --------------------------------------------------------------------------
  // Query
  // --------------------------------------------------------------------------

  /**
   * Check if a tool is registered via WebMCP.
   */
  public isRegistered(name: string): boolean {
    return this.registeredTools.has(name);
  }

  /**
   * Get names of all tools registered via WebMCP.
   */
  public getRegisteredTools(): string[] {
    return Array.from(this.registeredTools.keys());
  }

  // --------------------------------------------------------------------------
  // Mapping helpers
  // --------------------------------------------------------------------------

  /**
   * Map internal ToolAnnotations to WebMCP ToolAnnotations.
   * The spec currently only defines `readOnlyHint`.
   */
  private mapAnnotations(
    annotations?: ToolOptions['annotations'],
  ): WebMcpToolAnnotations | undefined {
    if (!annotations) return undefined;

    return {
      readOnlyHint: annotations.readOnlyHint,
    };
  }

  /**
   * Convert internal ToolDefinition to ModelContextTool format (utility).
   * Requires an execute callback to be provided separately.
   */
  public static toModelContextTool(
    tool: ToolDefinition,
    handler: ToolHandler,
  ): ModelContextTool {
    return {
      name: tool.name,
      description: tool.description ?? tool.name,
      inputSchema: tool.inputSchema as object,
      execute: async (input: object) => {
        return handler(input);
      },
      annotations: tool.annotations
        ? { readOnlyHint: tool.annotations.readOnlyHint }
        : undefined,
    };
  }
}
