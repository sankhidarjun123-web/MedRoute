"""The Gemini implementation of ChatModel.

This is the only file that knows about Google's SDK. It is deliberately thin: every
decision about what to ask and whether to trust the answer lives elsewhere, where it
can be tested without a network connection.
"""

from __future__ import annotations

import asyncio
from collections.abc import Callable, Sequence

from google import genai
from google.genai import types

from app.llm.base import ToolSpec

MAX_TOOL_ROUNDS = 4
TEMPERATURE = 0.2
MAX_OUTPUT_TOKENS = 400


class GeminiModel:
    def __init__(self, api_key: str, model: str, timeout_seconds: float) -> None:
        self._client = genai.Client(api_key=api_key)
        self._model = model
        self._timeout = timeout_seconds

    async def _generate(
        self, contents: object, config: types.GenerateContentConfig
    ) -> types.GenerateContentResponse:
        return await asyncio.wait_for(
            self._client.aio.models.generate_content(
                model=self._model, contents=contents, config=config
            ),
            timeout=self._timeout,
        )

    async def text(self, system: str, prompt: str) -> str:
        config = types.GenerateContentConfig(
            system_instruction=system, temperature=TEMPERATURE, max_output_tokens=MAX_OUTPUT_TOKENS
        )
        response = await self._generate(prompt, config)
        return (response.text or "").strip()

    async def converse(
        self,
        system: str,
        turns: Sequence[tuple[str, str]],
        tools: Sequence[ToolSpec],
        run_tool: Callable[[str, dict], dict],
    ) -> str:
        declarations = [
            types.FunctionDeclaration(
                name=tool.name, description=tool.description, parameters_json_schema=tool.parameters
            )
            for tool in tools
        ]
        config = types.GenerateContentConfig(
            system_instruction=system,
            temperature=TEMPERATURE,
            max_output_tokens=MAX_OUTPUT_TOKENS,
            tools=[types.Tool(function_declarations=declarations)],
            # We run the tools ourselves so that every call goes through our own checks.
            automatic_function_calling=types.AutomaticFunctionCallingConfig(disable=True),
        )
        contents: list[types.Content] = [
            types.Content(
                role="model" if role == "assistant" else "user",
                parts=[types.Part.from_text(text=text)],
            )
            for role, text in turns
        ]
        for _ in range(MAX_TOOL_ROUNDS):
            response = await self._generate(contents, config)
            calls = response.function_calls or []
            if not calls:
                return (response.text or "").strip()
            contents.append(response.candidates[0].content)
            contents.append(
                types.Content(
                    role="user",
                    parts=[
                        types.Part.from_function_response(
                            name=call.name, response=run_tool(call.name, dict(call.args or {}))
                        )
                        for call in calls
                    ],
                )
            )
        return ""
