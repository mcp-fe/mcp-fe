/**
 * WebMCP API type definitions
 *
 * These types model the browser API (`document.modelContext`; older polyfills
 * exposed it as `navigator.modelContext`) based on the WebMCP specification
 * (webmachinelearning.github.io/webmcp).
 *
 * The API allows web pages to register MCP tools with the browser/user-agent,
 * enabling AI agents, browser's agents, and assistive technologies to discover and
 * invoke them without relying on custom worker transports.
 *
 * When the API is not available, the existing worker-based transport is used
 * as the sole registration path. When the API IS available, tools are registered
 * in BOTH systems (worker for backward compat + browser-level for discovery).
 *
 * @see https://webmachinelearning.github.io/webmcp/
 */

// --------------------------------------------------------------------------
// §5.2.3 ModelContextClient Interface
// --------------------------------------------------------------------------

/**
 * Callback invoked to perform user interaction (e.g., showing a confirmation dialog).
 *
 * @see https://webmachinelearning.github.io/webmcp/#callbackdef-userinteractioncallback
 */
export type UserInteractionCallback = () => Promise<unknown>;

/**
 * Represents an agent executing a tool provided by the site through the ModelContext API.
 *
 * @see https://webmachinelearning.github.io/webmcp/#modelcontextclient
 */
export interface ModelContextClient {
  /**
   * Asynchronously requests user input during the execution of a tool.
   * The callback function is invoked to perform the user interaction,
   * and the promise resolves with the result of the callback.
   */
  requestUserInteraction(callback: UserInteractionCallback): Promise<unknown>;
}

// --------------------------------------------------------------------------
// §5.2.2 ModelContextTool Dictionary & ToolAnnotations
// --------------------------------------------------------------------------

/**
 * Callback invoked when an agent calls a tool.
 * Receives the input parameters and a ModelContextClient object.
 *
 * @see https://webmachinelearning.github.io/webmcp/#callbackdef-toolexecutecallback
 */
export type ToolExecuteCallback = (
  input: object,
  client: ModelContextClient,
) => Promise<unknown>;

/**
 * Optional annotations providing additional metadata about a tool's behavior.
 *
 * @see https://webmachinelearning.github.io/webmcp/#dictdef-toolannotations
 */
export interface WebMcpToolAnnotations {
  /**
   * If true, indicates the tool does not modify any state and only reads data.
   * This hint helps agents decide when it is safe to call the tool.
   */
  readOnlyHint?: boolean;
}

/**
 * Describes a tool that can be invoked by agents.
 *
 * @see https://webmachinelearning.github.io/webmcp/#dictdef-modelcontexttool
 */
export interface ModelContextTool {
  /** A unique identifier for the tool. Used by agents to reference the tool. */
  name: string;
  /** A natural language description of the tool's functionality. */
  description: string;
  /** A JSON Schema object describing the expected input parameters. */
  inputSchema?: object;
  /** Callback invoked when an agent calls the tool. */
  execute: ToolExecuteCallback;
  /** Optional annotations providing additional metadata about the tool's behavior. */
  annotations?: WebMcpToolAnnotations;
}

// --------------------------------------------------------------------------
// §5.2.1 ModelContextOptions Dictionary
// --------------------------------------------------------------------------

/**
 * Options for `provideContext()`.
 *
 * @deprecated `provideContext()` was removed from the WebMCP specification.
 */
export interface ModelContextOptions {
  /** A list of tools to register with the browser. Each tool name must be unique. */
  tools?: ModelContextTool[];
}

/**
 * Options for `registerTool()`.
 *
 * @see https://webmachinelearning.github.io/webmcp/
 */
export interface ModelContextRegisterToolOptions {
  /** Aborting this signal unregisters the tool. */
  signal?: AbortSignal;
}

// --------------------------------------------------------------------------
// §5.2 ModelContext Interface
// --------------------------------------------------------------------------

/**
 * The `ModelContext` interface provides methods for web applications to register
 * and manage tools that can be invoked by agents.
 *
 * Accessed via `document.modelContext` (older polyfills: `navigator.modelContext`).
 *
 * @see https://webmachinelearning.github.io/webmcp/
 */
export interface ModelContext {
  /**
   * Registers a single tool without clearing the existing set of tools.
   * Rejects if a tool with the same name already exists, or if the
   * inputSchema is invalid (older implementations return `undefined` and throw).
   * Aborting `options.signal` unregisters the tool.
   */
  registerTool(
    tool: ModelContextTool,
    options?: ModelContextRegisterToolOptions,
  ): Promise<void> | void;

  /**
   * @deprecated Removed from the WebMCP specification and not exposed by
   * current browsers. Abort the `signal` passed to `registerTool()` instead.
   */
  provideContext?(options?: ModelContextOptions): void;

  /**
   * @deprecated Removed from the WebMCP specification and not exposed by
   * current browsers. Abort the `signal` passed to `registerTool()` instead.
   */
  clearContext?(): void;

  /**
   * @deprecated Removed from the WebMCP specification and not exposed by
   * current browsers. Abort the `signal` passed to `registerTool()` instead.
   */
  unregisterTool?(name: string): void;
}

// --------------------------------------------------------------------------
// Legacy Navigator extension
// --------------------------------------------------------------------------
// The spec now exposes `document.modelContext`. `navigator.modelContext` is kept
// for older polyfills. `Document` is intentionally not augmented here, to avoid
// conflicting with other WebMCP type packages that declare it.

declare global {
  interface Navigator {
    /**
     * Legacy WebMCP location used by older polyfills. Current browsers expose
     * `document.modelContext` instead.
     * Use `WebMcpAdapter.isSupported()` for safe feature detection.
     */
    readonly modelContext?: ModelContext;
  }
}

// Force this file to be treated as a module (required for global augmentation)
export {};
