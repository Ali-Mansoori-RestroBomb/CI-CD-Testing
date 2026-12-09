"""Agentic Module — A generic, reusable LangGraph-based agent framework.

This module provides a production-ready agent architecture with:
- LangGraph state graph with router → chat/tools/supervision → response flow
- LLM fallback chain with circuit breaker protection
- Long-term memory with namespace isolation
- Entity knowledge graph with caching
- Tool registry with permission tiers and rate limiting
- PII detection and content safety guardrails
- Audit logging and observability tracing
- Context window management (trimming)
- Background task worker with queue processing
- Interrupt-based human-in-the-loop approval flow

To customize for your system:
1. Define your tools in tools/executors/ (see _template.py)
2. Register them in tools/registry.py
3. Customize the system prompts in nodes/chat.py, nodes/tools.py, nodes/response.py
4. Adjust intent keywords in nodes/router.py
5. Configure your LLM providers in llm.py
6. Define your entity schema in knowledge_graph.py
7. Implement your user context loader in profile_context.py
"""
