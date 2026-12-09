"""Graph nodes for the agent.

Each node is an async function that receives the graph state and returns
a partial state update.  Nodes can optionally declare a ``store`` parameter
to receive the injected LangGraph memory store.
"""
