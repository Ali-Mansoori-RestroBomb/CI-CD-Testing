"""Tool definitions and registry for the agent.

Tools are organized into executor modules under ``executors/``.
The registry (``registry.py``) bridges executor functions into
LangChain-compatible ``StructuredTool`` instances.

To add a new tool:
1. Create an executor function in ``executors/`` (see ``_template.py``).
2. Register it in the ``TOOL_DEFS`` and ``EXECUTORS`` registries.
3. Set its permission level (auto/confirm) in the tool definition.
"""
