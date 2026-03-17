"""Assistant module -- standalone agentic engine with tool calling and SSE streaming.

Provides a complete agentic loop pattern as an alternative to LangGraph:
- engine: Streaming agentic loop with tool calling, permission gates, and audit
- tools: Tool definition framework with permission levels and schemas
- executors: Tool executor framework with example implementations
- prompts: System prompt templates for agent configuration
"""

from src.assistant.engine import AssistantEngine, SSEEvent
from src.assistant.tools import ToolDef, ToolResult, get_openai_tools, get_tool_def

__all__ = [
    "AssistantEngine",
    "SSEEvent",
    "ToolDef",
    "ToolResult",
    "get_openai_tools",
    "get_tool_def",
]
