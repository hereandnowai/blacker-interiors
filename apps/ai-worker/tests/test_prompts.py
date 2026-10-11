import pytest

from designos_ai_worker import prompts


def test_reads_the_words_for_a_room_as_the_api_does():
    prompt = prompts.load("deck-wording.v1")
    assert prompt.task == "text.generate"
    assert prompt.variables == ("chosen", "items", "kind", "language", "notes", "room", "style")
    messages = prompt.template.format_messages(
        language="English",
        room="Living",
        kind="living room",
        style="Modern",
        chosen="flooring: oak",
        items="sofa",
        notes="",
    )
    assert [m.type for m in messages] == ["system", "human"]
    assert "Write in English." in messages[0].content
    assert "Say nothing about prices" in messages[0].content
    assert messages[1].content.startswith("Room: Living\nKind of room: living room\nStyle: Modern")


def test_every_prompt_file_is_readable_and_names_no_model():
    names = sorted(p.name for p in prompts.default_dir().iterdir() if prompts.NAME.match(p.name))
    assert "deck-wording.v1" in names
    for name in names:
        prompt = prompts.load(name)
        text = " ".join(str(m.prompt.template) for m in prompt.template.messages).lower()
        for word in ("gemma", "gemini", "qwen", "gpt", "llama"):
            assert word not in text


def test_braces_that_are_meant_as_braces_stay(tmp_path):
    (tmp_path / "x.v1").write_text(
        'task: moderation.check\r\n\r\n--- system\nAnswer as {{"ok": true}}.\n--- human\n{text}\n',
        encoding="utf-8",
    )
    prompt = prompts.load("x.v1", tmp_path)
    assert prompt.task == "moderation.check"
    assert prompt.variables == ("text",)
    assert prompt.template.format_messages(text="Hello")[0].content == 'Answer as {"ok": true}.'


@pytest.mark.parametrize(
    ("text", "message"),
    [
        ("--- human\nHello", "first line must name the task"),
        ("", "first line must name the task"),
        ("task: text.generate\nHello\n--- human\nHi", "text before the first message"),
        ("task: text.generate\n--- system\nBe kind", "needs a human message"),
        ("task: text.generate\n--- system\n\n--- human\nHi", "system message is empty"),
        ("task: text.generate\n--- human\nA {brace", "x.v1"),
    ],
)
def test_says_what_is_wrong_with_a_file(text, message):
    with pytest.raises(prompts.PromptError, match=message):
        prompts.parse("x.v1", text)


def test_finds_a_prompt_by_its_name_only(tmp_path):
    for name in ("../prompts/deck-wording.v1", "deck-wording", "Deck.v1"):
        with pytest.raises(prompts.PromptError, match="not a prompt's name"):
            prompts.load(name)
    with pytest.raises(prompts.PromptError, match="no such prompt"):
        prompts.load("nothing-here.v9", tmp_path)


def test_the_prompts_for_reading_a_plan_ask_for_the_generated_shape_and_take_a_picture():
    from langchain_core.messages import AIMessage

    from designos_ai_worker.generated.plan_reading import PlanReading
    from designos_ai_worker.parsing import parse_as

    read = prompts.load("floorplan-read.v1")
    assert read.task == "floorplan.read" and read.variables == ("hint",)
    assert [role for role, _ in read.messages] == ["system", "human"]
    with_picture = prompts.with_picture(read)
    assert sorted(with_picture.input_variables) == ["hint", "picture"]
    system, human = with_picture.format_messages(hint="Sizes are in feet.", picture="QUJD")
    assert human.content[1] == {"type": "image_url", "image_url": {"url": "data:image/png;base64,QUJD"}}
    # The example the prompt shows is itself an answer the schema takes.
    example = system.content[system.content.rindex('{"rooms"') :]
    assert parse_as(PlanReading, AIMessage(content=example)).rooms[0].name == "BED ROOM"
    repair = prompts.load("floorplan-repair.v1")
    assert repair.task == "floorplan.read" and repair.variables == ("errors", "output")
