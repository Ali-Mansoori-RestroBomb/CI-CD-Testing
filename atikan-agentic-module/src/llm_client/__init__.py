"""LLM client module -- provider-agnostic LLM integration layer.

Provides generic, reusable components for LLM-powered features:
- client: Provider-agnostic LLM client with circuit breaker and cost tracking
- prompts: Prompt templates for common LLM tasks (structured extraction, review, generation)
- agent_prompts: Agent persona and system prompt templates
"""

from src.llm_client.client import LLMClient, create_llm_client

__all__ = ["LLMClient", "create_llm_client"]
