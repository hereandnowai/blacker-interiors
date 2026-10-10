from dataclasses import replace

from designos_ai_worker import allowlist
from designos_ai_worker.policy import EXCLUDED_REGIONS, JobContext, select

APPROVED = allowlist.load()
STAFF = JobContext(
    task="floorplan.read",
    audience="staff",
    ai_enabled=True,
    policy="on",
    tenant_region="IN",
    actor_country="IN",
    consented=True,
)
providers = lambda selection: [step.provider for step in selection.steps]  # noqa: E731


def test_staff_of_an_enabled_workspace_get_the_whole_chain_in_the_approved_order():
    chosen = select(APPROVED, STAFF)
    assert chosen.steps == APPROVED.chain("floorplan.read", "staff")
    assert providers(chosen) == ["groq", "google-ai-studio"]
    assert chosen.blocked is None and chosen.region_excluded is False


def test_the_manual_path_when_ai_is_not_enabled_is_off_or_was_declined():
    # PRD 12.4: every workspace but the pilot's; PRD 12.2: policy off; consent declined.
    assert select(APPROVED, replace(STAFF, ai_enabled=False)).blocked == "ai_not_enabled"
    assert select(APPROVED, replace(STAFF, policy="off")).blocked == "policy_off"
    assert select(APPROVED, replace(STAFF, consented=False)).blocked == "consent_declined"
    assert select(APPROVED, replace(STAFF, policy="local_only")).blocked == "policy_unknown"
    for blocked in (
        replace(STAFF, ai_enabled=False),
        replace(STAFF, policy="off"),
        replace(STAFF, consented=False),
    ):
        assert select(APPROVED, blocked).steps == ()


def test_groq_only_never_reaches_google():
    chosen = select(APPROVED, replace(STAFF, policy="groq_only", task="text.generate"))
    assert providers(chosen) == ["groq", "groq"]
    assert chosen.region_excluded is False


def test_visitors_and_clients_never_reach_google_under_any_policy():
    for audience in ("visitor", "client"):
        for task in ("floorplan.read", "text.generate", "moderation.check"):
            chosen = select(APPROVED, replace(STAFF, audience=audience, task=task))
            assert chosen.steps and all(step.provider == "groq" for step in chosen.steps)


def test_a_person_in_the_eea_switzerland_or_the_uk_gets_groq_only():
    for country in ("DE", "ch", "GB", "NO"):
        chosen = select(APPROVED, replace(STAFF, actor_country=country))
        assert providers(chosen) == ["groq"]
        assert chosen.region_excluded is True
    # Elsewhere nothing is taken out; a country that is not known is not treated as excluded.
    assert select(APPROVED, replace(STAFF, actor_country="AE")).region_excluded is False
    assert providers(select(APPROVED, replace(STAFF, actor_country=None))) == ["groq", "google-ai-studio"]
    assert "IN" not in EXCLUDED_REGIONS and "AE" not in EXCLUDED_REGIONS and len(EXCLUDED_REGIONS) == 32


def test_a_workspace_in_an_excluded_region_is_in_manual_mode_entirely():
    chosen = select(APPROVED, replace(STAFF, tenant_region="FR"))
    assert chosen.steps == () and chosen.blocked == "region_manual" and chosen.region_excluded is True


def test_nothing_left_to_call_is_said_as_such(tmp_path):
    import json

    path = tmp_path / "allow.json"
    path.write_text(
        json.dumps(
            {
                "providers": {"google-ai-studio": {"models": ["g-one"]}},
                "chains": {
                    "t": {"staff": ["google-ai-studio:g-one"], "visitor": [], "client": [], "final": "manual"}
                },
            }
        )
    )
    only_google = allowlist.load(path)
    job = replace(STAFF, task="t", policy="groq_only")
    assert select(only_google, job).blocked == "no_provider"
