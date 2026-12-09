"""Tool executors — async functions that implement agent tool logic.

Each executor module groups related tools by domain.  All executors follow
the standard signature:

    async def exec_my_tool(
        args: dict, user_id: uuid.UUID, db: AsyncSession,
    ) -> ToolResult

See ``_template.py`` for a complete example of how to create new executors.
See ``system.py`` for generic system tool examples.
"""
