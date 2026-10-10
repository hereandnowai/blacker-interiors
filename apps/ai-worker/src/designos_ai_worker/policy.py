"""Which steps of a task's chain a job may use: the rules of PRD 7.3 and ADR-0011, in one place.

The check is here, in the worker, and never in a screen: a job carries who started it, the workspace's policy and
region, the actor's country and whether consent was given, and this module says which approved models it may
reach. An empty answer means the manual path, with the reason.
"""

from __future__ import annotations

from dataclasses import dataclass

from .allowlist import AllowList, Step

# The EEA (the EU's 27, Iceland, Liechtenstein, Norway), Switzerland and the United Kingdom, as ISO country codes.
# Google's terms allow only paid services for users there, and this platform never pays for AI (ADR-0011).
EXCLUDED_REGIONS = frozenset(
    "AT BE BG HR CY CZ DK EE FI FR DE GR HU IE IT LV LT LU MT NL PL PT RO SK SI ES SE IS LI NO CH GB".split()
)
GOOGLE = "google-ai-studio"


@dataclass(frozen=True)
class JobContext:
    task: str
    # Who started the job, from the job itself and never from a screen: staff, a visitor, or a client.
    audience: str
    # The pilot: AI is on for a workspace only when a super admin has said so.
    ai_enabled: bool
    # The workspace's own choice: every approved provider, Groq only, or none.
    policy: str
    # Where the workspace is, and where the person who started the job is (two-letter country codes, or None).
    tenant_region: str | None
    actor_country: str | None
    # Whether the disclosure of what the free tiers do with content was accepted.
    consented: bool


@dataclass(frozen=True)
class Selection:
    steps: tuple[Step, ...]
    # Why there is nothing to call, when there is nothing: the manual path is offered with this reason.
    blocked: str | None
    # Whether Google AI Studio was taken out of the chain for where the workspace or the person is.
    region_excluded: bool


def _excluded(country: str | None) -> bool:
    return country is not None and country.strip().upper() in EXCLUDED_REGIONS


def select(approved: AllowList, job: JobContext) -> Selection:
    """The steps a job may use, in the approved order; nothing is ever added or re-ordered here."""
    if not job.ai_enabled:
        return Selection((), "ai_not_enabled", False)
    if job.policy == "off":
        return Selection((), "policy_off", False)
    if job.policy not in ("on", "groq_only"):
        return Selection((), "policy_unknown", False)
    if not job.consented:
        return Selection((), "consent_declined", False)
    # A workspace in the EEA, Switzerland or the UK is in manual mode entirely until the review of Groq's terms.
    if _excluded(job.tenant_region):
        return Selection((), "region_manual", True)
    steps = approved.chain(job.task, job.audience)
    region_excluded = False
    if job.policy == "groq_only":
        steps = tuple(step for step in steps if step.provider != GOOGLE)
    if _excluded(job.actor_country):
        region_excluded = any(step.provider == GOOGLE for step in steps)
        steps = tuple(step for step in steps if step.provider != GOOGLE)
    # Visitors and clients never reach Google AI Studio, whatever a chain in the file might say one day.
    if job.audience != "staff":
        steps = tuple(step for step in steps if step.provider != GOOGLE)
    return Selection(steps, None if steps else "no_provider", region_excluded)
