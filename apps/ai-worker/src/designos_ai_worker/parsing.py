"""Reading a model's answer: the fenced ```json block first, then the Pydantic model (ADR-0012).

`with_structured_output` is not relied on, so that every approved model is read the same way. An answer that is
not what was asked for raises `InvalidOutput`, which sends the job to its repair pass or to the next model.
"""

from __future__ import annotations

from typing import TypeVar

from langchain_core.exceptions import OutputParserException
from langchain_core.output_parsers import JsonOutputParser
from pydantic import BaseModel, ValidationError

T = TypeVar("T", bound=BaseModel)


class InvalidOutput(Exception):
    """The model answered, but not with what the schema asks for."""


def text_of(message) -> str:
    """What a model said, as text: some answer in pieces, of which only the text is kept."""
    content = getattr(message, "content", message)
    if isinstance(content, str):
        return content
    return "".join(
        part if isinstance(part, str) else str(part.get("text", "")) if isinstance(part, dict) else ""
        for part in content
    )


def parse_as[T: BaseModel](schema: type[T], message) -> T:
    text = text_of(message)
    try:
        return schema.model_validate(JsonOutputParser().parse(text))
    except (OutputParserException, ValidationError, TypeError, ValueError) as err:
        raise InvalidOutput(" ".join(str(err).split())[:500]) from err
