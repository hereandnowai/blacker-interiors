"""The first checks of Phase 3 (open question Q39), run by hand against the approved models only.

    GROQ_API_KEY=... uv run python spikes/q39.py > /tmp/q39.json

Every call goes through LangChain (Rule 4) and names a model that is read from the allow-list (Rule 3): no model
ID is written here. The prompts are made up for the purpose; nothing of a client's is sent. What comes back is
printed as JSON, for `docs/evals/spikes.md`. The key is read from the environment and never printed.
"""

from __future__ import annotations

import base64
import json
import os
import struct
import sys
import time
import zlib

from langchain_core.messages import HumanMessage
from langchain_core.output_parsers import JsonOutputParser
from langchain_google_genai import ChatGoogleGenerativeAI
from langchain_groq import ChatGroq
from pydantic import BaseModel, Field

from designos_ai_worker import allowlist

PAUSE_SECONDS = 2.5


class Room(BaseModel):
    name: str
    width_ft: float = Field(description="The room's width in feet")


class Rooms(BaseModel):
    rooms: list[Room]


def png(width: int, height: int, colour: tuple[int, int, int]) -> bytes:
    """A picture of one colour, made here: nothing that belongs to anyone is sent."""

    def chunk(kind: bytes, data: bytes) -> bytes:
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data) & 0xFFFFFFFF)

    row = b"\x00" + bytes(colour) * width
    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0))
        + chunk(b"IDAT", zlib.compress(row * height))
        + chunk(b"IEND", b"")
    )


def tried(what) -> dict:
    """Runs one check and says how it went, in a few words, without ever raising."""
    time.sleep(PAUSE_SECONDS)
    started = time.monotonic()
    try:
        answer = what()
        return {"ok": True, "seconds": round(time.monotonic() - started, 2), **(answer or {})}
    except Exception as err:  # noqa: BLE001  (a spike records every way of failing)
        text = " ".join(str(err).split())
        return {"ok": False, "seconds": round(time.monotonic() - started, 2), "error": text[:240]}


def groq_checks(model: str) -> dict:
    out: dict = {}

    def plain():
        reply = ChatGroq(model=model, max_tokens=300).invoke("Reply with the single word: ok")
        return {
            "text": str(reply.content)[:40],
            "usage_metadata": sorted((reply.usage_metadata or {}).keys()),
            "has_reasoning": "reasoning_content" in reply.additional_kwargs,
        }

    out["plain"] = tried(plain)

    out["reasoning_effort"] = {}
    for effort in ("none", "default", "low", "medium", "high"):
        out["reasoning_effort"][effort] = tried(
            lambda effort=effort: {
                "text": str(
                    ChatGroq(model=model, max_tokens=300, reasoning_effort=effort)
                    .invoke("Reply with the single word: ok")
                    .content
                )[:40]
            }
        )
    out["reasoning_format"] = {}
    for fmt in ("hidden", "parsed", "raw"):

        def with_format(fmt=fmt):
            reply = ChatGroq(model=model, max_tokens=300, reasoning_format=fmt).invoke(
                "Reply with the single word: ok"
            )
            return {
                "text": str(reply.content)[:60],
                "has_reasoning": "reasoning_content" in reply.additional_kwargs,
            }

        out["reasoning_format"][fmt] = tried(with_format)

    out["with_structured_output"] = {}
    question = "A flat has a bedroom 10 feet wide and a kitchen 8 feet wide. List its rooms."
    for method in ("json_schema", "function_calling", "json_mode"):

        def structured(method=method):
            chain = ChatGroq(model=model, max_tokens=600).with_structured_output(Rooms, method=method)
            prompt = question + (" Answer as JSON with a key 'rooms'." if method == "json_mode" else "")
            got = chain.invoke(prompt)
            rooms = got if isinstance(got, Rooms) else Rooms.model_validate(got)
            return {"rooms": [[r.name.lower(), r.width_ft] for r in rooms.rooms]}

        out["with_structured_output"][method] = tried(structured)

    def fenced():
        reply = ChatGroq(model=model, max_tokens=600).invoke(
            question
            + ' Answer with one fenced block, ```json ... ```, holding {"rooms": [{"name": ..., "width_ft": ...}]}'
            " and nothing else."
        )
        rooms = Rooms.model_validate(JsonOutputParser().parse(str(reply.content)))
        return {
            "rooms": [[r.name.lower(), r.width_ft] for r in rooms.rooms],
            "fenced": "```" in str(reply.content),
        }

    out["json_output_parser_on_fenced_block"] = tried(fenced)

    picture = base64.b64encode(png(96, 96, (220, 30, 30))).decode("ascii")
    blocks = {
        "image_url_data_uri": {"type": "image_url", "image_url": {"url": f"data:image/png;base64,{picture}"}},
        "standard_image_block": {"type": "image", "base64": picture, "mime_type": "image/png"},
    }
    out["vision"] = {}
    for name, block in blocks.items():

        def look(block=block):
            reply = ChatGroq(model=model, max_tokens=300).invoke(
                [
                    HumanMessage(
                        content=[
                            {"type": "text", "text": "What colour fills this picture? Answer with one word."},
                            block,
                        ]
                    )
                ]
            )
            return {"text": str(reply.content)[:40].lower()}

        out["vision"][name] = tried(look)
    return out


def main() -> None:
    if not os.environ.get("GROQ_API_KEY"):
        sys.exit("GROQ_API_KEY is not set")
    approved = allowlist.load()
    result: dict = {"groq": {}, "google-ai-studio": {}}
    for model in approved.approved("groq"):
        print(f"checking {model} ...", file=sys.stderr)
        result["groq"][model] = groq_checks(model)
    # Google AI Studio: no key is at hand, so nothing is called. What the pinned package accepts is read from it.
    result["google-ai-studio"]["thinking_fields"] = sorted(
        name for name in ChatGoogleGenerativeAI.model_fields if "think" in name.lower()
    )
    result["chat_groq_reasoning_fields"] = sorted(
        name for name in ChatGroq.model_fields if "reason" in name.lower()
    )
    print(json.dumps(result, indent=1))


main()
