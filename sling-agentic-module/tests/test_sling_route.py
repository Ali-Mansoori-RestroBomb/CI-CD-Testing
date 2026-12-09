import json
from unittest.mock import patch, AsyncMock, MagicMock

def _final(text):
    return MagicMock(tool_calls=[], content=text, usage_metadata={"input_tokens": 5, "output_tokens": 3})

def test_ask_route_answers_freeform_question(client):
    model = MagicMock(); model.bind_tools.return_value = model
    model.ainvoke = AsyncMock(side_effect=[_final("Aaj ka focus: cold coffee push karo.")])
    with patch("src.agent.sling_agent.build_ask_llm", return_value=model), \
         patch("src.agent.sling_agent.get_assistant_config", new=AsyncMock(return_value={"name": "Sling", "gender": "female"})):
        resp = client.post("/brain/ask", json={
            "restaurant_id": "666f6f6f6f6f6f6f6f6f6f6f", "question": "aaj kya karun?",
            "session_id": "s1", "restaurant_name": "Cafe X", "segment": "cafe", "conversation_history": []})
    assert resp.status_code == 200
    body = resp.text
    assert "token" in body and "Aaj ka focus" in body  # streamed the model's own answer
    assert "CLARIFICATION" not in body and "here's what I can help" not in body.lower()  # no canned brush-off
