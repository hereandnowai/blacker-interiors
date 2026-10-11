"""Prompt files: `packages/ai/prompts/<name>.v<N>`, read into a `ChatPromptTemplate` (PRD 7.7).

The format is described in `packages/ai/README.md`, and the API reads the same files to refuse a job that could
never be answered. A prompt's name with its version is kept on every job. No model is named in a prompt.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from pathlib import Path

from langchain_core.prompts import ChatPromptTemplate

NAME = re.compile(r"^[a-z0-9-]+\.v[0-9]+$")
_TASK = re.compile(r"^task:\s*([a-z.]+)\s*$")
_ROLE = re.compile(r"^--- (system|human)\s*$")


class PromptError(ValueError):
    """A prompt that does not exist, or a file that is not a prompt."""


@dataclass(frozen=True)
class Prompt:
    version: str
    task: str
    template: ChatPromptTemplate
    # The messages as they are written in the file: (role, text), for a task that adds something to one of them.
    messages: tuple[tuple[str, str], ...] = ()

    @property
    def variables(self) -> tuple[str, ...]:
        return tuple(sorted(self.template.input_variables))


def default_dir() -> Path:
    """The prompts of the repository this package lies in."""
    return Path(__file__).resolve().parents[4] / "packages" / "ai" / "prompts"


def parse(version: str, text: str) -> Prompt:
    lines = text.replace("\r\n", "\n").split("\n")
    task = _TASK.match(lines[0] if lines else "")
    if not task:
        raise PromptError(f'{version}: the first line must name the task ("task: text.generate")')
    messages: list[tuple[str, str]] = []
    role: str | None = None
    body: list[str] = []

    def close() -> None:
        if role is None:
            return
        content = "\n".join(body).strip()
        if not content:
            raise PromptError(f"{version}: the {role} message is empty")
        messages.append((role, content))

    for line in lines[1:]:
        found = _ROLE.match(line)
        if found:
            close()
            role, body = found.group(1), []
        elif role is not None:
            body.append(line)
        elif line.strip():
            raise PromptError(f"{version}: text before the first message")
    close()
    if not any(kind == "human" for kind, _ in messages):
        raise PromptError(f"{version}: a prompt needs a human message")
    try:
        template = ChatPromptTemplate.from_messages(messages)
    except ValueError as err:
        raise PromptError(f"{version}: {err}") from err
    return Prompt(version=version, task=task.group(1), template=template, messages=tuple(messages))


def load(version: str, directory: Path | None = None) -> Prompt:
    """A prompt by its name and version. The name is checked first, so that it never reaches outside the folder."""
    if not NAME.match(version):
        raise PromptError(f"{version}: not a prompt's name")
    path = (directory or default_dir()) / version
    try:
        text = path.read_text(encoding="utf-8")
    except OSError as err:
        raise PromptError(f"{version}: there is no such prompt") from err
    return parse(version, text)


def with_picture(prompt: Prompt, variable: str = "picture") -> ChatPromptTemplate:
    """The prompt with a picture after the words of its last human message (PRD 7.7).

    The picture is given as base64 PNG in `variable`, as an image block of the message: it is never uploaded to a
    provider's file store.
    """
    messages: list = list(prompt.messages)
    last = max(i for i, (role, _) in enumerate(messages) if role == "human")
    messages[last] = (
        "human",
        [
            {"type": "text", "text": messages[last][1]},
            {"type": "image_url", "image_url": {"url": "data:image/png;base64,{" + variable + "}"}},
        ],
    )
    return ChatPromptTemplate.from_messages(messages)
