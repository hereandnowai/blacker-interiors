import pytest

from designos_ai_worker import allowlist
from designos_ai_worker.selftest import check


def test_an_installation_with_the_repository_s_files_can_start():
    said = check()
    steps = {s for chains in allowlist.load().chains.values() for chain in chains.values() for s in chain}
    assert said.startswith(f"ai worker selftest ok: {len(steps)} approved steps, ")


def test_says_so_when_there_are_no_prompts_or_one_is_for_no_task(tmp_path):
    with pytest.raises(SystemExit, match="no prompt files"):
        check(prompts_dir=tmp_path)
    (tmp_path / "x.v1").write_text("task: something.else\n--- human\nHi", encoding="utf-8")
    with pytest.raises(SystemExit, match="x.v1 is for a task the allow-list does not have"):
        check(prompts_dir=tmp_path)


def test_says_so_when_call_settings_are_for_no_task(tmp_path):
    path = tmp_path / "tasks.json"
    path.write_text('{"tasks": {"something.else": {}}}', encoding="utf-8")
    with pytest.raises(SystemExit, match="call settings for something.else, which is no task"):
        check(tasks_path=path)
